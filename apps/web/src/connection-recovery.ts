export const connectionInterrupted = "streamer:connection-interrupted";

export function isGatewayFailure(response: Response) {
  return (
    (response.status >= 520 && response.status <= 530) ||
    ([401, 403, 502, 503, 504].includes(response.status) &&
      !response.headers.get("content-type")?.includes("json"))
  );
}

export async function checkConnection(signal: AbortSignal) {
  try {
    const response = await fetch("/api/v1/installation/discovery", {
      cache: "no-store",
      credentials: "same-origin",
      redirect: "manual",
      headers: { Accept: "application/json" },
      signal: AbortSignal.any([signal, AbortSignal.timeout(5_000)]),
    });
    if (
      response.type === "opaqueredirect" ||
      [401, 403].includes(response.status)
    )
      return "access";
    if (!response.ok) return "unavailable";
    const identity = await response.json();
    return identity?.protocol === "streamerai-discovery" &&
      identity.version === 1
      ? "connected"
      : "unavailable";
  } catch {
    return "unavailable";
  }
}
