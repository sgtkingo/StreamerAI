// The plugin's controlling event can be missed, or arrive after a save timeout.
// Only the coordinator may reload a page that has finished saving.
export function watchForUpdate(
  ready: (registration: ServiceWorkerRegistration) => void,
) {
  if (!import.meta.env.PROD || !navigator.serviceWorker) return;
  const controller = new AbortController();
  const { signal } = controller;
  void navigator.serviceWorker
    .register("/sw.js")
    .then((registration) => {
      if (signal.aborted) return;
      const check = () => {
        if (registration.waiting && registration.active) ready(registration);
      };
      const watch = () => {
        registration.installing?.addEventListener("statechange", check, {
          signal,
        });
        check();
      };
      registration.addEventListener("updatefound", watch, { signal });
      watch();
    })
    .catch(() => {
      // An unavailable service worker must not block normal use of the app.
    });
  return () => controller.abort();
}

export function reloadPage() {
  window.location.reload();
}
