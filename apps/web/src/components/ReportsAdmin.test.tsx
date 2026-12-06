import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ReportsAdmin } from "./ReportsAdmin";

afterEach(() => vi.unstubAllGlobals());

it("filters the inbox and moves a published report out of the review queue", async () => {
  const report = {
    id: "report-id",
    description: "Playback froze",
    created: "2026-12-06T19:00:00Z",
    diagnostics: {},
    logs: [],
    screenshot: false,
    solved: false,
    issue: null,
    repo: "owner/repo",
  };
  const state = { githubConfigured: true, mode: "review", reports: [report] };
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json(state))
    .mockResolvedValueOnce(Response.json({ ok: true }))
    .mockResolvedValueOnce(
      Response.json({ ...state, reports: [{ ...report, issue: 42 }] }),
    );
  vi.stubGlobal("fetch", fetcher);

  render(<ReportsAdmin />);
  fireEvent.click(
    await screen.findByRole("button", { name: /Awaiting review/ }),
  );
  const card = screen.getByRole("article", { name: "Playback froze" });
  fireEvent.click(
    within(card).getByRole("button", { name: "Publish to GitHub" }),
  );
  await screen.findByText("No reports with this status.");
  expect(fetcher).toHaveBeenNthCalledWith(
    2,
    "/api/v1/admin/reports/report-id/approve",
    expect.objectContaining({ method: "POST" }),
  );
  fireEvent.click(screen.getByRole("button", { name: /Published/ }));
  expect(
    screen.getByRole("link", { name: "GitHub issue #42" }),
  ).toHaveAttribute("href", "https://github.com/owner/repo/issues/42");
});
