import { it, expect } from "vitest";
import { advertisedServerUrl } from "../src/services/server-discovery.js";
it("chooses the peer LAN over a virtual adapter and keeps explicit WARP URLs", () => {
  const network = (address: string) => ({
    address,
    netmask: "255.255.255.0",
    family: "IPv4" as const,
    internal: false,
    mac: "",
    cidr: address + "/24",
  });
  const adapters = {
    vpn: [network("10.20.30.1")],
    lan: [network("192.168.2.3")],
  };
  const origin = "http://localhost:8080",
    peer = "192.168.2.50";
  expect(advertisedServerUrl(origin, undefined, peer, adapters)).toBe(
    "http://192.168.2.3:8080",
  );
  const privateUrl = "https://home.example.com:8445";
  expect(advertisedServerUrl(origin, privateUrl, peer, adapters)).toBe(
    privateUrl,
  );
});
