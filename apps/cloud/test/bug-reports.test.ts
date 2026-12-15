import { it, expect, vi } from "vitest";
import { fixture } from "./helpers.js";
import { deviceToken } from "./household-helpers.js";

it("publishes once from an approved cloud device, filters diagnostics and restricts issue closure to the same account", async () => {
  const f = fixture();
  const github = vi
    .fn()
    .mockImplementation(async () => Response.json({ number: 42 }));
  vi.stubGlobal("fetch", github);
  try {
    const { token } = await deviceToken(f);
    const second = await deviceToken(f, "b");
    const id = crypto.randomUUID();
    const data = {
      id,
      action: "publish",
      description: "Video stopped",
      diagnostics: { serverVersion: "0.20.4", path: "private" },
      logs: [{ code: "PLAYBACK_ERROR", url: "private" }],
      screenshot: "private",
    };
    const send = (credential = token, payload: unknown = data) =>
      f.request("/v1/bug-reports", {
        method: "POST",
        token: credential,
        data: payload,
      });
    expect((await send()).status).toBe(503);
    f.env.STREAMERAI_ISSUES_PAT = "secret";
    expect(
      (
        await f.request("/v1/bug-reports", {
          method: "POST",
          account: "a",
          data,
        })
      ).status,
    ).toBe(403);
    expect((await send()).status).toBe(200);
    expect(await (await send()).json()).toEqual({ number: 42 });
    expect(github).toHaveBeenCalledOnce();
    expect(github.mock.calls[0]![1].body).toContain("PLAYBACK_ERROR");
    expect(github.mock.calls[0]![1].body).not.toContain("private");
    const close = { action: "close", id, number: 42 };
    expect((await send(second.token, close)).status).toBe(404);
    expect((await send(token, { ...close, number: 99 })).status).toBe(404);
    expect((await send(token, close)).status).toBe(200);
    expect(github.mock.calls[1]![0]).toBe(
      "https://api.github.com/repos/sgtkingo/StreamerAI/issues/42",
    );
    expect(github.mock.calls[1]![1].method).toBe("PATCH");
  } finally {
    vi.unstubAllGlobals();
    f.close();
  }
});
