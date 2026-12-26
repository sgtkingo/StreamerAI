import { t } from "./i18n.js";
import { ServerConnectionError } from "@streamer-ai/discovery";

/** Electron reports Chromium errors during both discovery and navigation. */
export function connectionError(error: unknown): Error {
  if (!(error instanceof Error))
    return new Error(t("The server could not be opened."));
  if (error instanceof ServerConnectionError || error.name === "AbortError")
    return error;
  const message = error.message;
  if (/\bERR_(?:CERT_|SSL_)/.test(message))
    return new ServerConnectionError(
      t(
        "The server certificate is not trusted. Check the server address and certificate.",
      ),
      "identity",
    );
  const dns =
    /\bERR_(NAME_NOT_RESOLVED|NAME_RESOLUTION_FAILED|DNS_TIMED_OUT)\b/.test(
      message,
    );
  if (
    dns ||
    /\bERR_(ADDRESS_UNREACHABLE|CONNECTION_\w+|INTERNET_DISCONNECTED|TIMED_OUT|FAILED|NETWORK_CHANGED)\b|fetch failed/i.test(
      message,
    ) ||
    error.name === "TimeoutError"
  ) {
    const reason = dns
      ? t("The server name could not be resolved. Check the address.")
      : t("The server is unreachable. Check your network connection.");
    return new ServerConnectionError(
      reason +
        " " +
        t(
          "For a private server, connect your VPN or sign in to Cloudflare One (WARP).",
        ),
      "unavailable",
    );
  }
  if (/ERR_|net::|Invalid URL/i.test(message))
    return new ServerConnectionError(
      t(
        "Check the server address, including https:// and its port. Then search again or retry.",
      ),
      "unavailable",
    );
  return error;
}
