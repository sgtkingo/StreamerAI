import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SupportPanel } from "./SupportPanel";
afterEach(() => vi.unstubAllGlobals());
it("retains a failed report and retries with the same identifier", async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce({ ok: false })
    .mockResolvedValueOnce({ ok: true });
  vi.stubGlobal("fetch", fetcher);
  render(<SupportPanel scope="alex" />);
  fireEvent.change(screen.getByLabelText("What happened?"), {
    target: { value: "Playback stopped" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send report" }));
  await screen.findByRole("alert");
  expect(screen.getByLabelText("What happened?")).toHaveValue(
    "Playback stopped",
  );
  fireEvent.click(screen.getByRole("button", { name: "Send report" }));
  await screen.findByText("Report received.");
  expect(fetcher.mock.calls[1]?.[1].body).toBe(fetcher.mock.calls[0]?.[1].body);
  expect(JSON.parse(fetcher.mock.calls[0]?.[1].body)).toMatchObject({
    description: "Playback stopped",
    profileId: "alex",
  });
});

it("accepts a pasted screenshot on the chooser without selecting or unlocking a profile", async () => {
  const send = vi.fn().mockResolvedValue(Response.json({ published: true }));
  vi.stubGlobal("fetch", send);
  render(<SupportPanel scope="chooser" />);
  const input = screen.getByLabelText("What happened?");
  fireEvent.change(input, { target: { value: "Unable to connect" } });
  const file = new File(["data"], "screen.png", { type: "image/png" });
  fireEvent.paste(input, { clipboardData: { files: [file] } });
  expect(screen.getByText(/screen.png/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Send report" }));
  await screen.findByText(/saved and published/);
  const report = JSON.parse(send.mock.calls[0]![1].body);
  expect(send.mock.calls[0]![0]).toBe("/api/v1/bug-reports");
  expect(report.profileId).toBeUndefined();
  expect(report.screenshot).toMatch(/^data:image\/png;base64,/);
});
