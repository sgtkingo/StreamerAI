import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import type { StreamerDatabase } from "@streamer-ai/database";
import {
  BugReportInput,
  BugReportMode,
  BugReportId,
  type BugReportPublishing,
} from "@streamer-ai/contracts";
import type { SecretStore } from "../stores/secret-store.js";
import { DEFAULT_ACCOUNT_SERVICE_URL } from "../runtime-config.js";
import { deploymentDiagnostics } from "./deployment.js";

const prefix = "support.report.";
const admin = "/api/v1/admin/reports";
type Entry = { time: string; level: number; code: string };
interface Report {
  id: string;
  description: string;
  created: string;
  solved: boolean;
  screenshot: boolean;
  logs: Entry[];
  diagnostics: ReturnType<typeof deploymentDiagnostics>;
  repo: string;
  issue: number | null;
  attempted: boolean;
  publishError?: string;
  retry?: { at: number; attempt: number };
}

class PublishingError extends Error {
  constructor(
    service: string,
    readonly status: number,
    readonly retryAfter: string | null = null,
  ) {
    super(service + " returned HTTP " + status);
  }
}

export function registerBugReports(
  app: FastifyInstance,
  db: StreamerDatabase,
  secrets: SecretStore,
  owner: (r: FastifyRequest) => boolean,
  logs: () => Entry[],
  cloudToken?: () => Promise<string | null>,
) {
  const active = new Set<string>();
  const recentSubmissions: number[] = [];
  const tokenKey = "support.github.pat";
  let envCredential: string | undefined;
  app.addHook("onReady", async () => {
    const token = process.env.STREAMERAI_ISSUES_PAT?.trim();
    const repo =
      process.env.STREAMERAI_GITHUB_REPO?.trim() ||
      (cloudToken ? "sgtkingo/StreamerAI" : "");
    if (token && repo) {
      const credential = JSON.stringify({ repo, token });
      if (!secrets.capabilities.encryptedAtRest) {
        envCredential = credential;
        return;
      }
      if ((await secrets.get(tokenKey)) !== credential)
        await secrets.set(tokenKey, credential);
    }
  });
  const mode = () =>
    db.settings.get<"review" | "automatic">("support.mode") ?? "automatic";
  const save = (r: Report) => db.settings.set(prefix + r.id, r);
  async function reportDestination(): Promise<
    BugReportPublishing["destination"]
  > {
    if (envCredential || (await secrets.has(tokenKey))) return "custom";
    if (!cloudToken) return "local";
    return (await cloudToken().catch(() => null)) ? "cloud" : "cloud-sign-in";
  }
  async function github(r: Report, close: boolean) {
    const saved = envCredential ?? (await secrets.get(tokenKey));
    if (!saved && cloudToken) {
      const token = await cloudToken();
      if (!token || (r.repo && r.repo !== "sgtkingo/StreamerAI"))
        throw Error("Cloud authorization required.");
      r.repo = "sgtkingo/StreamerAI";
      const res = await fetch(
        new URL("/v1/bug-reports", DEFAULT_ACCOUNT_SERVICE_URL),
        {
          method: "POST",
          headers: {
            authorization: "Bearer " + token,
            "content-type": "application/json",
          },
          body: JSON.stringify(
            close
              ? { id: r.id, action: "close", number: r.issue }
              : {
                  id: r.id,
                  action: "publish",
                  description: r.description,
                  logs: r.logs,
                  diagnostics: r.diagnostics,
                },
          ),
          redirect: "error",
          signal: AbortSignal.timeout(18000),
        },
      );
      if (!res.ok)
        throw new PublishingError(
          "Cloud",
          res.status,
          res.headers.get("retry-after"),
        );
      const result = (await res.json()) as { number: number };
      if (
        !Number.isSafeInteger(result.number) ||
        result.number <= 0 ||
        (close && result.number !== r.issue)
      )
        throw Error("Invalid issue response.");
      delete r.publishError;
      delete r.retry;
      r.issue = result.number;
      r.repo = "sgtkingo/StreamerAI";
      r.attempted = true;
      save(r);
      return;
    }
    if (!saved) throw Error("GitHub credentials are unavailable.");
    const { repo, token } = JSON.parse(saved);
    if (
      typeof repo !== "string" ||
      !/^[\w.-]+\/[\w.-]+$/.test(repo) ||
      repo.split("/").some((part) => part === "." || part === "..") ||
      (r.repo && r.repo !== repo)
    )
      throw Error("Invalid GitHub repository.");
    r.repo = repo;
    const url = "https://api.github.com/repos/" + repo + "/issues";
    const headers = {
      Authorization: "Bearer " + token,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
    };
    const marker = "<!-- streamerai-report:" + r.id + " -->";
    if (!close && r.attempted) {
      // Reconcile a lost create response before sending another create.
      for (let page = 1; ; page++) {
        const response = await fetch(
          url +
            "?state=all&per_page=100&since=" +
            encodeURIComponent(
              new Date(Date.parse(r.created) - 60_000).toISOString(),
            ) +
            "&page=" +
            page,
          { headers, redirect: "error", signal: AbortSignal.timeout(12000) },
        );
        if (!response.ok)
          throw new PublishingError(
            "GitHub",
            response.status,
            response.headers.get("retry-after"),
          );
        const issues = (await response.json()) as {
          body?: string;
          number: number;
          pull_request?: unknown;
        }[];
        const found = issues.find(
          (i) => !i.pull_request && i.body?.endsWith(marker),
        );
        if (found) {
          delete r.publishError;
          delete r.retry;
          r.issue = found.number;
          save(r);
          return;
        }
        if (issues.length < 100) break;
      }
    }
    r.attempted = true;
    save(r);
    const body = close
      ? { state: "closed", state_reason: "completed" }
      : {
          title:
            "Bug report: " + r.description.split(/\r?\n/)[0]!.slice(0, 100),
          body: [
            r.description,
            "### Server diagnostics",
            "\u0060\u0060\u0060json",
            JSON.stringify(r.diagnostics),
            "\u0060\u0060\u0060",
            "### Recent events",
            "\u0060\u0060\u0060json",
            JSON.stringify(r.logs),
            "\u0060\u0060\u0060",
            r.screenshot ? "Screenshot attached to the server report." : "",
            marker,
          ].join("\n"),
        };
    const res = await fetch(close ? url + "/" + r.issue : url, {
      headers,
      method: close ? "PATCH" : "POST",
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok)
      throw new PublishingError(
        "GitHub",
        res.status,
        res.headers.get("retry-after"),
      );
    const result = (await res.json()) as { number: number };
    if (!Number.isSafeInteger(result.number) || result.number <= 0)
      throw Error("Invalid issue response.");
    delete r.publishError;
    delete r.retry;
    r.issue = result.number;
    save(r);
  }

  const retries = new Set<NodeJS.Timeout>();
  let closing = false;
  app.addHook("onClose", async () => {
    closing = true;
    for (const timer of retries) clearTimeout(timer);
  });

  function schedule(report: Report) {
    const { id, retry } = report;
    if (closing || !retry || report.issue || report.solved) return;
    const timer = setTimeout(
      () => {
        retries.delete(timer);
        if (closing || active.has(id) || mode() !== "automatic") return;
        const current = db.settings.get<Report>(prefix + id);
        if (
          !current ||
          current.issue ||
          current.solved ||
          current.created !== report.created ||
          current.retry?.at !== retry.at
        )
          return;
        void publishAutomatically(current, retry.attempt).catch(() =>
          app.log.warn("Could not save report publication status"),
        );
      },
      Math.max(0, retry.at - Date.now()),
    );
    retries.add(timer.unref());
  }
  app.addHook("onReady", async () => {
    if (mode() === "automatic")
      for (const { value } of db.settings.listByPrefix<Report>(prefix))
        schedule(value);
  });

  async function publishAutomatically(report: Report, attempt = 0) {
    const { id } = report;
    active.add(id);
    try {
      await github(report, false);
    } catch (error) {
      const status =
        error instanceof PublishingError ? error.status : undefined;
      const transient = status
        ? status >= 500 || [408, 409, 429].includes(status)
        : error instanceof TypeError ||
          (error instanceof Error && error.name === "TimeoutError");
      const retry = transient && attempt < 3 && mode() === "automatic";
      delete report.retry;
      if (retry) {
        const now = Date.now();
        const header =
          error instanceof PublishingError ? error.retryAfter : null;
        const wait =
          header && /^\d+$/.test(header)
            ? Number(header) * 1000
            : header
              ? Date.parse(header) - now
              : 0;
        // Never retry inside a rate-limit window. Bound untrusted delays to one day.
        const delay = Math.max(
          90_000 * 4 ** attempt,
          Math.min(wait || 0, 86_400_000),
        );
        report.retry = { attempt: attempt + 1, at: now + delay };
      }
      report.publishError =
        error instanceof PublishingError
          ? error.message
          : transient
            ? "Connection failed"
            : "Check GitHub configuration or cloud sign-in";
      save(report);
      app.log.warn(
        { code: "REPORT_ISSUE_PENDING", status, attempt, retry },
        "GitHub publication failed",
      );
      if (retry) schedule(report);
    } finally {
      active.delete(id);
    }
  }

  async function submit(req: FastifyRequest, reply: FastifyReply) {
    const data = BugReportInput.safeParse(req.body);
    if (!data.success)
      return reply.code(400).send({
        message:
          "Enter a description and choose a PNG, JPEG or WebP up to 10 MiB.",
      });
    const { id, description, screenshot } = data.data;
    if (screenshot) {
      const bytes = Buffer.from(screenshot.split(",")[1]!, "base64");
      if (
        bytes.length > 10 * 1024 * 1024 ||
        !(screenshot.startsWith("data:image/png;")
          ? bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))
          : screenshot.startsWith("data:image/webp;")
            ? bytes.toString("ascii", 0, 4) === "RIFF" &&
              bytes.toString("ascii", 8, 12) === "WEBP"
            : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255)
      )
        return reply.code(400).send({ message: "Invalid screenshot." });
    }
    const existing = db.settings.get<Report>(prefix + id);
    if (existing) return { id, published: !!existing.issue };
    const now = Date.now();
    while (recentSubmissions.length && recentSubmissions[0]! <= now - 60000)
      recentSubmissions.shift();
    if (recentSubmissions.length >= 10)
      return reply
        .code(429)
        .header("Retry-After", "60")
        .send({ message: "Too many reports. Try again in a minute." });
    recentSubmissions.push(now);
    const report: Report = {
      id,
      description,
      created: new Date().toISOString(),
      solved: false,
      screenshot: !!screenshot,
      logs: logs().slice(-100),
      diagnostics: deploymentDiagnostics(),
      repo: "",
      issue: null,
      attempted: false,
    };
    db.transaction(() => {
      save(report);
      if (screenshot) db.settings.set("support.image." + id, screenshot);
    });
    if (mode() === "automatic") await publishAutomatically(report);
    return reply.code(201).send({ id, published: !!report.issue });
  }
  app.get("/api/v1/bug-reports", async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const destination = await reportDestination();
    return {
      destination,
      canConnectCloud: destination === "cloud-sign-in" && owner(req),
    };
  });
  app.post("/api/v1/bug-reports", { bodyLimit: 15 * 1024 * 1024 }, submit);

  app.register(async (routes) => {
    routes.addHook("preHandler", async (req, reply) => {
      reply.header("Cache-Control", "no-store");
      if (!owner(req))
        return reply.code(403).send({ message: "Household owner required." });
    });
    routes.post(
      "/api/v1/admin/bug-reports",
      { bodyLimit: 15 * 1024 * 1024 },
      submit,
    );
    routes.get(admin, async () => {
      const destination = await reportDestination();
      return {
        githubConfigured: destination === "custom" || destination === "cloud",
        official: !!cloudToken,
        mode: mode(),
        reports: db.settings
          .listByPrefix<Report>(prefix)
          .map((row) => row.value)
          .sort((a, b) => b.created.localeCompare(a.created)),
      };
    });
    routes.put(admin + "/mode", async (req, reply) => {
      const parsed = BugReportMode.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send();
      db.settings.set("support.mode", parsed.data.mode);
      if (parsed.data.mode === "review") {
        for (const timer of retries) clearTimeout(timer);
        retries.clear();
        for (const { value } of db.settings.listByPrefix<Report>(prefix)) {
          if (value.retry) {
            delete value.retry;
            save(value);
          }
        }
      }
      return parsed.data;
    });
    routes.get<{ Params: { id: string } }>(
      admin + "/:id/image",
      async (req, reply) => {
        if (!BugReportId.safeParse(req.params.id).success)
          return reply.code(400).send();
        const image = db.settings.get<string>("support.image." + req.params.id);
        if (!image) return reply.code(404).send();
        return { image };
      },
    );
    routes.post<{ Params: { id: string; action: string } }>(
      admin + "/:id/:action",
      async (req, reply) => {
        const { id, action } = req.params;
        if (!BugReportId.safeParse(id).success) return reply.code(400).send();
        const r = db.settings.get<Report>(prefix + id);
        if (!r) return reply.code(404).send();
        if (active.has(id))
          return reply.code(409).send({ message: "Report is being updated." });
        active.add(id);
        try {
          if (action === "delete") {
            db.transaction(() => {
              db.settings.delete(prefix + id);
              db.settings.delete("support.image." + id);
            });
          } else if (action === "approve" && !r.solved) {
            if (!r.issue) await github(r, false);
          } else if (action === "solve") {
            if (r.issue && !r.solved) await github(r, true);
            delete r.retry;
            r.solved = true;
            save(r);
          } else return reply.code(400).send();
          return { ok: true };
        } catch {
          return reply.code(502).send({
            message:
              "GitHub update failed. Check the server credentials and retry.",
          });
        } finally {
          active.delete(id);
        }
      },
    );
  });
}
