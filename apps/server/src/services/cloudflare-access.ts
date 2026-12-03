import { createRemoteJWKSet, customFetch, jwtVerify } from "jose";

export interface CloudflareTunnelConfig {
  origin: string;
  teamDomain: string;
  audience: string;
}

export function parseCloudflareTunnel(
  input: unknown,
): CloudflareTunnelConfig | null {
  if (!input || typeof input !== "object") return null;
  const { origin, teamDomain, audience } =
    input as Partial<CloudflareTunnelConfig>;
  if (
    typeof origin !== "string" ||
    origin.length > 255 ||
    typeof teamDomain !== "string" ||
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/.test(
      teamDomain,
    ) ||
    typeof audience !== "string" ||
    !/^[a-f0-9]{64}$/.test(audience)
  )
    return null;
  try {
    const url = new URL(origin);
    if (
      url.protocol !== "https:" ||
      url.port ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(
        url.hostname,
      ) ||
      /(?:^|\.)(?:localhost|local|internal|onion|trycloudflare\.com|cloudflareaccess\.com)$/.test(
        url.hostname,
      )
    )
      return null;
    return { origin: url.origin, teamDomain, audience };
  } catch {
    return null;
  }
}

export function cloudflareAccessVerifier(
  config: CloudflareTunnelConfig,
  fetcher: typeof fetch = fetch,
) {
  const issuer = `https://${config.teamDomain}`;
  const keys = createRemoteJWKSet(new URL("/cdn-cgi/access/certs", issuer), {
    timeoutDuration: 4000,
    [customFetch]: (url, options) =>
      fetcher(url, { ...options, redirect: "error" }),
  });
  return async (token: unknown) => {
    if (typeof token !== "string" || token.length > 8192) return false;
    try {
      await jwtVerify(token, keys, {
        algorithms: ["RS256"],
        issuer,
        audience: config.audience,
        requiredClaims: ["exp", "sub"],
      });
      return true;
    } catch {
      return false;
    }
  };
}
