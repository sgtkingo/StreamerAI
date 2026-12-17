import { get as httpGet } from "node:http";
import { get as httpsGet } from "node:https";
import { networkInterfaces } from "node:os";
import { isIP } from "node:net";

// Probe fixed local endpoints only. No DNS, redirects, cookies or CLI tokens.
async function localJson(url: URL, address: string) {
  const secure = url.protocol === "https:";
  return new Promise<Record<string, unknown> | undefined>((resolve) => {
    const fail = () => resolve(undefined);
    const request = (secure ? httpsGet : httpGet)(
      {
        hostname: address,
        port: url.port || (secure ? 443 : 80),
        path: url.pathname,
        headers: { host: url.host },
        servername: secure && !isIP(url.hostname) ? url.hostname : undefined,
        signal: AbortSignal.timeout(2000),
        agent: false,
        rejectUnauthorized: true,
      },
      (response) => {
        response.on("error", fail);
        if (response.statusCode !== 200 && response.statusCode !== 503) {
          response.destroy();
          return fail();
        }
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (chunk: string) => {
          body += chunk;
          if (body.length > 8192) {
            response.destroy();
            fail();
          }
        });
        response.on("end", () => {
          try {
            const data = JSON.parse(body);
            if (data && typeof data === "object")
              return resolve({ ...data, httpStatus: response.statusCode });
          } catch {
            // A different local service may be listening on this port.
          }
          fail();
        });
      },
    );
    request.on("error", fail);
  });
}

function localAddresses() {
  return Object.values(networkInterfaces())
    .flatMap((items) => items ?? [])
    .filter((entry) => entry.family === "IPv4" && !entry.internal)
    .sort(
      (a, b) =>
        Number(b.netmask === "255.255.255.255") -
        Number(a.netmask === "255.255.255.255"),
    )
    .map((entry) => entry.address);
}

export async function checkWarpHealth(
  origin: string,
  serverId: string,
  probe = localJson,
  addresses = localAddresses(),
) {
  // The advertised hostname may only resolve on enrolled devices. Keep TLS
  // certificate validation and the advertised Host when dialing local IPs.
  const url = new URL("/api/v1/installation/discovery", origin);
  const hosts = isIP(url.hostname.replace(/^\[|\]$/g, ""))
    ? addresses.filter((address) => address === url.hostname)
    : addresses;
  const gateways = [...new Set(hosts)].slice(0, 8).map(async (address) => {
    const data = await probe(url, address);
    return (
      data?.httpStatus === 200 &&
      data.protocol === "streamerai-discovery" &&
      data.version === 1 &&
      data.serverId === serverId
    );
  });
  const connectors = [20241, 20242, 20243, 20244, 20245].map(async (port) => {
    const data = await probe(
      new URL(`http://127.0.0.1:${port}/ready`),
      "127.0.0.1",
    );
    if (
      !data ||
      typeof data.connectorId !== "string" ||
      !data.connectorId ||
      !Number.isSafeInteger(data.readyConnections) ||
      data.status !== data.httpStatus
    )
      return undefined;
    return data.status === 200 && Number(data.readyConnections) > 0;
  });
  const [results, routes] = await Promise.all([
    Promise.all(connectors),
    Promise.all(gateways),
  ]);
  return {
    connectors: results.filter((result) => result !== undefined).length,
    ready: results.filter(Boolean).length,
    gatewayVerified: routes.some(Boolean),
  };
}
