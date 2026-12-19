import { lookup } from "node:dns";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";
import { assertPublicUrl } from "@streamer-ai/sdk";

const denied = new BlockList();
for (const [address, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const)
  denied.addSubnet(address, bits);
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
for (const [address, bits] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
] as const)
  denied.addSubnet(address, bits, "ipv6");

export function publicDestination(address: string) {
  const family = isIP(address);
  return family === 4
    ? !denied.check(address)
    : family === 6 &&
        !address.includes("%") &&
        globalV6.check(address, "ipv6") &&
        !denied.check(address, "ipv6");
}

export type PluginTransport = (
  url: string,
  options: {
    purpose: "catalog" | "package" | "adapter";
    limit: number;
    signal: AbortSignal;
    body?: string;
  },
) => Promise<Buffer>;

export function releaseRedirect(source: URL, location: string): URL {
  const target = new URL(location);
  if (
    source.hostname !== "github.com" ||
    !source.pathname.includes("/releases/download/") ||
    target.protocol !== "https:" ||
    target.port ||
    target.username ||
    target.password ||
    target.hash ||
    ![
      "release-assets.githubusercontent.com",
      "objects.githubusercontent.com",
      "github-releases.githubusercontent.com",
    ].includes(target.hostname)
  )
    throw new Error("Unsupported package redirect.");
  return target;
}

// Validate the actual address at connect time. Avoid pooling across trust
// boundaries. HTTPS still verifies the original DNS name and sends its SNI.
export const pluginTransport: PluginTransport = (url, options) => {
  const visit = (target: URL, redirect: boolean): Promise<Buffer> =>
    new Promise((resolve, reject) => {
      const req = request(
        target,
        {
          method: options.body === undefined ? "GET" : "POST",
          agent: false,
          signal: options.signal,
          headers:
            options.body === undefined
              ? {}
              : { "Content-Type": "application/json" },
          lookup: (hostname, options, done) => {
            lookup(hostname, { all: true }, (error, addresses) => {
              if (error) return done(error, "", 0);
              const safe = addresses.filter(({ address }) =>
                publicDestination(address),
              );
              const destination = safe[0];
              if (!destination)
                return done(new Error("Non-public address."), "", 0);
              if (options.all) return done(null, safe);
              done(null, destination.address, destination.family);
            });
          },
        },
        (res) => {
          res.on("error", reject);
          if (
            redirect &&
            [301, 302, 303, 307, 308].includes(res.statusCode ?? 0) &&
            res.headers.location
          ) {
            try {
              resolve(
                visit(releaseRedirect(target, res.headers.location), false),
              );
            } catch (error) {
              reject(error);
            }
            res.destroy();
            return;
          }
          if (
            res.statusCode !== 200 ||
            Number(res.headers["content-length"]) > options.limit
          ) {
            reject(new Error("Plugin request rejected."));
            res.destroy();
            return;
          }
          const chunks: Buffer[] = [];
          let size = 0;
          res.on("data", (chunk: Buffer) => {
            size += chunk.length;
            if (size > options.limit) {
              res.destroy(new Error("Plugin response too large."));
              return;
            }
            chunks.push(chunk);
          });
          res.on("end", () => resolve(Buffer.concat(chunks)));
        },
      );
      req.on("error", reject);
      req.end(options.body);
    });
  return visit(assertPublicUrl(url), options.purpose === "package");
};

export function parsePluginJson(bytes: Buffer): unknown {
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}
