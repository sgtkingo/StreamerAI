import { BugReportPublishing } from "@streamer-ai/contracts";
import { useEffect, useRef, useState } from "react";
import { discardUpdateDraft, useUpdateDraft } from "./updateDraft";
import { useUpdatePending } from "./updateSave";

export function SupportPanel({ scope = "admin" }: { scope?: string }) {
  const [description, setDescription] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [id, setId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [publishing, setPublishing] = useState<BugReportPublishing | null>(
    null,
  );
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/v1/bug-reports", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return;
        const status = BugReportPublishing.safeParse(await response.json());
        if (status.success && !controller.signal.aborted)
          setPublishing(status.data);
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  function attach(next: File | null) {
    if (inputRef.current) inputRef.current.value = "";
    setNotice("");
    setId("");
    setFile(null);
    if (
      next &&
      (!["image/png", "image/jpeg", "image/webp"].includes(next.type) ||
        next.size > 10 * 1024 * 1024)
    ) {
      setError("Choose a PNG, JPEG or WebP up to 10 MiB.");
      return;
    }
    setError("");
    setFile(next);
  }
  const key = "support:" + scope;
  useUpdatePending(busy);
  useUpdateDraft(
    key,
    { description, screenshot: file, id },
    Boolean(description || file),
    (value) => {
      if (!value || typeof value !== "object") return;
      if ("description" in value && typeof value.description === "string")
        setDescription(value.description);
      if ("screenshot" in value && value.screenshot instanceof File)
        setFile(value.screenshot);
      if ("id" in value && typeof value.id === "string") setId(value.id);
    },
  );
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const screenshot = file
        ? await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.onerror = () =>
              reject(Error("Could not read the screenshot."));
            reader.readAsDataURL(file);
          })
        : undefined;
      const reportId = id || newReportId();
      setId(reportId);
      const res = await fetch(
        scope === "admin" ? "/api/v1/admin/bug-reports" : "/api/v1/bug-reports",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: reportId,
            description,
            screenshot,
            ...(scope === "admin" || scope === "chooser"
              ? {}
              : { profileId: scope }),
          }),
        },
      );
      if (!res.ok)
        throw Error(
          res.status === 429
            ? "Too many reports. Try again in a minute."
            : "Could not send the report. Check the description and attachment, then retry.",
        );
      setDescription("");
      setFile(null);
      setId("");
      form.reset();
      await discardUpdateDraft(key);
      const result = await res.json?.().catch(() => null);
      if (result?.published === true) {
        setNotice("Report saved and published to GitHub.");
      } else if (result?.published === false) {
        const saved = "Report saved in household administration.";
        const awaitingPublication =
          publishing?.destination === "cloud" ||
          publishing?.destination === "custom";
        setNotice(
          awaitingPublication
            ? saved + " GitHub publication is pending."
            : saved,
        );
      } else {
        setNotice("Report received.");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Report could not be sent.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section id="settings-support" className="profile-page__section">
      <h2>Report a bug</h2>
      {(publishing?.destination === "cloud-sign-in" || !publishing) && (
        <p>
          Help improve StreamerAI by sending bug reports to the project on
          GitHub. To send reports to the project, the household owner must sign
          in to StreamerAI Cloud and connect this server. You can save a local
          report in the meantime.
          {publishing?.canConnectCloud && (
            <>
              {" "}
              <a href="/admin?tab=cloud">Connect StreamerAI Cloud</a>
            </>
          )}
        </p>
      )}
      {publishing?.destination === "cloud" && (
        <p>
          This household is connected to StreamerAI Cloud. Reports can be sent
          to the StreamerAI project on GitHub.
        </p>
      )}
      {publishing?.destination === "local" && (
        <p>
          Reports are saved on this server. Your household administrator can
          configure GitHub publishing for this build.
        </p>
      )}
      <form
        onSubmit={submit}
        onPaste={(event) => {
          if (busy) return;
          const image = Array.from(event.clipboardData.files).find((item) =>
            item.type.startsWith("image/"),
          );
          if (!image) return;
          event.preventDefault();
          attach(image);
        }}
      >
        <fieldset disabled={busy}>
          <label className="field">
            What happened?
            <textarea
              required
              maxLength={10000}
              rows={4}
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
                setId("");
                setNotice("");
              }}
            />
          </label>
          <label className="field">
            Screenshot (optional, PNG, JPEG or WebP up to 10 MiB)
            <input
              ref={inputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => attach(e.target.files?.[0] ?? null)}
            />
          </label>
          <small>
            Copy a screenshot, then paste it here with Ctrl+V or ⌘V.
          </small>
          {file && (
            <div className="report-attachment">
              <span>
                {file.name} · {(file.size / 1024 / 1024).toFixed(2)} MiB
              </span>
              <button
                type="button"
                className="text-button"
                onClick={() => attach(null)}
              >
                Remove screenshot
              </button>
            </div>
          )}
          <p>
            Recent diagnostic events are attached automatically. Your report is
            saved in household administration. The description and diagnostics
            may be published on GitHub. Screenshots stay on your server.
          </p>
          <button
            className="button button--primary"
            disabled={!description.trim()}
          >
            {busy ? "Sending…" : "Send report"}
          </button>
        </fieldset>
      </form>
      {error && <p role="alert">{error}</p>}
      <p role="status">{notice}</p>
    </section>
  );
}

function newReportId() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // HTTP LAN origins still provide getRandomValues.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 15) | 64;
  bytes[8] = (bytes[8]! & 63) | 128;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}
