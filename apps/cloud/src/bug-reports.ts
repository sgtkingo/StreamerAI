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
  await enforceRateLimit(env.DB, "reports:" + account, 10, 3600, now);
  const github = async (path: string, method: string, data?: unknown) => {
    const res = await fetch(endpoint + path, {
      method,
      headers: {
        authorization: "Bearer " + env.STREAMERAI_ISSUES_PAT,
        "user-agent": "StreamerAI-Reports",
        "content-type": "application/json",
        accept: "application/vnd.github+json",
      },
      body: data ? JSON.stringify(data) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new HttpError(502, "publishing_failed");
    return res.json() as Promise<unknown>;
  };
  const existing = await env.DB.prepare(
    "SELECT issue FROM cloud_report_issue WHERE account_id=? AND report_id=?",
  )
    .bind(account, id)
    .first<{ issue: number | null }>();
  if (input.action === "close") {
    if (!existing?.issue || existing.issue !== input.number)
      throw new HttpError(404, "report_not_found");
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
