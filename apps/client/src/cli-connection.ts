import { app, dialog, type BrowserWindow } from "electron";
import { readFile, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  cliExecutable,
  findCli,
} from "../../server/src/integrations/cli-command.js";
import {
  LocalAgentHost,
  type LocalAgentName,
} from "../../server/src/integrations/local-agent-host.js";
import { ClientAgent } from "./desktop-agent.js";
import { t } from "./i18n.js";
import { LOCAL_SERVER } from "./server-choice.js";

export class CliConnection {
  private agents = new Map<LocalAgentName, ClientAgent>();
  private busy = new Set<LocalAgentName>();
  private closed = false;
  constructor(
    private readonly window: BrowserWindow,
    private readonly serverId: string,
  ) {}
  private file(name: LocalAgentName) {
    return join(app.getPath("userData"), "cli-" + name + ".json");
  }
  private async saved(name: LocalAgentName) {
    try {
      const data = JSON.parse(await readFile(this.file(name), "utf8"));
      if (
        data.serverId === this.serverId &&
        typeof data.file === "string" &&
        typeof data.clientId === "string"
      )
        return {
          file: cliExecutable(name, data.file),
          clientId: data.clientId,
        };
    } catch {
      /* No previous local approval. */
    }
  }
  private async fetch(path: string, options: RequestInit = {}) {
    if (this.closed || this.window.isDestroyed()) throw Error("Client closed.");
    const response = await this.window.webContents.session.fetch(
      LOCAL_SERVER + "/api/v1/" + path,
      {
        credentials: "include",
        cache: "no-store",
        redirect: "error",
        ...options,
      },
    );
    if (!response.ok) throw Error("Local server refused the request.");
    return response.json();
  }
  async restore() {
    for (const name of ["codex", "claude"] as const) {
      await this.run(name, "restore");
    }
  }
  async run(
    name: LocalAgentName,
    action: "restore" | "inspect" | "connect" | "pick" | "disconnect",
  ) {
    if (this.busy.has(name)) return "busy";
    this.busy.add(name);
    try {
      if (action === "disconnect") {
        await rm(this.file(name), { force: true });
        await this.agents.get(name)?.close();
        this.agents.delete(name);
        return findCli(name) ? "detected" : "missing";
      }
      if (this.agents.has(name)) return "connected";
      const saved = await this.saved(name);
      if (action === "restore" && !saved?.file) return "missing";
      const found = saved?.file ?? findCli(name);
      let file = found && cliExecutable(name, found);
      if (action === "inspect")
        return saved ? "saved" : file ? "detected" : "missing";
      const actor = await this.fetch("installation/status", {
        signal: AbortSignal.timeout(5000),
      });
      if (
        actor.role !== "owner" ||
        !actor.clientId ||
        actor.serverId !== this.serverId
      )
        return "owner";
      if (action === "restore" && saved?.clientId !== actor.clientId)
        return "detected";
      if (action === "pick") {
        const choice = await dialog.showOpenDialog(this.window, {
          title: t("Select the {0} executable", name),
          properties: ["openFile"],
          ...(process.platform === "win32"
            ? { filters: [{ name, extensions: ["exe", "cmd"] }] }
            : {}),
        });
        if (choice.canceled || !choice.filePaths[0]) return "cancelled";
        file = cliExecutable(name, choice.filePaths[0]);
        if (!file) return "invalid";
      }
      if (!file) return "missing";
      if (action !== "restore") {
        const answer = await dialog.showMessageBox(this.window, {
          type: "question",
          title: "StreamerAI Client",
          message: t("Connect {0} to this home server?", name),
          detail:
            file +
            "\n\n" +
            t(
              "All profiles can use your signed-in CLI account and its quota while Client is open. Client will reconnect on this computer until you disconnect it.",
            ),
          buttons: [t("Cancel"), t("Connect")],
          cancelId: 0,
          defaultId: 0,
        });
        if (answer.response !== 1 || this.closed) return "cancelled";
      }
      if (this.closed) return "cancelled";
      const executable = file;
      const agent = new ClientAgent(
        name,
        new LocalAgentHost(undefined, () => executable),
        (method, body, signal) =>
          this.fetch("admin/desktop-agent/" + method, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Streamer-Desktop": "cli",
            },
            body: JSON.stringify(body),
            signal,
          }),
      );
      this.agents.set(name, agent);
      const remove = () => {
        if (this.agents.get(name) === agent) this.agents.delete(name);
      };
      try {
        if (!(await agent.start(remove))) {
          remove();
          await agent.close();
          return "login";
        }
        if (action !== "restore" && !this.closed)
          await writeFile(
            this.file(name),
            JSON.stringify({
              serverId: this.serverId,
              clientId: actor.clientId,
              file,
            }),
            { mode: 0o600 },
          );
      } catch (error) {
        remove();
        await agent.close();
        throw error;
      }
      return "connected";
    } catch {
      return "failed";
    } finally {
      this.busy.delete(name);
    }
  }
  static async forget() {
    for (const name of ["codex", "claude"])
      await rm(join(app.getPath("userData"), "cli-" + name + ".json"), {
        force: true,
      });
  }
  close() {
    for (const agent of this.agents.values()) void agent.close();
    this.closed = true;
    this.agents.clear();
  }
}
