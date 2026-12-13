import { ServerConnectionError } from "@streamer-ai/discovery";
import { expect, it } from "vitest";
import { connectionError } from "../src/connection-error.js";

it.each([
  "net::ERR_NAME_NOT_RESOLVED",
  "ERR_ADDRESS_UNREACHABLE",
  "net::ERR_CONNECTION_TIMED_OUT",
])("offers a private network check for %s and keeps retrying", (code) => {
  const result = connectionError(new Error(code));
  expect(result).toMatchObject({ kind: "unavailable" });
  expect(result.message).toContain("Cloudflare One (WARP)");
  expect(result.message).not.toContain(code);
});

it("stops automatic retries for an untrusted discovery certificate", () => {
  expect(
    connectionError(new Error("net::ERR_CERT_AUTHORITY_INVALID")),
  ).toMatchObject({ kind: "identity" });
});

it("preserves access errors and cancellation", () => {
  const access = new ServerConnectionError("Sign in", "access");
  const cancel = new DOMException("Cancelled", "AbortError");
  expect(connectionError(access)).toBe(access);
  expect(connectionError(cancel)).toBe(cancel);
});
