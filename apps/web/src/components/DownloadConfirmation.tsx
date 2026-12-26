import { useTranslation } from "../i18n";
import { useId, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import type { AgentDownload } from "@streamer-ai/contracts";
import { Icon } from "./Icon";

export function downloadSize(bytes: number) {
  return bytes >= 1e9
    ? (bytes / 1e9).toFixed(2) + " GB"
    : (bytes / 1e6).toFixed(1) + " MB";
}

export function DownloadConfirmation({
  downloads,
  onDecision,
  busy = false,
  note,
  error,
}: {
  downloads: AgentDownload[];
  onDecision: (accepted: boolean) => void;
  busy?: boolean;
  note: string;
  error?: string;
}) {
  const t = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  const title = useId();
  const description = useId();
  useLayoutEffect(() => {
    const dialog = ref.current!;
    if (dialog.showModal) dialog.showModal();
    else dialog.setAttribute("open", "");
    return () => dialog.close?.();
  }, []);
  const estimated = downloads.some((d) => d.estimated);
  const unknown = downloads.some((d) => d.bytes === null);
  const total = downloads.reduce((sum, d) => sum + (d.bytes ?? 0), 0);
  return createPortal(
    <dialog
      ref={ref}
      className="agent-download-dialog"
      aria-labelledby={title}
      aria-describedby={description}
      aria-modal="true"
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape") {
          event.preventDefault();
          if (!busy) onDecision(false);
        }
      }}
      onClick={(event) => event.stopPropagation()}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onDecision(false);
      }}
    >
      <h2 id={title}>
        <Icon name="download" size={22} />
        {t("Allow this download?")}
      </h2>
      <div id={description}>
        <p>{t("Here’s what your server needs to do to finish setup.")}</p>
        <ul>
          {downloads.map((d) => (
            <li key={d.action}>
              <span>{d.action}</span>
              {downloads.length > 1 && d.bytes !== null && (
                <strong>
                  {d.estimated ? "≈ " : ""}
                  {downloadSize(d.bytes)}
                </strong>
              )}
            </li>
          ))}
        </ul>
        <div className="agent-download-dialog__total">
          <span>
            {estimated ? t("Estimated download") : t("Total download")}
          </span>
          <strong>
            {unknown ? t("Size unavailable") : downloadSize(total)}
          </strong>
        </div>
        <p>{note}</p>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="agent-download-dialog__actions">
        <button
          type="button"
          className="button button--secondary"
          disabled={busy}
          onClick={() => onDecision(false)}
        >
          {t("Decline")}
        </button>
        <button
          type="button"
          className="button button--primary"
          disabled={busy}
          onClick={() => onDecision(true)}
        >
          <Icon name="download" size={17} />
          {t("Allow download")}
        </button>
      </div>
    </dialog>,
    document.body,
  );
}
