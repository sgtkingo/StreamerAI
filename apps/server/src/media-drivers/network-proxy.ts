import { randomBytes } from "node:crypto";
import { once } from "node:events";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { IndexedFile } from "./network-storage-client.js";

export function byteRange(header: string | undefined, size: number) {
  if (header === undefined) return { start: 0, end: size - 1 };
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2])) return;
  const first = Number(match[1]),
    last = Number(match[2]);
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last)) return;
  const start = match[1] ? first : Math.max(0, size - last);
  const end = match[1] && match[2] ? Math.min(size - 1, last) : size - 1;
  if (start >= size || start > end) return;
  return { start, end };
}

type Read = (
  offset: number,
  count: number,
  signal: AbortSignal,
) => AsyncIterable<Buffer>;
interface Resource {
  path: string;
  file: IndexedFile;
  read: Read;
  lifetime: AbortController;
  expires: number;
}

// Only the server-side media engine receives this opaque loopback URL.
// Its lifetime follows the single active playback grant.
export class NetworkPlaybackProxy {
  private readonly server = createServer(
    { maxHeaderSize: 4096 },
    (req, res) => {
      this.serve(req, res).catch(() => {
        if (res.headersSent) res.destroy();
        else res.writeHead(502).end();
      });
    },
  );
  private listening?: Promise<number>;
  private active?: Resource;
  private running = 0;

  async open(file: IndexedFile, read: Read, signal?: AbortSignal) {
    this.listening ??= new Promise<number>((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(0, "127.0.0.1", () => {
        this.server.unref();
        const address = this.server.address();
        if (address && typeof address === "object") resolve(address.port);
        else reject(new Error("Missing local port."));
      });
    });
    const port = await this.listening;
    signal?.throwIfAborted();
    // Identical filenames and metadata can exist in two accounts. Reuse
    // a token only for the exact object from the same authorized index.
    if (this.active?.file !== file || this.active.expires <= Date.now()) {
      this.revoke();
      this.active = {
        file,
        read,
        path: "/" + randomBytes(32).toString("base64url"),
        lifetime: new AbortController(),
        expires: Date.now() + 300000,
      };
    }
    this.active.expires = Date.now() + 300000;
    return "http://127.0.0.1:" + port + this.active.path;
  }

  revoke() {
    this.active?.lifetime.abort();
    this.active = undefined;
  }
  close() {
    this.revoke();
    this.server.close();
    this.server.closeAllConnections();
  }
  private async serve(req: IncomingMessage, res: ServerResponse) {
    const active = this.active;
    if (
      !active ||
      active.expires <= Date.now() ||
      req.url !== active.path ||
      !["GET", "HEAD"].includes(req.method ?? "") ||
      req.headers.host !== "127.0.0.1:" + req.socket.localPort
    ) {
      res.writeHead(404).end();
      return;
    }
    const size = active.file.sizeBytes;
    const range = byteRange(req.headers.range, size);
    if (!range) {
      res.writeHead(416, { "Content-Range": "bytes */" + size }).end();
      return;
    }
    if (this.running >= 6) {
      res.writeHead(503).end();
      return;
    }
    const { start, end } = range;
    const count = end - start + 1;
    const headers = {
      "Content-Type": "application/octet-stream",
      "Accept-Ranges": "bytes",
      "Content-Length": count,
      "Cache-Control": "no-store",
      ...(req.headers.range
        ? { "Content-Range": "bytes " + start + "-" + end + "/" + size }
        : {}),
    };
    const status = req.headers.range ? 206 : 200;
    if (req.method === "HEAD") {
      res.writeHead(status, headers).end();
      return;
    }
    this.running++;
    const disconnected = new AbortController();
    const signal = AbortSignal.any([
      disconnected.signal,
      active.lifetime.signal,
    ]);
    res.once("close", () => disconnected.abort());
    try {
      let length = 0;
      for await (const chunk of active.read(start, count, signal)) {
        signal.throwIfAborted();
        length += chunk.length;
        if (length > count) throw new Error("Overlong media response.");
        if (!res.headersSent) res.writeHead(status, headers);
        if (!res.write(chunk)) await once(res, "drain", { signal });
      }
      if (length !== count) throw new Error("Incomplete media response.");
      res.end();
    } finally {
      this.running--;
    }
  }
}
