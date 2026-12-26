import { useTranslation } from "../../i18n";
export type UiStatus = "idle" | "working" | "success" | "error" | "unavailable";

const statusLabel: Record<UiStatus, string> = {
  idle: "Not connected",
  working: "Checking…",
  success: "Connected",
  error: "Needs attention",
  unavailable: "Coming next",
};

export function StatusBadge({
  status,
  label,
}: {
  status: UiStatus;
  label?: string;
}) {
  const t = useTranslation();
  return (
    <span className={`status-badge status-badge--${status}`}>
      <span className="status-dot" aria-hidden="true" />
      {label ?? t(statusLabel[status])}
    </span>
  );
}
