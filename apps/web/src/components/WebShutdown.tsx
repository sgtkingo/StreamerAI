import { useEffect, useLayoutEffect, useRef } from "react";

export function WebShutdown({
  label,
  stopped,
  onStop,
  onRestart,
}: {
  label: string;
  stopped: boolean;
  onStop: () => void;
  onRestart: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current!;
    if (node.showModal) node.showModal();
    else node.open = true;
    return () => node.close?.();
  }, []);
  useEffect(() => {
    if (stopped) {
      // The viewer and background services have unmounted. A normal
      // browser tab may reject close(), leaving the restart action.
      try {
        if (window.self === window.top) window.close();
      } catch {
        // Sandboxed tabs can deny the request.
      }
      return;
    }
    const timer = setTimeout(onStop, 600);
    return () => clearTimeout(timer);
  }, [stopped, onStop]);
  return (
    <dialog
      ref={dialog}
      className="web-shutdown"
      aria-label="StreamerAI"
      onCancel={(event) => event.preventDefault()}
    >
      {stopped ? (
        <button type="button" autoFocus onClick={onRestart}>
          {label}
        </button>
      ) : (
        <svg
          aria-hidden="true"
          width="72"
          height="72"
          viewBox="0 0 64 64"
          fill="none"
          stroke="#ff3042"
          strokeWidth="5"
          strokeLinecap="round"
        >
          <path d="M32 6v24 M18 14a23 23 0 1 0 28 0" />
        </svg>
      )}
    </dialog>
  );
}
