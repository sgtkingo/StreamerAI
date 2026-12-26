import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ToastProvider, useToasts, type ToastKind } from "./ToastProvider";

function Trigger({ kind, onClick }: { kind: ToastKind; onClick: () => void }) {
  const { showToast } = useToasts();
  return (
    <button
      onClick={() =>
        showToast("Message", kind, { action: { label: "Undo", onClick } })
      }
    >
      Notify
    </button>
  );
}

it.each(["info", "success", "warning", "error"] as const)(
  "shows a decorative %s icon without replacing the message or its action",
  (kind) => {
    const undo = vi.fn();
    render(
      <ToastProvider>
        <Trigger kind={kind} onClick={undo} />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Notify" }));
    const toast = screen.getByRole(kind === "error" ? "alert" : "status");
    expect(toast).toHaveTextContent("Message");
    expect(toast.querySelector(`[data-icon="${kind}"]`)).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(undo).toHaveBeenCalledOnce();
    expect(toast).not.toBeInTheDocument();
  },
);
