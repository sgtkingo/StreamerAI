import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { StreamerApi } from "../api/client";
import type {
  BundledService,
  InstalledPlugin,
  PluginCatalog,
  PluginOffer,
} from "../api/plugins";
import { ServiceManager } from "./ServiceManager";

const offer: PluginOffer = {
  repo: "official",
  publisher: "community",
  artifact: {
    sha256: "a".repeat(64),
    bytes: 250,
    url: "https://github.com/example/releases/download/1.0.0/example.json",
  },
  manifest: {
    schemaVersion: 1,
    sdkVersion: 1,
    id: "example",
    name: "Example subtitles",
    category: "subtitle",
    author: "Example team",
    version: "1.0.0",
    description: "Subtitles in your language.",
    permissions: { origins: ["https://captions.example.org"] },
  },
};
const local: InstalledPlugin = {
  ...offer,
  enabled: true,
  revoked: false,
  rollbackVersion: null,
  rollbackOrigins: [],
};
const catalog: PluginCatalog = {
  repositories: [
    {
      id: "official",
      url: "https://marketplace.example.org/v1/catalog.json",
      publicKey: "key",
      status: "ready",
      revision: 1,
    },
  ],
  installed: [],
  available: [offer],
};
const link = "/admin?tab=services&plugin=example&repo=official&version=1.0.0";
afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState({}, "", "/");
});

function openServices(
  state: PluginCatalog = catalog,
  overrides: Partial<StreamerApi> = {},
) {
  const user = userEvent.setup();
  const manage = vi.fn().mockResolvedValue(state);
  const onCloud = vi.fn();
  const api = {
    getPlugins: vi.fn().mockResolvedValue(state),
    managePlugin: manage,
    getIntegrations: vi.fn().mockResolvedValue({ items: [] }),
    ...overrides,
  } as unknown as StreamerApi;
  render(
    <ServiceManager api={api} profileId="alex" onCloud={onCloud}>
      <h2>AI agent</h2>
    </ServiceManager>,
  );
  return { user, manage, onCloud };
}

it("binds only the opened public window and acknowledges one reviewed selection without sending server details", async () => {
  const origin = "https://marketplace.streamer-ai.workers.dev";
  const path = "/admin?tab=services&plugin=example&version=1.0.0&repo=official";
  const postMessage = vi.fn();
  const popup = { postMessage, closed: false } as unknown as Window;
  const open = vi.spyOn(window, "open").mockReturnValue(popup);
  const ready = { type: "streamerai.marketplace.ready" };
  const select = { type: "streamerai.marketplace.select", path };
  const send = (data: unknown, from = origin, source = popup) =>
    fireEvent(
      window,
      new MessageEvent("message", { origin: from, source, data }),
    );
  const { user, manage } = openServices();
  await user.click(screen.getByRole("tab", { name: "Marketplace" }));
  send(ready);
  await user.click(
    screen.getByRole("button", { name: "Open public marketplace" }),
  );
  expect(open).toHaveBeenCalledWith(origin + "/#streamer", "_blank");
  send(ready, origin + ".example.org");
  send(ready, origin, window);
  send(select);
  expect(postMessage).not.toHaveBeenCalled();
  send(ready);
  expect(postMessage.mock.calls).toEqual([
    [{ type: "streamerai.marketplace.bound" }, origin],
  ]);
  send(select, "https://example.org");
  send(select, origin, window);
  send({ ...select, path: origin + path });
  send({ ...select, path: path + "&action=install" });
  send({ ...select, url: "https://example.org" });
  expect(postMessage).toHaveBeenCalledTimes(1);
  expect(window.location.search).toBe("");
  send(select);
  send(select);
  expect(postMessage).toHaveBeenCalledTimes(2);
  expect(postMessage).toHaveBeenLastCalledWith(
    { type: "streamerai.marketplace.accepted" },
    origin,
  );
  expect(window.location.pathname + window.location.search).toBe(path);
  expect(
    screen.getByRole("button", { name: "Show all services" }),
  ).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Install" }));
  expect(screen.getByRole("button", { name: "Confirm install" })).toBeVisible();
  expect(manage).not.toHaveBeenCalled();
});

it("supports pasted selections when pop-ups are blocked and rejects absolute links", async () => {
  vi.spyOn(window, "open").mockReturnValue(null);
  const { user, manage, onCloud } = openServices({
    ...catalog,
    bundled: [localFolders],
  });
  await user.click(screen.getByRole("tab", { name: "Marketplace" }));
  await user.click(
    screen.getByRole("button", { name: "Open public marketplace" }),
  );
  expect(screen.getByText(/window was blocked/)).toBeVisible();
  const input = screen.getByRole("textbox", { name: "Installation link" });
  expect(input).toHaveFocus();
  await user.paste("https://example.org/admin?tab=cloud");
  const review = screen.getByRole("button", { name: "Review link" });
  await user.click(review);
  expect(screen.getByRole("alert")).toBeVisible();
  expect(onCloud).not.toHaveBeenCalled();
  await user.clear(input);
  await user.paste("/admin?tab=services&bundle=local-files");
  await user.click(review);
  expect(screen.getAllByRole("article")).toHaveLength(1);
  expect(
    screen.getByRole("article", { name: localFolders.name }),
  ).toBeVisible();
  await user.click(
    screen.getByRole("button", { name: "Open installation link" }),
  );
  await user.paste("/admin?tab=cloud");
  await user.click(screen.getByRole("button", { name: "Review link" }));
  expect(onCloud).toHaveBeenCalledOnce();
  expect(manage).not.toHaveBeenCalled();
});

it("binds a link to the current catalog and requires explicit permission confirmation", async () => {
  window.history.replaceState(
    {},
    "",
    link + "&action=install&url=https://example.com",
  );
  const { user, manage } = openServices();
  manage.mockResolvedValueOnce({ ...catalog, installed: [local] });
  expect(
    await screen.findByRole("tab", { name: "Marketplace", selected: true }),
  ).toBeVisible();
  expect(
    await within(
      await screen.findByRole("article", { name: "Example subtitles" }),
    ).findByText("Community"),
  ).toBeVisible();
  expect(screen.queryByRole("heading", { name: "AI agent" })).toBeNull();
  expect(manage).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Install" }));
  expect(await screen.findByText("https://captions.example.org")).toBeVisible();
  expect(manage).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Confirm install" }));
  expect(manage).toHaveBeenCalledTimes(1);
  expect(manage).toHaveBeenCalledWith({
    action: "install",
    repo: "official",
    id: "example",
    version: "1.0.0",
    sha256: "a".repeat(64),
  });
  expect(window.location.search).not.toContain("plugin=");
  expect(
    screen.getByRole("tab", { name: "Installed", selected: true }),
  ).toBeVisible();
  expect(
    screen.getByRole("region", { name: "Installed add-ons" }),
  ).toHaveTextContent("Example subtitles");
});

it.each([link.replace("1.0.0", "9.9.9"), link + "&repo=untrusted"])(
  "does not substitute another release or contact a repository for %s",
  async (invalid) => {
    window.history.replaceState({}, "", invalid);
    const { user, manage } = openServices();
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Install" })).toBeNull();
    expect(manage).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Show all services" }));
    expect(screen.getByRole("button", { name: "Install" })).toBeVisible();
  },
);

it("keeps Installed settings mounted while browsing and separates updates from the server updater", async () => {
  const existing = {
    ...local,
    manifest: { ...local.manifest, version: "0.1.0" },
  };
  const { user, manage } = openServices({ ...catalog, installed: [existing] });
  expect(await screen.findByText("AI agent")).toBeVisible();
  const page = screen.getByRole("heading", { name: "Connected services" });
  await user.click(await screen.findByRole("tab", { name: /Updates.*1/ }));
  await user.click(screen.getByRole("button", { name: "Update" }));
  expect(manage).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await user.click(screen.getByRole("tab", { name: "Installed" }));
  expect(screen.getByRole("heading", { name: "Connected services" })).toBe(
    page,
  );
  expect(manage).not.toHaveBeenCalled();
});

it("keeps rollback, enable and removal subject to confirmation", async () => {
  const disabled = {
    ...local,
    enabled: false,
    rollbackVersion: "0.9.0",
    rollbackOrigins: ["https://old.example.org"],
  };
  const { user, manage } = openServices({ ...catalog, installed: [disabled] });
  const identity = { id: "example", version: "1.0.0", sha256: "a".repeat(64) };
  const card = within(
    await screen.findByRole("article", { name: "Example subtitles" }),
  );
  await user.click(card.getByRole("button", { name: "Roll back" }));
  expect(card.getByText("https://old.example.org")).toBeVisible();
  expect(manage).not.toHaveBeenCalled();
  await user.click(card.getByRole("button", { name: "Confirm roll back" }));
  expect(manage).toHaveBeenCalledWith({
    action: "rollback",
    rollbackVersion: "0.9.0",
    ...identity,
  });
  manage.mockResolvedValueOnce({ ...catalog, installed: [local] });
  await user.click(card.getByRole("button", { name: "Enable" }));
  await user.click(card.getByRole("button", { name: "Confirm enable" }));
  expect(manage).toHaveBeenLastCalledWith({ action: "enable", ...identity });
  await user.click(card.getByRole("button", { name: "Disable" }));
  expect(manage).toHaveBeenLastCalledWith({ action: "disable", ...identity });
  await user.click(card.getByRole("button", { name: "Uninstall" }));
  await user.click(card.getByRole("button", { name: "Confirm uninstall" }));
  expect(manage).toHaveBeenLastCalledWith({
    action: "uninstall",
    ...identity,
  });
});

it("handles an unavailable official catalog and resets trust after any repository change", async () => {
  const { user, manage } = openServices({
    ...catalog,
    available: [],
    repositories: [
      { ...catalog.repositories[0], publicKey: "", status: "unconfigured" },
    ],
  });
  await user.click(screen.getByRole("tab", { name: "Marketplace" }));
  expect(await screen.findByText(/official catalog requires/)).toBeVisible();
  await user.click(screen.getByText(/Manage repositories/));
  await user.type(screen.getByLabelText("Repository ID"), "example");
  await user.type(
    screen.getByLabelText("HTTPS catalog address"),
    "https://other.example.org/v1/catalog.json",
  );
  const key = screen.getByLabelText("Public signing key");
  await user.type(key, "key");
  const add = screen.getByRole("button", { name: "Add repository" });
  expect(add).toBeDisabled();
  const trust = screen.getByRole("checkbox", { name: /I verified this key/ });
  await user.click(trust);
  expect(add).toBeEnabled();
  await user.type(key, "-changed");
  expect(add).toBeDisabled();
  expect(manage).not.toHaveBeenCalled();
  await user.click(trust);
  await user.click(add);
  expect(manage).toHaveBeenCalledWith({
    action: "add-repository",
    repo: "example",
    url: "https://other.example.org/v1/catalog.json",
    publicKey: "key-changed",
  });
});

it("refreshes only on request and blocks removing repositories in use", async () => {
  const third = { ...catalog.repositories[0], id: "third" };
  const { user, manage } = openServices({
    ...catalog,
    repositories: [third],
    installed: [{ ...local, repo: "third" }],
  });
  await user.click(screen.getByRole("tab", { name: "Marketplace" }));
  await user.click(await screen.findByText(/Manage repositories/));
  expect(screen.queryByRole("button", { name: "Remove third" })).toBeNull();
  expect(
    screen.getByText(/Uninstall services from this repository/),
  ).toBeVisible();
  expect(manage).not.toHaveBeenCalled();
  manage.mockResolvedValueOnce({ ...catalog, repositories: [third] });
  await user.click(screen.getByRole("button", { name: "Refresh third" }));
  expect(manage).toHaveBeenCalledWith({ action: "refresh", repo: "third" });
  await user.click(screen.getByRole("button", { name: "Remove third" }));
  expect(manage).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole("button", { name: "Confirm removal" }));
  expect(manage).toHaveBeenLastCalledWith({
    action: "remove-repository",
    repo: "third",
  });
});

it("filters one catalog by publisher and never honors custom claims to official status", async () => {
  const custom: PluginOffer = {
    ...offer,
    repo: "third-party",
    publisher: "official",
    manifest: { ...offer.manifest, id: "other", name: "Other subtitles" },
  };
  const { user } = openServices({ ...catalog, available: [offer, custom] });
  const tab = screen.getByRole("tab", { name: "Installed" });
  fireEvent.keyDown(tab, { key: "ArrowRight" });
  expect(screen.getByRole("tab", { name: "Marketplace" })).toHaveFocus();
  expect(
    await screen.findByRole("article", { name: "Example subtitles" }),
  ).toHaveTextContent("Community");
  expect(
    screen.getByRole("article", { name: "Other subtitles" }),
  ).toHaveTextContent("Custom");
  await user.type(screen.getByRole("searchbox"), "custom");
  expect(
    screen.queryByRole("article", { name: "Example subtitles" }),
  ).toBeNull();
  expect(
    screen.getByRole("article", { name: "Other subtitles" }),
  ).toHaveTextContent("Custom");
});

const webshare: BundledService = {
  id: "webshare",
  name: "Webshare",
  version: "1.0.0",
  author: "Community team",
  description: "Video files",
  category: "media",
  publisher: "community",
  preinstalled: false,
  installed: true,
  connected: false,
};
const localFolders: BundledService = {
  ...webshare,
  id: "local-files",
  name: "Local folders and data",
  publisher: "official",
  preinstalled: true,
};

it("filters bundled and signed services together and protects connected or fixed services", async () => {
  const { user, manage } = openServices({
    ...catalog,
    bundled: [{ ...webshare, connected: true }, localFolders],
  });
  await user.click(screen.getByRole("tab", { name: "Marketplace" }));
  const localCard = within(
    await screen.findByRole("article", { name: localFolders.name }),
  );
  expect(localCard.getByText("Preinstalled")).toBeVisible();
  expect(localCard.queryByRole("button", { name: "Uninstall" })).toBeNull();
  const communityCard = within(
    screen.getByRole("article", { name: webshare.name }),
  );
  expect(
    communityCard.getByRole("button", { name: "Uninstall" }),
  ).toBeDisabled();
  expect(communityCard.getByText(/Disconnect in Installed/)).toBeVisible();
  const filter = screen.getByRole("combobox", { name: "Publisher" });
  await user.selectOptions(filter, "Official");
  expect(screen.getAllByRole("article")).toHaveLength(1);
  expect(
    screen.getByRole("article", { name: localFolders.name }),
  ).toBeVisible();
  await user.selectOptions(filter, "Community");
  expect(screen.getAllByRole("article")).toHaveLength(2);
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Category" }),
    "media",
  );
  expect(screen.getAllByRole("article")).toHaveLength(1);
  expect(screen.getByRole("article", { name: webshare.name })).toBeVisible();
  expect(manage).not.toHaveBeenCalled();
});

it("removes a disconnected built-in from the picker and restores its setup without automatic connection", async () => {
  const bundled = { ...catalog, bundled: [webshare] };
  const removed = { ...catalog, bundled: [{ ...webshare, installed: false }] };
  const integrated = {
    id: "webshare",
    name: "Webshare",
    category: "media",
    description: "Files",
    configured: false,
    planned: false,
    selected: false,
    setup: { documentationUrl: null },
  };
  const getIntegrations = vi.fn().mockResolvedValue({ items: [integrated] });
  const connectWebshare = vi.fn();
  const { user, manage } = openServices(bundled, {
    getIntegrations,
    connectWebshare,
  });
  await user.click(screen.getByRole("tab", { name: "Marketplace" }));
  const card = within(await screen.findByRole("article", { name: "Webshare" }));
  await user.click(card.getByRole("button", { name: "Uninstall" }));
  expect(manage).not.toHaveBeenCalled();
  getIntegrations.mockResolvedValue({ items: [] });
  manage.mockResolvedValueOnce(removed);
  await user.click(card.getByRole("button", { name: "Confirm uninstall" }));
  expect(manage).toHaveBeenLastCalledWith({
    action: "uninstall-bundled",
    id: "webshare",
    version: "1.0.0",
  });
  await user.click(screen.getByRole("tab", { name: "Installed" }));
  const streams = within(
    screen.getByRole("region", { name: "Stream sources" }),
  );
  await user.click(
    streams.getByRole("button", { name: /Choose a stream source/ }),
  );
  expect(streams.queryByText("Webshare")).toBeNull();
  await user.click(screen.getByRole("tab", { name: "Marketplace" }));
  const restored = within(
    await screen.findByRole("article", { name: "Webshare" }),
  );
  await user.click(restored.getByRole("button", { name: "Install" }));
  getIntegrations.mockResolvedValue({ items: [integrated] });
  await user.click(restored.getByRole("button", { name: "Confirm install" }));
  expect(manage).toHaveBeenLastCalledWith({
    action: "install-bundled",
    id: "webshare",
    version: "1.0.0",
  });
  expect(await streams.findByLabelText(/Username/)).toBeVisible();
  expect(connectWebshare).not.toHaveBeenCalled();
});

it("accepts an exact version of a shipped service in the official catalog link", async () => {
  window.history.replaceState({}, "", link.replace("example", "webshare"));
  const { manage } = openServices({
    ...catalog,
    bundled: [{ ...webshare, installed: false }],
  });
  expect(
    await screen.findByRole("article", { name: "Webshare" }),
  ).toBeVisible();
  expect(screen.getAllByRole("article")).toHaveLength(1);
  expect(manage).not.toHaveBeenCalled();
});

it("uses the server's own bundle version and waits for confirmation on a restore link", async () => {
  window.history.replaceState({}, "", "/admin?tab=services&bundle=webshare");
  const service = { ...webshare, version: "2.4.3" };
  const { user, manage } = openServices({
    ...catalog,
    bundled: [{ ...service, installed: false }, localFolders],
  });
  manage.mockResolvedValueOnce({
    ...catalog,
    bundled: [service, localFolders],
  });
  const card = within(await screen.findByRole("article", { name: "Webshare" }));
  expect(screen.getAllByRole("article")).toHaveLength(1);
  await user.click(card.getByRole("button", { name: "Install" }));
  expect(manage).not.toHaveBeenCalled();
  await user.click(card.getByRole("button", { name: "Confirm install" }));
  expect(manage).toHaveBeenCalledWith({
    action: "install-bundled",
    id: "webshare",
    version: "2.4.3",
  });
  expect(window.location.search).toBe("?tab=services");
});

it("never substitutes a downloadable offer for a missing bundled service", async () => {
  window.history.replaceState({}, "", "/admin?tab=services&bundle=example");
  const { manage } = openServices(catalog);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This service is not included with your server.",
  );
  expect(screen.queryByRole("button", { name: "Install" })).toBeNull();
  expect(manage).not.toHaveBeenCalled();
});

it("unlocks the local uninstall action after the owner disconnects the service", async () => {
  const { user, manage } = openServices(
    { ...catalog, bundled: [{ ...webshare, connected: true }] },
    {
      getIntegrations: vi.fn().mockResolvedValue({
        items: [
          {
            id: "webshare",
            name: "Webshare",
            category: "media",
            description: "Video files",
            setup: { documentationUrl: null },
            planned: false,
            selected: false,
            configured: true,
          },
        ],
      }),
      disconnectIntegration: vi.fn().mockResolvedValue(undefined),
    },
  );
  await user.click(await screen.findByRole("button", { name: "Disconnect" }));
  await user.click(screen.getByRole("button", { name: "Disconnect now" }));
  await user.click(screen.getByRole("tab", { name: "Marketplace" }));
  const card = within(await screen.findByRole("article", { name: "Webshare" }));
  expect(card.getByRole("button", { name: "Uninstall" })).toBeEnabled();
  expect(manage).not.toHaveBeenCalled();
});
