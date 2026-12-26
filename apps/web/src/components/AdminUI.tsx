import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

import { Icon, type IconName } from "./Icon";

export type AdminIconName = IconName;
export function AdminIcon({ name }: { name: AdminIconName }) {
  return <Icon name={name} className="admin-icon" />;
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
      <AdminIcon name={tone === "warning" ? "warning" : "info"} />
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
