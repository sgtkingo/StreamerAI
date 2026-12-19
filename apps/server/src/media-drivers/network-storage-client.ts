import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { devNull } from "node:os";
import { fileURLToPath } from "node:url";
import { extname, posix } from "node:path";
import { LOCAL_MEDIA_EXTENSIONS } from "../services/local-media-library.js";
import type { NetworkFile, NetworkId } from "./network-provider.js";

export interface Location {
  host: string;
  port: number;
  username: string;
  password: string;
  path: string;
  share?: string;
  domain?: string;
  hostKey?: string;
  allowInsecure?: true;
}
export interface IndexedFile extends NetworkFile {
  relative: string;
}
export interface StorageClient {
  list(
    id: NetworkId,
    location: Location,
    signal: AbortSignal,
  ): Promise<IndexedFile[]>;
  read(
    id: NetworkId,
    location: Location,
    file: IndexedFile,
    offset: number,
    count: number,
    signal: AbortSignal,
  ): AsyncIterable<Buffer>;
}

export class StorageUnavailable extends Error {}
export class InvalidStorage extends Error {}
const rejected = new BlockList();
for (const [prefix, bits] of [
  ["0.0.0.0", 8],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["224.0.0.0", 3],
] as const)
  rejected.addSubnet(prefix, bits);
const v6 = new BlockList();
v6.addSubnet("2000::", 3, "ipv6");
v6.addSubnet("fc00::", 7, "ipv6");
const validAddress = (address: string) =>
  isIP(address) === 4
    ? !rejected.check(address)
    : isIP(address) === 6 &&
      !address.includes("%") &&
      v6.check(address, "ipv6");

function clean(input: unknown, max: number): input is string {
  return (
    typeof input === "string" &&
    input.length > 0 &&
    input.length <= max &&
    !/[\p{Cc}]/u.test(input)
  );
}
function segment(input: unknown): input is string {
  return (
    clean(input, 255) &&
    !/[\\/:]/.test(input) &&
    input.trim() !== "" &&
    !/^\.+$/.test(input.trim())
  );
}
export function parseLocation(id: NetworkId, value: unknown): Location {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new InvalidStorage();
  const {
    host,
    port,
    username,
    password,
    path,
    share,
    domain,
    hostKey,
    allowInsecure,
  } = value as Location;
  if (
    !clean(host, 253) ||
    (isIP(host)
      ? !validAddress(host)
      : host.toLowerCase() === "localhost" ||
        /^[0-9.]+$/.test(host) ||
        !host
          .split(".")
          .every((part) =>
            /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part),
          )) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    !clean(username, 254) ||
    !username.trim() ||
    !clean(password, 1024) ||
    !clean(path, 1024) ||
    !path.startsWith("/") ||
    (path !== "/" &&
      !path.replace(/\/$/, "").slice(1).split("/").every(segment))
  )
    throw new InvalidStorage();
  const result: Location = {
    host,
    port,
    username,
    password,
    path: path.replace(/\/$/, "") || "/",
  };
  if (id === "ftp") {
    if (allowInsecure !== true) throw new InvalidStorage();
    result.allowInsecure = true;
  }
  if (id === "nas") {
    if (
      !segment(share) ||
      (domain && (!clean(domain, 255) || !/^[a-z0-9._-]+$/i.test(domain)))
    )
      throw new InvalidStorage();
    result.share = share;
    if (domain) result.domain = domain;
  }
  if (id === "sftp") {
    if (
      !clean(hostKey, 4096) ||
      !/^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(?:256|384|521)) [A-Za-z0-9+/]{40,}={0,2}$/.test(
        hostKey,
      )
    )
      throw new InvalidStorage();
    result.hostKey = hostKey;
  }
  return result;
}

const extensions = new Set<string>(LOCAL_MEDIA_EXTENSIONS);
export function parseFiles(location: Location, raw: unknown): IndexedFile[] {
  if (!Array.isArray(raw) || raw.length > 50000)
    throw new Error("Index limit exceeded.");
  const files = new Map<string, IndexedFile>();
  for (const entry of raw) {
    const relative = entry?.Path;
    if (
      entry?.IsDir !== false ||
      !clean(relative, 2048) ||
      !relative.split("/").every(segment) ||
      !Number.isSafeInteger(entry.Size) ||
      entry.Size <= 0 ||
      !extensions.has(extname(relative).slice(1).toLowerCase())
    )
      continue;
    const name = posix.basename(relative);
    const id = createHash("sha256")
      .update(
        JSON.stringify([
          location.host,
          location.username,
          location.domain,
          location.port,
          location.share,
          location.path,
          relative,
          entry.Size,
          entry.ModTime,
        ]),
      )
      .digest("hex");
    files.set(id, { id, name, relative, sizeBytes: entry.Size });
  }
  return [...files.values()];
}

// A separate process per operation keeps sessions isolated. Only the exact
// remote and a minimal OS environment are inherited. No shell, config file,
// rclone RC, raw password in argv, or child stderr in the application log.
const executable =
  process.env.STREAMERAI_RCLONE_PATH ||
  (process.env.STREAMERAI_SEPARATE_MEDIA === "1"
    ? fileURLToPath(new URL("./rclone", import.meta.url))
    : "rclone");
const systemEnv = {
  SSL_CERT_FILE: process.env.SSL_CERT_FILE,
  PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot,
  TEMP: process.env.TEMP,
  TMP: process.env.TMP,
};
async function* run(
  args: string[],
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
  limit: number,
  input?: string,
) {
  signal.throwIfAborted();
  const child = spawn(
    executable,
    [
      "--config",
      devNull,
      "--ask-password=false",
      "--retries=1",
      "--low-level-retries=1",
      "--contimeout=8s",
      "--timeout=20s",
      ...args,
    ],
    {
      env: { ...systemEnv, ...env },
      windowsHide: true,
      stdio: ["pipe", "pipe", "ignore"],
    },
  );
  const completed = new Promise<number | null | string>((resolve) => {
    child.once("error", (error: NodeJS.ErrnoException) =>
      resolve(error.code ?? "error"),
    );
    child.once("close", (code) => resolve(code));
  });
  const close = () => {
    if (child.exitCode === null) child.kill();
  };
  signal.addEventListener("abort", close, { once: true });
  child.stdin.on("error", () => {
    /* reported by exit status */
  });
  child.stdin.end(input);
  try {
    let size = 0;
    for await (const chunk of child.stdout) {
      signal.throwIfAborted();
      size += chunk.length;
      if (size > limit) throw new Error("Output limit exceeded.");
      yield chunk as Buffer;
    }
    const status = await completed;
    signal.throwIfAborted();
    if (status === "ENOENT" || status === "EACCES")
      throw new StorageUnavailable();
    if (status !== 0) throw new Error("Storage operation failed.");
  } finally {
    signal.removeEventListener("abort", close);
    close();
  }
}
async function collect(bytes: AsyncIterable<Buffer>) {
  const chunks: Buffer[] = [];
  for await (const chunk of bytes) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

async function remote(
  id: NetworkId,
  location: Location,
  signal: AbortSignal,
  relative = "",
) {
  const { host, port, username, password, share, domain, hostKey, path } =
    location;
  const records = await lookup(host, { all: true });
  signal.throwIfAborted();
  if (!records.length || !records.every((item) => validAddress(item.address)))
    throw new InvalidStorage();
  const pass = (
    await collect(run(["obscure", "-"], {}, signal, 4096, password))
  ).trim();
  if (!pass) throw new Error("Missing credentials.");
  const backend = id === "nas" ? "smb" : id === "ftps" ? "ftp" : id;
  // Keep the hostname for explicit TLS certificate and SNI checks.
  const address =
    id === "ftps"
      ? host
      : (records.find((item) => item.family === 4)?.address ??
        records[0]!.address);
  const root = (share ? share : "") + posix.join(path, relative);
  const env: NodeJS.ProcessEnv = {
    RCLONE_CONFIG_SOURCE_TYPE: backend,
    RCLONE_CONFIG_SOURCE_HOST: address,
    RCLONE_CONFIG_SOURCE_PORT: String(port),
    RCLONE_CONFIG_SOURCE_USER: username,
    RCLONE_CONFIG_SOURCE_PASS: pass,
    RCLONE_CONFIG_TARGET_TYPE: "alias",
    RCLONE_CONFIG_TARGET_REMOTE: "source:" + root,
  };
  const flags: string[] = [];
  if (domain) env.RCLONE_CONFIG_SOURCE_DOMAIN = domain;
  if (id === "sftp")
    flags.push(
      "--sftp-host-keys=" + hostKey,
      "--sftp-shell-type=none",
      "--sftp-disable-hashcheck",
      "--sftp-skip-links",
    );
  if (backend === "ftp") flags.push("--ftp-trust-pasv-ip=false");
  if (id === "ftps") flags.push("--ftp-explicit-tls");
  return { env, flags };
}

export const networkClient: StorageClient = {
  async list(id, location, signal) {
    const { env, flags } = await remote(id, location, signal);
    const data = await collect(
      run(
        [
          "lsjson",
          "target:",
          "--files-only",
          "--no-mimetype",
          "--recursive",
          "--max-depth=24",
          "--checkers=2",
          ...flags,
        ],
        env,
        signal,
        16 * 1024 * 1024,
      ),
    );
    return parseFiles(location, JSON.parse(data));
  },
  async *read(id, location, file, offset, count, signal) {
    // An alias pointing at a single file behaves like an empty directory.
    // Keep the private directory in the environment and select only the
    // validated basename from our own index.
    const { env, flags } = await remote(
      id,
      location,
      signal,
      posix.dirname(file.relative),
    );
    yield* run(
      [
        "cat",
        "target:" + file.name,
        "--offset=" + offset,
        "--count=" + count,
        ...flags,
      ],
      env,
      signal,
      count,
    );
  },
};
