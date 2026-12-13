import { ServerConnectionError } from "@streamer-ai/discovery";

/** Electron reports Chromium errors during both discovery and navigation. */
export function connectionError(error: unknown): Error {
  if (!(error instanceof Error))
    return new Error("The server could not be opened.");
  if (error instanceof ServerConnectionError || error.name === "AbortError")
    return error;
  const message = error.message;
  if (/\bERR_CERT_/.test(message))
    return new ServerConnectionError(
      "The server certificate is not trusted. Check the server address and certificate.",
      "identity",
    );
  const dns =
    /\bERR_(NAME_NOT_RESOLVED|NAME_RESOLUTION_FAILED|DNS_TIMED_OUT)\b/.test(
      message,
    );
  if (
    dns ||
    /\bERR_(ADDRESS_UNREACHABLE|CONNECTION_TIMED_OUT|NETWORK_CHANGED)\b/.test(
      message,
    ) ||
    error.name === "TimeoutError"
  ) {
    const reason = dns
      ? "The server name could not be resolved. Check the address."
      : "The server is unreachable. Check your network connection.";
    return new ServerConnectionError(
      reason +
        " For a private server, connect your VPN or sign in to Cloudflare One (WARP).",
      "unavailable",
    );
  }
  return error;
}
