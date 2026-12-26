import { useTranslation } from "../i18n";
import { useEffect, useRef, useState } from "react";
import { AdminIcon } from "./AdminUI";
import { readMarketplacePath } from "./pluginCatalog";

const origin = "https://marketplace.streamer-ai.workers.dev";
type Selection = NonNullable<ReturnType<typeof readMarketplacePath>>;

export function MarketplaceLauncher({
  busy,
  onSelect,
}: {
  busy: boolean;
  onSelect: (selection: Selection) => void;
}) {
  const t = useTranslation();
  const popup = useRef<{ target: Window; bound: boolean } | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [paste, setPaste] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [invalid, setInvalid] = useState(false);

  useEffect(() => {
    if (paste) input.current?.focus();
  }, [paste]);

  useEffect(() => {
    function receive(event: MessageEvent) {
      const session = popup.current;
      if (
        !session ||
        event.origin !== origin ||
        event.source !== session.target ||
        session.target.closed
      )
        return;
      const data = event.data;
      if (
        data?.type === "streamerai.marketplace.ready" &&
        Object.keys(data).length === 1
      ) {
        session.target.postMessage(
          { type: "streamerai.marketplace.bound" },
          origin,
        );
        session.bound = true;
        return;
      }
      if (
        busy ||
        !session.bound ||
        data?.type !== "streamerai.marketplace.select" ||
        Object.keys(data).length !== 2
      )
        return;
      const selection = readMarketplacePath(data.path);
      if (!selection) return;
      popup.current = null;
      setPaste(false);
      onSelect(selection);
      session.target.postMessage(
        { type: "streamerai.marketplace.accepted" },
        origin,
      );
    }
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [busy, onSelect]);

  function openMarketplace() {
    // The marketplace needs its opener for this single selection.
    const target = window.open(origin + "/#streamer", "_blank");
    popup.current = target ? { target, bound: false } : null;
    setBlocked(!target);
    setInvalid(false);
    setPaste(!target);
  }

  return (
    <div>
      <div className="integration-block__actions">
        <button type="button" disabled={busy} onClick={openMarketplace}>
          <AdminIcon name="arrow" />
          {t("Open public marketplace")}
        </button>
        <button
          type="button"
          disabled={busy}
          aria-expanded={paste}
          aria-controls={paste ? "marketplace-link" : undefined}
          onClick={() => {
            popup.current = null;
            setBlocked(false);
            setInvalid(false);
            setPaste(!paste);
          }}
        >
          <AdminIcon name="link" />
          {t("Open installation link")}
        </button>
      </div>
      {paste && (
        <form
          className="plugin-repository"
          id="marketplace-link"
          onSubmit={(event) => {
            event.preventDefault();
            if (busy) return;
            const selection = readMarketplacePath(input.current?.value);
            if (!selection) {
              setInvalid(true);
              input.current?.focus();
              return;
            }
            popup.current = null;
            setPaste(false);
            onSelect(selection);
          }}
        >
          {blocked && (
            <span role="status">
              {t(
                "Your browser blocked the Marketplace window. Allow pop-ups or paste an installation link below.",
              )}
            </span>
          )}
          <label>
            {t("Installation link")}
            <textarea
              ref={input}
              rows={2}
              autoComplete="off"
              spellCheck={false}
              placeholder="/admin?tab=services&…"
              aria-invalid={invalid}
              aria-describedby={invalid ? "marketplace-link-error" : undefined}
              onChange={() => setInvalid(false)}
            />
          </label>
          {invalid && (
            <span role="alert" id="marketplace-link-error">
              {t(
                "Paste the link you copied from the Marketplace. It should start with /admin.",
              )}
            </span>
          )}
          <div className="integration-block__actions">
            <button type="submit" disabled={busy}>
              <AdminIcon name="check" />
              {t("Review link")}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
