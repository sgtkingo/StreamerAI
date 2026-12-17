import { expect, it, vi } from "vitest";
import { checkWarpHealth } from "../src/services/warp-health.js";

const origin = "https://private.example.test:8445";
const gateway = {
  httpStatus: 200,
  protocol: "streamerai-discovery",
  version: 1,
  serverId: "home",
};
const connected = {
  httpStatus: 200,
  status: 200,
  connectorId: "first",
  readyConnections: 4,
};

it("verifies the advertised server even when private DNS is unavailable and counts only cloudflared", async () => {
  const probe = vi.fn(async (url: URL, ip: string) => {
    if (url.protocol === "https:") {
      expect(url.href).toBe(origin + "/api/v1/installation/discovery");
      return ip === "10.0.0.1" ? gateway : undefined;
    }
    expect(ip).toBe("127.0.0.1");
    expect(url.pathname).toBe("/ready");
    if (url.port === "20241") return connected;
    if (url.port === "20242")
      return { ...connected, connectorId: "second", readyConnections: 1 };
    return { httpStatus: 200, status: 200 };
  });
  const result = await checkWarpHealth(origin, "home", probe, [
    "10.0.0.1",
    "10.0.0.2",
  ]);
  expect(result).toEqual({ connectors: 2, ready: 2, gatewayVerified: true });
  expect(probe).toHaveBeenCalledTimes(7);
});

it("reports partial readiness and rejects a different server behind a valid certificate", async () => {
  const result = await checkWarpHealth(
    origin,
    "other",
    async (url) => {
      if (url.protocol === "https:") return gateway;
      if (url.port === "20241") return connected;
      if (url.port === "20242")
        return {
          ...connected,
          connectorId: "second",
          readyConnections: 0,
          httpStatus: 503,
          status: 503,
        };
      return undefined;
    },
    ["10.0.0.1"],
  );
  expect(result).toEqual({ connectors: 2, ready: 1, gatewayVerified: false });
});

it("never dials a configured IP outside this host or treats missing probes as ready", async () => {
  const probe = vi.fn(async (_url: URL, _ip: string) => undefined);
  const result = await checkWarpHealth("https://10.0.0.2", "home", probe, [
    "10.0.0.1",
  ]);
  expect(result).toEqual({ connectors: 0, ready: 0, gatewayVerified: false });
  expect(probe.mock.calls.every(([, ip]) => ip === "127.0.0.1")).toBe(true);
});
