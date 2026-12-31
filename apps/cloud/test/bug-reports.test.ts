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

it("uses Worker-compatible requests, reconciles lost responses and only charges new submissions against the hourly quota", async () => {
  const f = fixture();
  f.env.STREAMERAI_ISSUES_PAT = "secret";
  let body = "";
  const github = vi.fn(async (_url: string, init: RequestInit) => {
    if (init.redirect !== "manual") throw new TypeError("Unsupported redirect");
    if (init.method === "GET") return Response.json([{ number: 123, body }]);
    if (!body) {
      body = JSON.parse(String(init.body)).body;
      throw new Error("lost response");
    }
    return Response.json({ number: 42 });
  });
  vi.stubGlobal("fetch", github);
  try {
    let { token } = await deviceToken(f);
    const id = crypto.randomUUID();
    const send = (reportId = id) =>
      f.request("/v1/bug-reports", {
        method: "POST",
        token,
        data: {
          action: "publish",
          id: reportId,
          description: "Test",
          diagnostics: {},
        },
      });
    expect((await send()).status).toBe(502);
    expect((await send()).status).toBe(409);
    f.advance(60_000);
    expect(await (await send()).json()).toEqual({ number: 123 });
    for (let n = 0; n < 9; n++)
      expect((await send(crypto.randomUUID())).status).toBe(200);
    const limited = await send(crypto.randomUUID());
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("3540");
    expect(await (await send()).json()).toEqual({ number: 123 });
    expect(github).toHaveBeenCalledTimes(11);
    f.advance(3_540_000);
    ({ token } = await deviceToken(f));
    github.mockResolvedValueOnce(
      new Response(null, { status: 429, headers: { "retry-after": "600" } }),
    );
    expect((await send(crypto.randomUUID())).headers.get("retry-after")).toBe(
      "600",
    );
    github.mockResolvedValueOnce(Response.redirect("https://example.test/"));
    expect((await send(crypto.randomUUID())).status).toBe(502);
  } finally {
    vi.unstubAllGlobals();
    f.close();
  }
});
