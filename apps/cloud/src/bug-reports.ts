import { BugReportId } from "@streamer-ai/contracts";
import {
  body,
  enforceRateLimit,
  HttpError,
  json,
  record,
  string,
} from "./http.js";
import type { Env, Principal } from "./types.js";

const endpoint = "https://api.github.com/repos/sgtkingo/StreamerAI/issues";
export async function publishReport(
  request: Request,
  env: Env,
  principal: Principal,
  now: number,
) {
  if (
    principal.method !== "device" ||
    principal.purpose !== "login" ||
    principal.mergeAckRequired
  )
    throw new HttpError(403, "device_required");
  if (!env.STREAMERAI_ISSUES_PAT)
    throw new HttpError(503, "publishing_unavailable");
  const input = record(await body(request, 64 * 1024));
  const parsed = BugReportId.safeParse(input.id);
  if (
    !parsed.success ||
    (input.action !== "publish" && input.action !== "close")
  )
    throw new HttpError(400, "invalid_report");
  const id = parsed.data;
  const account = principal.account.id;
  const github = async (path: string, method: string, data?: unknown) => {
    try {
      const res = await fetch(endpoint + path, {
        method,
        headers: {
          authorization: "Bearer " + env.STREAMERAI_ISSUES_PAT,
          "user-agent": "StreamerAI-Reports",
          "content-type": "application/json",
          accept: "application/vnd.github+json",
        },
        body: data ? JSON.stringify(data) : undefined,
        // Workers only supports manual/follow. Never forward the token on a redirect.
        redirect: "manual",
        signal: AbortSignal.timeout(10000),
      });
      const wait = Number(res.headers.get("retry-after"));
      if (
        res.status === 429 ||
        (res.status === 403 &&
          (wait > 0 || res.headers.get("x-ratelimit-remaining") === "0"))
      ) {
        const reset = Number(res.headers.get("x-ratelimit-reset")) - now / 1000;
        throw new HttpError(
          429,
          "rate_limited",
          Math.ceil(wait > 0 ? wait : reset > 0 ? reset : 60),
        );
      }
      if (!res.ok) throw new HttpError(502, "publishing_failed");
      return (await res.json()) as unknown;
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(502, "publishing_failed");
    }
  };
  const existing = await env.DB.prepare(
    "SELECT issue, pending_until FROM cloud_report_issue WHERE account_id=? AND report_id=?",
  )
    .bind(account, id)
    .first<{ issue: number | null; pending_until: number }>();
  if (input.action === "close") {
    if (!existing?.issue || existing.issue !== input.number)
      throw new HttpError(404, "report_not_found");
    await enforceRateLimit(env.DB, "reports-close:" + account, 10, 3600, now);
    await github("/" + existing.issue, "PATCH", {
      state: "closed",
      state_reason: "completed",
    });
    return json({ number: existing.issue });
  }
  if (existing?.issue) return json({ number: existing.issue });
  const description = string(input.description, 10000).replaceAll(
    "@",
    "@\u200b",
  );
  const diagnostics = record(input.diagnostics);
  const summary = Object.fromEntries(
    ["serverVersion", "platform", "architecture", "nodeMajor"].map((key) => [
      key,
      String(diagnostics[key] ?? "")
        .replace(/[^a-zA-Z0-9._-]/g, "")
        .slice(0, 40),
    ]),
  );
  const events = Array.isArray(input.logs)
    ? input.logs
        .slice(-100)
        .map((row) => record(row).code)
        .filter(
          (code) => typeof code === "string" && /^[A-Z0-9_]{1,80}$/.test(code),
        )
    : [];
  if (existing && existing.pending_until > now)
    throw new HttpError(
      409,
      "report_pending",
      Math.ceil((existing.pending_until - now) / 1000),
    );
  // A lost response must not exhaust the quota for new reports.
  if (existing)
    await enforceRateLimit(env.DB, "reports-retry:" + account, 30, 3600, now);
  else await enforceRateLimit(env.DB, "reports:" + account, 10, 3600, now);
  // Reserve before POST. Recover a lost response using the original server-generated marker.
  const marker = crypto.randomUUID();
  const lock = await env.DB.prepare(
    `INSERT INTO cloud_report_issue(account_id,report_id,marker,created_at,pending_until)
    VALUES(?,?,?,?,?) ON CONFLICT(account_id,report_id) DO UPDATE SET pending_until=excluded.pending_until
    WHERE issue IS NULL AND pending_until<=? RETURNING marker,created_at`,
  )
    .bind(account, id, marker, now, now + 60000, now)
    .first<{ marker: string; created_at: number }>();
  if (!lock) throw new HttpError(409, "report_pending");
  const suffix = "<!-- streamerai-report:" + lock.marker + " -->";
  let number: unknown;
  if (lock.marker !== marker) {
    const since = encodeURIComponent(
      new Date(lock.created_at - 60000).toISOString(),
    );
    for (let page = 1; page <= 5; page++) {
      const rows = await github(
        "?state=all&per_page=100&since=" + since + "&page=" + page,
        "GET",
      );
      if (!Array.isArray(rows)) throw new HttpError(502, "lookup_failed");
      number = rows.find(
        (item) => !item.pull_request && item.body?.endsWith(suffix),
      )?.number;
      if (number || rows.length < 100) break;
      if (page === 5) throw new HttpError(502, "lookup_incomplete");
    }
  }
  if (!number) {
    const result = record(
      await github("", "POST", {
        title: "Bug report: " + description.split(/\r?\n/)[0]!.slice(0, 100),
        body: [
          description,
          "",
          "### Server diagnostics",
          "\u0060\u0060\u0060json",
          JSON.stringify(summary),
          "\u0060\u0060\u0060",
          "### Recent events",
          events.join(", "),
          suffix,
        ].join("\n"),
      }),
    );
    number = result.number;
  }
  if (
    typeof number !== "number" ||
    !Number.isSafeInteger(number) ||
    number <= 0
  )
    throw new HttpError(502, "invalid_issue");
  await env.DB.prepare(
    "UPDATE cloud_report_issue SET issue=? WHERE account_id=? AND report_id=?",
  )
    .bind(number, account, id)
    .run();
  return json({ number });
}
