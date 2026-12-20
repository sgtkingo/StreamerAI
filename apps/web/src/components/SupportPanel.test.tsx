import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SupportPanel } from "./SupportPanel";
afterEach(() => vi.unstubAllGlobals());
it("retains a failed report and retries with the same identifier", async () => {
  const submit = vi
    .fn()
    .mockResolvedValueOnce({ ok: false })
    .mockResolvedValueOnce({ ok: true });
  const fetcher = vi.fn((_url, options) =>
    options?.method === "POST"
      ? submit(options)
      : Promise.resolve(
          Response.json({ destination: "local", canConnectCloud: false }),
        ),
  );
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
  expect(submit.mock.calls[1]?.[0].body).toBe(submit.mock.calls[0]?.[0].body);
  expect(JSON.parse(submit.mock.calls[0]?.[0].body)).toMatchObject({
    description: "Playback stopped",
    profileId: "alex",
  });
});

it("accepts a pasted screenshot on the chooser without selecting or unlocking a profile", async () => {
  const send = vi.fn().mockResolvedValue(Response.json({ published: true }));
  vi.stubGlobal("fetch", (url: string, options?: RequestInit) =>
    options?.method === "POST"
      ? send(url, options)
      : Promise.resolve(
          Response.json({ destination: "cloud", canConnectCloud: false }),
        ),
  );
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

it("explains the Cloud sign-in requirement and links the owner to Cloud settings", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue(
        Response.json({ destination: "cloud-sign-in", canConnectCloud: true }),
      ),
  );
  render(<SupportPanel scope="chooser" />);
  expect(
    screen.getByText(
      /household owner first needs to sign in to StreamerAI Cloud/i,
    ),
  ).toBeVisible();
  expect(
    await screen.findByRole("link", { name: "Connect StreamerAI Cloud" }),
  ).toHaveAttribute("href", "/admin?tab=cloud");
});
