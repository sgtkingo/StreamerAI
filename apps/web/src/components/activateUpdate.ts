import { translate } from "../i18n";
import { UpdateSaveError } from "./updateSave";

/** A waiting worker may already be activating by the time all tabs have saved. */
export function activateUpdate(
  registration: ServiceWorkerRegistration,
  signal: AbortSignal,
) {
  const worker = registration.waiting ?? registration.active;
  if (!worker)
    throw new UpdateSaveError(
      translate("The update is unavailable. Reopen StreamerAI and try again."),
    );

  return new Promise<void>((resolve, reject) => {
    let retry: ReturnType<typeof setTimeout>;
    const cleanup = () => {
      clearTimeout(retry);
      worker.removeEventListener("statechange", changed);
      signal.removeEventListener("abort", aborted);
    };
    const fail = (reason: unknown) => {
      cleanup();
      reject(reason);
    };
    const aborted = () => fail(signal.reason);
    const changed = () => {
      if (worker.state === "activated") {
        cleanup();
        resolve();
      } else if (worker.state === "redundant")
        fail(
          new UpdateSaveError(
            translate(
              "The new version could not be activated. Try the update again.",
            ),
          ),
        );
    };
    const poke = () => {
      changed();
      if (worker.state === "activated" || worker.state === "redundant") return;
      if (worker.state === "installed") {
        try {
          worker.postMessage({ type: "SKIP_WAITING" });
        } catch (reason) {
          fail(reason);
          return;
        }
      }
      retry = setTimeout(poke, 1000);
    };
    if (signal.aborted) return aborted();
    signal.addEventListener("abort", aborted);
    worker.addEventListener("statechange", changed);
    poke();
  });
}
