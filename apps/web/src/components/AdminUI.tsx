import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

const paths = {
  settings:
    "M10 2h4l.5 2.4 1.7.7 2-1.3 2.8 2.8-1.3 2 .7 1.7L23 11v2l-2.6.7-.7 1.7 1.3 2-2.8 2.8-2-1.3-1.7.7L14 22h-4l-.5-2.4-1.7-.7-2 1.3L3 17.4l1.3-2-.7-1.7L1 13v-2l2.6-.7.7-1.7-1.3-2 2.8-2.8 2 1.3 1.7-.7ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0Z",
  install: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 7v10M7 12h10",
  reserve: "M5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16l-7-4-7 4ZM12 7v6M9 10h6",
  link: "M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7L12 5M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7L12 19",
  close: "M6 6l12 12M18 6 6 18",
  power: "M12 2v10M6 5a9 9 0 1 0 12 0",
  pause: "M8 5v14M16 5v14",
  back: "M20 12H4m7-7-7 7 7 7",
  copy: "M9 9h12v12H9zM15 5V3H3v12h2",
  wifi: "M2 8a16 16 0 0 1 20 0M5 12a11 11 0 0 1 14 0M8.5 16a5.5 5.5 0 0 1 7 0M12 20h.01",
  pair: "M3 3h6v6H3zM15 3h6v6h-6zM3 15h6v6H3zM15 15h3v3h3v3h-6zM12 3v3m0 6h3m6 0v3M3 12h3m6 3v6",
  disconnect: "M10 4H4v16h6M9 12h12m-5-5 5 5-5 5",
  household: "m3 10 9-7 9 7M5 9v12h14V9M9 21v-8h6v8",
  cloud: "M7 18h11a4 4 0 0 0 .4-8A6.5 6.5 0 0 0 6 8.5 4.8 4.8 0 0 0 7 18Z",
  profiles:
    "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M16 4a4 4 0 0 1 0 8m6 9v-2a4 4 0 0 0-3-3.9M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z",
  devices: "M3 4h18v13H3zM8 21h8m-4-4v4",
  connection:
    "M12 12v9m-4 0 4-9 4 9m-7-3h6M10 9a2 2 0 1 1 4 0 2 2 0 1 1-4 0M7 5a6 6 0 0 0 0 8m10-8a6 6 0 0 1 0 8M4 2a10 10 0 0 0 0 14M20 2a10 10 0 0 1 0 14",
  storage: "M3 13 6 4h12l3 9v7H3zM3 13h18M7 16h1m3 0h1",
  services: "M8 3v5m8-5v5M6 8h12v3a6 6 0 0 1-12 0V8Zm6 9v4",
  agent:
    "M12 3v4M5 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2ZM8 12v2m8-2v2m-6 3h4",
  backups: "M3 11a9 9 0 1 1 2.6 7M3 4v7h7m2-4v5l3 2",
  updates:
    "M20 11a8 8 0 0 0-14.3-4.9M4 13a8 8 0 0 0 14.3 4.9M5 3v4h4m10 14v-4h-4",
  security: "m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Zm-4 9 3 3 5-6",
  support:
    "M9 9a3 3 0 1 1 5 2c-2 1-2 2-2 3m0 3h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z",
  reports:
    "M8 6 6 3m10 3 2-3M8 9V8a4 4 0 0 1 8 0v1M6 9h12v5a6 6 0 0 1-12 0V9Zm6 0v11M3 9l3 2m12 0 3-2M3 14h3m12 0h3m-18 6 4-3m10 0 4 3",
  arrow: "M7 17 17 7M7 7h10v10",
  check: "m5 12 4 4L19 6",
  lock: "M7 10V7a5 5 0 0 1 10 0v3M5 10h14v11H5zM12 14v3",
  trash: "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7",
  download: "M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5",
  info: "M12 11v6m0-10h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z",
  captions:
    "M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM6 12h3m4 0h5M6 16h7m3 0h2",
  waveform: "M2 10v4m4-8v12m4-15v18m4-13v8m4-11v14m4-9v4",
  bolt: "M14 2 3 14h7l-1 8L21 9h-8Z",
  clock: "M12 7v5l3 2M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z",
} as const;

export type AdminIconName = keyof typeof paths;
export function AdminIcon({ name }: { name: AdminIconName }) {
  return (
    <svg
      className="admin-icon"
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}

export function AdminStatus({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "success" | "warning" | "danger" | "neutral" | "official";
}) {
  return (
    <span className={`admin-status admin-status--${tone}`}>
      <span aria-hidden="true" />
      {children}
    </span>
  );
}

export function AdminNote({
  children,
  tone = "info",
}: {
  children: ReactNode;
  tone?: "info" | "warning";
}) {
  return (
    <div className={`admin-note admin-note--${tone}`}>
      <AdminIcon name={tone === "warning" ? "security" : "info"} />
      <div>{children}</div>
    </div>
  );
}

export function AdminHelp({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const [position, setPosition] = useState<{
    left: number;
    top: number;
    above: boolean;
  } | null>(null);
  const show = useCallback(() => {
    const rect = button.current?.getBoundingClientRect();
    if (!rect) return;
    if (rect.bottom < 0 || rect.top > window.innerHeight) {
      setPosition(null);
      return;
    }
    const above = window.innerHeight - rect.bottom < 180;
    setPosition({
      left: Math.max(
        16,
        Math.min(
          rect.left - 120,
          window.innerWidth - Math.min(290, window.innerWidth - 32) - 16,
        ),
      ),
      top: above ? rect.top - 10 : rect.bottom + 10,
      above,
    });
  }, []);
  const open = position !== null;
  useEffect(() => {
    if (!open) return;
    const reposition = () => {
      // Keyboard focus may scroll the trigger into view. Keep its help open
      // through that scroll and viewport changes, anchored to the new position.
      if (document.activeElement === button.current) show();
      else setPosition(null);
    };
    window.addEventListener("scroll", reposition, true);
    window.addEventListener("resize", reposition);
    return () => {
      window.removeEventListener("scroll", reposition, true);
      window.removeEventListener("resize", reposition);
    };
  }, [open, show]);
  return (
    <>
      <button
        ref={button}
        type="button"
        className="admin-help"
        aria-label={label}
        aria-describedby={position ? id : undefined}
        onMouseEnter={show}
        onMouseLeave={() => {
          if (document.activeElement !== button.current) setPosition(null);
        }}
        onFocus={show}
        onBlur={() => setPosition(null)}
        onClick={show}
        onKeyDown={(event) => {
          if (event.key === "Escape") setPosition(null);
        }}
      >
        <AdminIcon name="info" />
      </button>
      {position &&
        createPortal(
          <span
            id={id}
            role="tooltip"
            className="admin-help__tooltip"
            style={{
              left: position.left,
              top: position.top,
              transform: position.above ? "translateY(-100%)" : undefined,
            }}
          >
            {children}
          </span>,
          document.body,
        )}
    </>
  );
}
