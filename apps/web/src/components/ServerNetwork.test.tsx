import { render, screen, fireEvent } from "@testing-library/react";
import { it, expect, vi } from "vitest";
import { ServerNetwork } from "./ServerNetwork";

it("shows active ports and only prepares a local command for valid changes", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      Response.json({
        managed: true,
        platform: "win32",
        ports: [9443, 4400, 8444],
        listening: [true, true, false],
      }),
    ),
  );
  try {
    render(<ServerNetwork />);
    const input = await screen.findByLabelText("HTTPS");
    expect(screen.getByText(/8444 · Not listening/)).toBeVisible();
    fireEvent.change(input, { target: { value: "4400" } });
    expect(screen.getByRole("alert")).toBeVisible();
    expect(screen.queryByText(/--ports/)).toBeNull();
    fireEvent.change(input, { target: { value: "9450" } });
    expect(screen.getByText(/--ports 9450,4400,8444/)).toBeVisible();
  } finally {
    vi.unstubAllGlobals();
  }
});
