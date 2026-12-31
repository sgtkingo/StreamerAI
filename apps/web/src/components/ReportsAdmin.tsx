import { translate, useTranslation } from "../i18n";
import { useCallback, useEffect, useState } from "react";
import { AdminIcon, AdminNote, AdminStatus } from "./AdminUI";
type Report = {
  id: string;
  description: string;
  created: string;
  solved: boolean;
  screenshot: boolean;
  repo: string;
  issue: number | null;
  publishError?: string;
  retry?: { at: number };
  diagnostics: object;
  logs: unknown[];
};
type Reports = {
  mode: "automatic" | "review";
  reports: Report[];
  githubConfigured: boolean;
  official?: boolean;
};
const endpoint = "/api/v1/admin/reports";
async function request(path: string, options?: RequestInit) {
  const response = await fetch(endpoint + path, {
    cache: "no-store",
    ...options,
  });
  if (!response.ok)
    throw Error(
      (await response.json().catch(() => ({}))).message ||
        translate("Could not update reports. Try again."),
    );
  return response.json();
}
const statuses = [
  "All reports",
  "Awaiting review",
  "Published",
  "Solved",
] as const;
type Filter = (typeof statuses)[number];
const actionLabels = {
  approve: "Publish to GitHub",
  solve: "Mark solved",
  delete: "Delete report",
} as const;
type Action = keyof typeof actionLabels;

function reportStatus(report: Report) {
  return report.solved
    ? "Solved"
    : report.issue
      ? "Published"
      : "Awaiting review";
}

export function ReportsAdmin() {
  const t = useTranslation();
  const [data, setData] = useState<Reports | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(true);
  const [filter, setFilter] = useState<Filter>("All reports");
  const [image, setImage] = useState<{ id: string; src: string } | null>(null);
  const refresh = useCallback(async () => setData(await request("")), []);
  useEffect(() => {
    void refresh()
      .catch((e) => setError(e.message))
      .finally(() => setBusy(false));
  }, [refresh]);

  async function act(run: () => Promise<unknown>, message = "") {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await run();
      setNotice(message);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Request failed."));
    } finally {
      setBusy(false);
    }
  }

  function updateReport(report: Report, action: Action) {
    if (
      action === "delete" &&
      !window.confirm(
        report.issue
          ? t(
              "Delete this report from the server? The linked issue will stay on GitHub.",
            )
          : t("Delete this report and its screenshot from the server?"),
      )
    )
      return;
    void act(
      async () => {
        await request("/" + report.id + "/" + action, { method: "POST" });
        if (action === "delete")
          setImage((current) => (current?.id === report.id ? null : current));
        await refresh();
      },
      {
        approve: t("Report published."),
        solve: t("Report marked solved."),
        delete: t("Report deleted."),
      }[action],
    );
  }

  const visible =
    data?.reports.filter(
      (report) => filter === "All reports" || reportStatus(report) === filter,
    ) ?? [];

  return (
    <div className="reports">
      {data && (
        <section
          className="reports__panel"
          aria-labelledby="reports-publishing"
        >
          <div className="reports__header">
            <h2 id="reports-publishing">{t("GitHub publishing")}</h2>
            <AdminStatus tone={data.githubConfigured ? "success" : "neutral"}>
              {data.githubConfigured ? t("Configured") : t("Local only")}
            </AdminStatus>
          </div>
          <label className="field">
            {t("Publishing mode")}
            <select
              disabled={busy}
              value={data.mode}
              onChange={(e) => {
                const mode = e.target.value as Reports["mode"];
                void act(async () => {
                  await request("/mode", {
                    method: "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ mode }),
                  });
                  setData((current) => current && { ...current, mode });
                }, t("Publishing preference saved."));
              }}
            >
              <option value="review">{t("Review before publishing")}</option>
              <option value="automatic">
                {t("Publish new reports automatically")}
              </option>
            </select>
          </label>
          {data.githubConfigured ? (
            <p className="reports__meta">
              {data.mode === "review"
                ? t(
                    "You decide which reports to publish on GitHub. Until then, they stay on this server.",
                  )
                : t(
                    "We’ll publish new reports on GitHub automatically and keep a copy on this server.",
                  )}
            </p>
          ) : (
            <AdminNote tone="warning">
              {data.official ? (
                <>
                  <a href="/admin?tab=cloud">{t("Connect StreamerAI Cloud")}</a>{" "}
                  {t(
                    "and sign in to send reports to the StreamerAI project on GitHub. You can publish saved reports from this inbox after connecting.",
                  )}
                </>
              ) : (
                t(
                  "Set STREAMERAI_GITHUB_REPO and STREAMERAI_ISSUES_PAT on the server to enable publishing.",
                )
              )}
            </AdminNote>
          )}
        </section>
      )}

      <section className="reports__panel" aria-labelledby="reports-inbox">
        <div className="reports__header">
          <h2 id="reports-inbox">{t("Report inbox")}</h2>
          <button
            type="button"
            className="button button--secondary"
            disabled={busy}
            onClick={() => void act(refresh, t("Reports refreshed."))}
          >
            <AdminIcon name="updates" /> {t("Refresh")}
          </button>
        </div>
        {error && (
          <p className="reports__error" role="alert">
            {t(error)}
          </p>
        )}
        {(busy || notice) && (
          <p className="reports__meta" role="status">
            {busy ? t("Working…") : notice}
          </p>
        )}
        {data && data.reports.length > 0 && (
          <div
            className="reports__filters"
            role="group"
            aria-label={t("Filter reports by status")}
          >
            {statuses.map((status) => (
              <button
                type="button"
                key={status}
                aria-pressed={status === filter}
                onClick={() => setFilter(status)}
              >
                {t(status)}
                <span>
                  {status === "All reports"
                    ? data.reports.length
                    : data.reports.filter(
                        (report) => reportStatus(report) === status,
                      ).length}
                </span>
              </button>
            ))}
          </div>
        )}
        {data && visible.length === 0 && (
          <p className="reports__empty">
            {data.reports.length
              ? t("No reports with this status.")
              : t("When someone reports a problem, you’ll see it here.")}
          </p>
        )}
        <div className="reports__list">
          {visible.map((report) => {
            const status = reportStatus(report);
            return (
              <article
                key={report.id}
                className="reports__card"
                aria-label={report.description.split("\n")[0]?.slice(0, 100)}
              >
                <div className="reports__header">
                  <AdminStatus
                    tone={
                      report.solved
                        ? "success"
                        : report.issue
                          ? "neutral"
                          : "warning"
                    }
                  >
                    {t(status)}
                  </AdminStatus>
                  <time className="reports__meta" dateTime={report.created}>
                    {new Date(report.created).toLocaleString(t.locale)}
                  </time>
                </div>
                <p className="reports__description">{report.description}</p>
                {!report.issue && !report.solved && report.publishError && (
                  <p>
                    {t("Last automatic publication failed.")}{" "}
                    {report.publishError}.{" "}
                    {data?.mode === "automatic" &&
                      report.retry &&
                      t(
                        "Next automatic attempt at {0}.",
                        new Date(report.retry.at).toLocaleString(t.locale),
                      )}
                  </p>
                )}
                {report.issue && (
                  <a
                    className="reports__link"
                    href={
                      "https://github.com/" +
                      report.repo +
                      "/issues/" +
                      report.issue
                    }
                    target="_blank"
                    rel="noreferrer"
                  >
                    {t("GitHub issue #")}
                    {report.issue} <AdminIcon name="arrow" />
                  </a>
                )}
                <details className="reports__evidence">
                  <summary>
                    {t("Diagnostics and logs (")}
                    {report.logs.length})
                  </summary>
                  <pre>
                    {JSON.stringify(
                      { diagnostics: report.diagnostics, events: report.logs },
                      null,
                      2,
                    )}
                  </pre>
                </details>
                {report.screenshot && (
                  <button
                    className="reports__link"
                    type="button"
                    disabled={busy}
                    aria-expanded={image?.id === report.id}
                    onClick={() => {
                      if (image?.id === report.id) setImage(null);
                      else
                        void act(async () => {
                          setImage({
                            id: report.id,
                            src: (await request("/" + report.id + "/image"))
                              .image,
                          });
                        });
                    }}
                  >
                    {image?.id === report.id
                      ? t("Hide screenshot")
                      : t("View screenshot")}
                  </button>
                )}
                {image?.id === report.id && (
                  <img
                    className="reports__image"
                    src={image.src}
                    alt={t("Report screenshot")}
                  />
                )}
                <div className="reports__actions">
                  {!report.solved &&
                    !report.issue &&
                    data?.githubConfigured && (
                      <button
                        type="button"
                        className="button button--primary"
                        disabled={busy}
                        onClick={() => updateReport(report, "approve")}
                      >
                        {t(actionLabels.approve)}
                      </button>
                    )}
                  {!report.solved && (
                    <button
                      type="button"
                      className="button button--secondary"
                      disabled={busy}
                      onClick={() => updateReport(report, "solve")}
                    >
                      {t(actionLabels.solve)}
                    </button>
                  )}
                  <button
                    type="button"
                    className="button button--secondary reports__delete"
                    disabled={busy}
                    onClick={() => updateReport(report, "delete")}
                  >
                    <AdminIcon name="trash" /> {t(actionLabels.delete)}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
