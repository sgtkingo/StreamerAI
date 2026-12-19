// An optional starter for your HTTPS service. Deploy it separately from the package.
// Replace the example movie and caption with a source you have permission to share.
import manifest from "./manifest.json" with { type: "json" };

const { id: providerId, version: connectorVersion } = manifest;
const film = { kind: "movie", title: "River", originalTitle: null, year: 2026 };

function metadata(operation, request, provenance) {
  const ref = { providerId, externalId: "river", entityType: "movie" };
  if (operation === "search") {
    const matches =
      typeof request.query === "string" &&
      request.query.trim().toLowerCase() === "river" &&
      (!request.kind || request.kind === "movie") &&
      (!request.year || request.year === film.year) &&
      !request.person;
    return Response.json(
      matches ? [{ ref, ...film, confidence: 1, provenance }] : [],
    );
  }
  if (operation === "getFeed") return Response.json([]);
  if (
    request.providerId === providerId &&
    request.externalId === ref.externalId &&
    request.entityType === "movie"
  ) {
    if (operation === "getRatings") return Response.json([]);
    if (operation === "getTitle") {
      return Response.json({
        ref,
        ...film,
        localizedTitles: [],
        synopsis: "A walk beside the river.",
        genres: [],
        posterUrl: null,
        backdropUrl: null,
        fieldProvenance: {
          title: provenance,
          year: provenance,
          synopsis: provenance,
        },
      });
    }
  }
  return new Response(null, { status: 404 });
}

async function subtitles(operation, request, provenance) {
  const ref = { providerId, candidateId: "river-en" };
  const asset = { ref, language: "en", format: "srt", provenance };
  if (operation === "search") {
    const matches =
      request.title === film.title &&
      request.kind === film.kind &&
      (!request.year || request.year === film.year) &&
      Array.isArray(request.languages) &&
      request.languages.includes(asset.language);
    return Response.json(
      matches
        ? [
            {
              ...asset,
              releaseName: "River.2026",
              hearingImpaired: false,
              matchConfidence: 1,
            },
          ]
        : [],
    );
  }
  if (
    operation === "fetch" &&
    request.providerId === providerId &&
    request.candidateId === ref.candidateId
  ) {
    const content =
      "1\n00:00:00,000 --> 00:00:02,000\nWater laps against the dock.\n";
    const bytes = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(content),
    );
    const checksumSha256 = Array.from(new Uint8Array(bytes), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    return Response.json({ ...asset, content, checksumSha256 });
  }
  return new Response(null, { status: 404 });
}

export default {
  async fetch(input) {
    if (input.method !== "POST") return new Response(null, { status: 405 });
    const body = await input.json().catch(() => null);
    if (
      body?.schemaVersion !== 1 ||
      typeof body.operation !== "string" ||
      !body.request ||
      typeof body.request !== "object"
    )
      return new Response(null, { status: 400 });
    const { operation, request } = body;
    const checkedAt = new Date().toISOString();
    if (operation === "health") {
      return Response.json({
        status: "healthy",
        checkedAt,
        latencyMs: null,
        code: null,
        connectorVersion,
      });
    }
    const provenance = {
      providerId,
      connectorVersion,
      retrievedAt: checkedAt,
      confidence: 1,
      validationState: "verified",
      expiresAt: null,
    };
    return manifest.category === "subtitle"
      ? subtitles(operation, request, provenance)
      : metadata(operation, request, provenance);
  },
};
