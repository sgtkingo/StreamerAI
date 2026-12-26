import { translate, useDocumentTranslation } from "../i18n";
import { useEffect, useRef, useState } from "react";
import { reloadPage, watchForUpdate } from "./updateWorker";
import {
  hasUpdateSaves,
  saveBeforeUpdate,
  UpdateSaveError,
} from "./updateSave";
import { UpdateCoordinator, type UpdatePhase } from "./updateCoordinator";
import { activateUpdate } from "./activateUpdate";
import { Icon } from "./Icon";

const status = {
  saving: "Saving changes…",
  waiting: "Waiting for the other tab to update…",
  activating: "Activating the update…",
  reloading: "Reloading StreamerAI…",
};

const updateError = (reason: unknown) =>
  reason instanceof UpdateSaveError
    ? reason.message
    : translate(
        "Changes could not be saved or the update could not be applied. Check your settings and try again.",
      );

export function UpdateNotice() {
  const t = useDocumentTranslation();
  const [registration, setRegistration] = useState<ServiceWorkerRegistration>();
  const [phase, setPhase] = useState<UpdatePhase | null>(null);
  const applying = phase !== null;
  const [error, setError] = useState("");
  const coordinator = useRef<UpdateCoordinator | null>(null);
  const notice = useRef<HTMLElement>(null);

  useEffect(() => watchForUpdate(setRegistration), []);

  useEffect(() => {
    const connect = () => {
      if (coordinator.current) return;
      coordinator.current = new UpdateCoordinator({
        connection:
          typeof BroadcastChannel === "undefined"
            ? null
            : new BroadcastChannel("streamerai-update-readiness-v1"),
        prepare: saveBeforeUpdate,
        reload: reloadPage,
        busy: hasUpdateSaves,
        onPhase: (next) => {
          setPhase(next);
          if (next) setError("");
        },
        onError: (reason) => setError(updateError(reason)),
      });
    };
    const leave = () => {
      coordinator.current?.dispose();
      coordinator.current = null;
    };
    connect();
    window.addEventListener("pagehide", leave);
    window.addEventListener("pageshow", connect);
    return () => {
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("pageshow", connect);
      leave();
    };
  }, []);

  useEffect(() => {
    if (!applying) return;
    // Prevent edits while saves are in flight, in both the initiating tab and peers.
    const root = document.getElementById("root");
    const previous = new Map<HTMLElement, boolean>();
    const lock = () => {
      for (const element of Array.from(root?.children ?? [])) {
        if (
          !(element instanceof HTMLElement) ||
          element.contains(notice.current)
        )
          continue;
        if (!previous.has(element)) previous.set(element, element.inert);
        element.inert = true;
      }
    };
    lock();
    const observer = new MutationObserver(lock);
    if (root) observer.observe(root, { childList: true });
    return () => {
      observer.disconnect();
      for (const [element, inert] of previous) element.inert = inert;
    };
  }, [applying]);

  if (!registration && !applying && !error) return null;
  const activate = async () => {
    setError("");
    try {
      await coordinator.current?.apply(async (signal) => {
        if (registration) await activateUpdate(registration, signal);
        else {
          // A peer may have received the update prompt first.
          const current = await navigator.serviceWorker.getRegistration();
          if (!current) throw new Error(t("Update is unavailable"));
          await activateUpdate(current, signal);
        }
      });
    } catch (reason) {
      setError(updateError(reason));
    }
  };

  return (
    <aside
      ref={notice}
      className="deployment-update"
      aria-label={t("Application update")}
      aria-busy={applying}
    >
      <span role="status">
        <Icon
          name={phase ? "loading" : error ? "warning" : "updates"}
          size={20}
        />
        {phase
          ? t(status[phase])
          : error
            ? t("Update paused.")
            : t("A new version is ready.")}
      </span>
      <button
        type="button"
        disabled={applying}
        onClick={() => {
          void activate();
        }}
      >
        {applying
          ? t("Updating…")
          : error
            ? t("Retry update")
            : t("Update now")}
      </button>
      {error && <span role="alert">{error}</span>}
    </aside>
  );
}
