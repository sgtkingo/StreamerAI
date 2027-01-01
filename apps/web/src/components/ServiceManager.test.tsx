import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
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
const plan = {
  id: "opensubtitles",
  name: "OpenSubtitles",
  category: "subtitle",
  description: "Find external subtitles.",
  reserved: false,
  released: false,
} as const;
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

it("groups add-ons by capability and opens only the selected Marketplace category", async () => {
  const { plugin, account } = mediaAccount("hellspy");
  const { user } = openServices(
    {
      ...catalog,
      installed: [local, plugin],
      available: [offer, plugin],
      bundled: [localFolders],
      planned: [{ ...plan, id: "imdb", name: "IMDb", category: "metadata" }],
    },
    {
      getIntegrations: vi.fn().mockResolvedValue({ items: [account] }),
    },
  );
  const streams = within(
    await screen.findByRole("region", { name: "Stream sources" }),
  );
  const subtitles = within(
    await screen.findByRole("region", { name: "Subtitle sources" }),
  );
  expect(
    await streams.findByRole("article", { name: "Hellspy" }),
  ).toBeVisible();
  expect(
    await streams.findByRole("button", { name: "Connection settings" }),
  ).toBeVisible();
  expect(streams.getAllByRole("article", { name: "Hellspy" })).toHaveLength(1);
  expect(subtitles.queryByText("Hellspy")).toBeNull();
  expect(
    subtitles.getByRole("article", { name: "Example subtitles" }),
  ).toBeVisible();
  expect(
    screen.queryByRole("region", { name: "Installed add-ons" }),
  ).toBeNull();
  for (const [category, region, expected, hidden] of [
    ["media", "Stream sources", "Hellspy", "Example subtitles"],
    ["subtitle", "Subtitle sources", "Example subtitles", "IMDb"],
    ["metadata", "Movie databases", "IMDb", "Hellspy"],
  ]) {
    const group = within(screen.getByRole("region", { name: region }));
    await user.click(group.getByRole("button", { name: "Add More" }));
    expect(screen.getByRole("combobox", { name: "Category" })).toHaveValue(
      category,
    );
    expect(screen.getByRole("article", { name: expected })).toBeVisible();
    expect(screen.queryByRole("article", { name: hidden })).toBeNull();
    await user.click(screen.getByRole("tab", { name: "Installed" }));
  }
  await user.click(screen.getByRole("tab", { name: "Marketplace" }));
  expect(screen.getByRole("combobox", { name: "Category" })).toHaveValue("");
});

it.each(["webshare-subtitles", "opensubtitles"] as const)(
  "installs and connects %s from the subtitle group",
  async (id) => {
    const open = id === "opensubtitles";
    const name = open ? "OpenSubtitles" : "Webshare Subtitles";
    const bundle = {
      ...localFolders,
      category: "subtitle" as const,
      preinstalled: false,
      installed: false,
      id,
      name,
    };
    const state = { ...catalog, available: [], bundled: [bundle] };
    const getIntegrations = vi.fn().mockResolvedValue({ items: [] });
    const connect = vi
      .fn()
      .mockResolvedValue({ ok: true, persistence: "secure-local" });
    const mediaLogin = vi.fn();
    const { user, manage } = openServices(state, {
      getIntegrations,
      connectWebshare: mediaLogin,
      connectTmdb: mediaLogin,
      connectOpenSubtitles: connect,
      connectWebshareSubtitles: connect,
    });
    const group = await screen.findByRole("region", {
      name: "Subtitle sources",
    });
    await user.click(within(group).getByRole("button", { name: "Add More" }));
    await user.click(await screen.findByRole("button", { name: "Install" }));
    getIntegrations.mockResolvedValue({
      items: [
        {
          ...bundle,
          setup: { documentationUrl: null },
          configured: false,
          planned: false,
          selected: false,
        },
      ],
    });
    manage.mockResolvedValueOnce({
      ...state,
      bundled: [{ ...bundle, installed: true }],
    });
    await user.click(screen.getByRole("button", { name: "Confirm install" }));
    expect(manage).toHaveBeenCalledWith({
      action: "install-bundled",
      id,
      version: bundle.version,
    });
    const card = within(await within(group).findByRole("article", { name }));
    if (open) {
      await user.type(
        await card.findByLabelText("OpenSubtitles API key"),
        "consumer-key",
      );
      await user.click(
        card.getByRole("button", { name: "Verify and connect" }),
      );
      expect(connect).toHaveBeenCalledWith("consumer-key", "alex");
    } else {
      await user.type(
        await card.findByLabelText("Username or email"),
        "viewer",
      );
      await user.type(card.getByLabelText("Password"), "pw");
      await user.click(
        card.getByRole("button", { name: "Connect Webshare Subtitles" }),
      );
      expect(connect).toHaveBeenCalledWith("viewer", "pw", "alex");
    }
    expect(mediaLogin).not.toHaveBeenCalled();
    expect(
      await card.findByRole("button", { name: "Disconnect" }),
    ).toBeVisible();
    expect(card.getByRole("button", { name: "Uninstall" })).toBeEnabled();
  },
);

it("keeps Marketplace action names accessible alongside distinct icons", async () => {
  const { user } = openServices({
    ...catalog,
    planned: [plan],
    bundled: [
      localFolders,
      {
        ...localFolders,
        id: "ftp",
        name: "FTP",
        installed: false,
        preinstalled: false,
      },
    ],
  });
  await user.click(screen.getByRole("tab", { name: "Marketplace" }));
  const panel = within(
    await screen.findByRole("tabpanel", { name: "Marketplace" }),
  );
  const icons = new Set<string>();
  for (const [service, action] of [
    [offer.manifest.name, "Install"],
    ["FTP", "Install"],
    [plan.name, "Reserve"],
    [localFolders.name, localFolders.connected ? "Settings" : "Set up"],
  ] as const) {
    const button = within(
      await panel.findByRole("article", { name: service }),
    ).getByRole("button", { name: action });
    const path = button
      .querySelector('svg[aria-hidden="true"] path')
      ?.getAttribute("d");
    expect(path).toBeTruthy();
    icons.add(path!);
  }
  expect(icons.size).toBe(4);
});

it("filters planned services in Marketplace and reserves only with owner confirmation", async () => {
  const { user, manage } = openServices({ ...catalog, planned: [plan] });
  await user.click(screen.getByRole("tab", { name: "Marketplace" }));
  await user.selectOptions(
    await screen.findByLabelText("Publisher"),
    "Community",
  );
  expect(screen.queryByText(plan.name)).toBeNull();
  await user.selectOptions(screen.getByLabelText("Publisher"), "Official");
  await user.type(screen.getByLabelText("Search services"), "planned");
  const card = within(screen.getByRole("article", { name: plan.name }));
  expect(card.getByText("Official")).toBeVisible();
  expect(card.getByText("Planned")).toBeVisible();
  expect(card.queryByRole("button", { name: "Install" })).toBeNull();
  await user.click(card.getByRole("button", { name: "Reserve" }));
  expect(card.getByText(/every 15 minutes/)).toBeVisible();
  expect(card.getByText(/needs network access, it stays off/)).toBeVisible();
  expect(manage).not.toHaveBeenCalled();
  manage.mockResolvedValueOnce({
    ...catalog,
    planned: [{ ...plan, reserved: true }],
  });
  await user.click(card.getByRole("button", { name: "Confirm reservation" }));
  expect(manage).toHaveBeenCalledWith({ action: "reserve", id: plan.id });
  expect(card.getByText("Reserved")).toBeVisible();
  await user.click(card.getByRole("button", { name: "Cancel reservation" }));
  expect(manage).toHaveBeenLastCalledWith({
    action: "cancel-reservation",
    id: plan.id,
  });
  expect(card.getByRole("button", { name: "Reserve" })).toBeVisible();
});

it("reviews a public reservation link without installing or reserving on arrival", async () => {
  const { user, manage } = openServices({ ...catalog, planned: [plan] });
  await user.click(screen.getByRole("tab", { name: "Marketplace" }));
  await user.click(
    screen.getByRole("button", { name: "Open installation link" }),
  );
  await user.paste("/admin?tab=services&reserve=opensubtitles");
  await user.click(screen.getByRole("button", { name: "Review link" }));
  expect(screen.getAllByRole("article")).toHaveLength(1);
  expect(screen.getByRole("button", { name: "Reserve" })).toBeVisible();
  expect(manage).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Show all services" }));
  expect(window.location.search).not.toContain("reserve=");
});

it("shows a pending retry on the released service without duplicating its card", async () => {
  const { user } = openServices({
    ...catalog,
    planned: [{ ...plan, reserved: true, released: true }],
    available: [
      {
        ...offer,
        publisher: "official",
        manifest: { ...offer.manifest, id: plan.id, name: plan.name },
      },
    ],
  });
  await user.click(screen.getByRole("tab", { name: "Marketplace" }));
  expect(
    await screen.findByText(
      /try installing it again at the next catalog check/,
    ),
  ).toBeVisible();
  expect(screen.getAllByRole("article", { name: plan.name })).toHaveLength(1);
  expect(
    screen.getByRole("button", { name: "Cancel reservation" }),
  ).toBeVisible();
  expect(screen.queryByText("Planned")).toBeNull();
});

it("shows the last verified refresh beside the catalog button and keeps it after a failure", async () => {
  const refreshed = "2026-12-20T08:13:00.000Z";
  const { user, manage } = openServices();
  await user.click(screen.getByRole("tab", { name: "Marketplace" }));
  expect(screen.queryByText(/Last refreshed/)).toBeNull();
  const refresh = await screen.findByRole("button", {
    name: "Refresh catalog",
  });
  manage.mockResolvedValueOnce({
    ...catalog,
    repositories: [{ ...catalog.repositories[0]!, lastRefreshedAt: refreshed }],
  });
  await user.click(refresh);
  const time = within(refresh.parentElement!).getByText(/Last refreshed/);
  expect(time).toHaveAttribute("datetime", refreshed);
  expect(time).toHaveTextContent(
    new Date(refreshed).toLocaleString("en", {
      dateStyle: "short",
      timeStyle: "short",
    }),
  );
  manage.mockRejectedValueOnce(new Error("offline"));
  await user.click(refresh);
  expect(time).toBeVisible();
  expect(time).toHaveAttribute("datetime", refreshed);
});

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
  expect(screen.getByText(/blocked the Marketplace window/)).toBeVisible();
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
    screen.getByRole("region", { name: "Subtitle sources" }),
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
  await user.click(screen.getByRole("tab", { name: "Marketplace" }));
  expect(await screen.findByText("Update available")).toBeVisible();
  expect(screen.getByRole("button", { name: "Update" })).toBeVisible();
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
  expect(card.getByText("https://captions.example.org")).toBeVisible();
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
  expect(
    await screen.findByText(
      /needs a signing key to check the official catalog/,
    ),
  ).toBeVisible();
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

function mediaAccount(id: "webshare" | "hellspy") {
  const name = id === "webshare" ? "Webshare" : "Hellspy";
  const origin =
    id === "webshare" ? "https://webshare.cz" : "https://api.hellspy.to";
  const service: PluginOffer = {
    ...offer,
    manifest: {
      ...offer.manifest,
      id,
      name,
      category: "media",
      description: "Video files",
      permissions: { origins: [origin] },
    },
  };
  const plugin = { ...local, ...service, connected: false };
  const account = {
    id,
    name,
    category: "media",
    description: "Video files",
    managed: true,
    setup: { documentationUrl: null },
    planned: false,
    selected: false,
    configured: false,
  };
  return { name, origin, service, plugin, account };
}

it.each(["webshare", "hellspy"] as const)(
  "opens the existing %s account form only after installing the reviewed signed package",
  async (id) => {
    const { name, origin, service, plugin, account } = mediaAccount(id);
    const initial = { ...catalog, available: [service] };
    const getPlugins = vi.fn().mockResolvedValue(initial);
    const getIntegrations = vi.fn().mockResolvedValue({ items: [] });
    const connect = vi
      .fn()
      .mockResolvedValue({ ok: true, persistence: "secure-local" });
    const { user, manage } = openServices(initial, {
      getPlugins,
      getIntegrations,
      disconnectIntegration: vi.fn().mockResolvedValue(undefined),
      connectWebshare: id === "webshare" ? connect : vi.fn(),
      connectHellspy: id === "hellspy" ? connect : vi.fn(),
    });
    await user.click(screen.getByRole("tab", { name: "Marketplace" }));
    await user.click(await screen.findByRole("button", { name: "Install" }));
    const review = screen.getByRole("group", { name: "Install " + name });
    expect(review).toHaveTextContent(name + " API");
    expect(review).toHaveTextContent("send searches and stream");
    expect(review).toHaveTextContent(origin);
    expect(
      review.textContent?.includes("Install Webshare Subtitles separately"),
    ).toBe(id === "webshare");
    expect(screen.queryByText(/Direct streaming from external/)).toBeNull();
    expect(screen.queryByLabelText("Password")).toBeNull();
    expect(manage).not.toHaveBeenCalled();
    getIntegrations.mockResolvedValue({ items: [account] });
    manage.mockResolvedValueOnce({ ...initial, installed: [plugin] });
    await user.click(screen.getByRole("button", { name: "Confirm install" }));
    expect(manage).toHaveBeenCalledWith({
      action: "install",
      repo: "official",
      id,
      version: "1.0.0",
      sha256: service.artifact.sha256,
    });
    const streams = within(
      screen.getByRole("region", { name: "Stream sources" }),
    );
    const login = await streams.findByLabelText(
      id === "webshare" ? "Username or email" : "Email",
    );
    expect(streams.getByText("Community")).toBeVisible();
    expect(connect).not.toHaveBeenCalled();
    await user.type(login, "viewer@example.org");
    await user.type(streams.getByLabelText("Password"), "password");
    let finishConnection!: (value: PluginCatalog) => void;
    getPlugins.mockReturnValueOnce(
      new Promise<PluginCatalog>((resolve) => {
        finishConnection = resolve;
      }),
    );
    await user.click(streams.getByRole("button", { name: "Connect " + name }));
    expect(connect).toHaveBeenCalledWith(
      "viewer@example.org",
      "password",
      "alex",
    );
    expect(manage).toHaveBeenCalledTimes(1);
    expect(
      await streams.findByRole("button", { name: "Disconnect" }),
    ).toBeVisible();
    // Actions wait for the pending catalog refresh.
    expect(screen.getByRole("button", { name: "Uninstall" })).toBeDisabled();
    getPlugins.mockResolvedValue({ ...initial, installed: [plugin] });
    await user.click(streams.getByRole("button", { name: "Disconnect" }));
    await user.click(streams.getByRole("button", { name: "Disconnect now" }));
    // A slow response from before the disconnect cannot override the latest snapshot.
    await act(async () => {
      finishConnection({
        ...initial,
        installed: [{ ...plugin, connected: true }],
      });
    });
    expect(screen.getByRole("button", { name: "Uninstall" })).toBeEnabled();
    expect(getPlugins).toHaveBeenCalledTimes(3);
  },
);

it.each([false, true])(
  "allows inactive accounts to be uninstalled regardless of other connected profiles (revoked %s)",
  async (revoked) => {
    const { account, plugin } = mediaAccount("hellspy");
    const inactive = { ...plugin, enabled: false, connected: true, revoked };
    const initial = { ...catalog, installed: [inactive] };
    const getPlugins = vi
      .fn()
      .mockResolvedValueOnce(initial)
      .mockResolvedValue({
        ...initial,
        installed: [{ ...inactive, connected: revoked }],
      });
    const disconnectIntegration = vi.fn().mockResolvedValue(undefined);
    const { user, manage } = openServices(initial, {
      getPlugins,
      getIntegrations: vi.fn().mockResolvedValue({
        items: [{ ...account, disabled: true, configured: true }],
      }),
      disconnectIntegration,
    });
    const streams = within(
      screen.getByRole("region", { name: "Stream sources" }),
    );
    expect(await streams.findByText(/Inactive/)).toBeVisible();
    expect(streams.queryByRole("button", { name: "Settings" })).toBeNull();
    expect(streams.queryByRole("button", { name: /Drag Hellspy/ })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Connection settings" }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Uninstall" })).toBeEnabled();
    await user.click(streams.getByRole("button", { name: "Disconnect" }));
    await user.click(streams.getByRole("button", { name: "Disconnect now" }));
    expect(disconnectIntegration).toHaveBeenCalledWith("hellspy", "alex");
    expect(getPlugins).toHaveBeenCalledTimes(2);
    expect(streams.getByText("Hellspy")).toBeVisible();
    expect(streams.queryByRole("button", { name: "Disconnect" })).toBeNull();
    const uninstall = screen.getByRole("button", { name: "Uninstall" });
    expect(uninstall).toBeEnabled();
    expect(manage).not.toHaveBeenCalled();
  },
);

it("removes a connected service in one confirmed action and starts fresh on reinstall", async () => {
  const { account, plugin, service } = mediaAccount("webshare");
  const removed = { ...catalog, available: [service] };
  const initial = { ...removed, installed: [{ ...plugin, connected: true }] };
  const getIntegrations = vi.fn().mockResolvedValue({
    items: [{ ...account, configured: true }],
  });
  const disconnectIntegration = vi.fn();
  const { user, manage } = openServices(initial, {
    getIntegrations,
    disconnectIntegration,
  });
  await user.click(
    await screen.findByRole("button", { name: "Connection settings" }),
  );
  await user.type(await screen.findByLabelText("Password"), "draft");
  await user.click(screen.getByRole("button", { name: "Uninstall" }));
  const review = screen.getByRole("group", { name: "Uninstall Webshare" });
  expect(review).toHaveTextContent(/disconnect every profile/);
  expect(review).toHaveTextContent(/delete the saved sign-in details/);
  await user.click(within(review).getByRole("button", { name: "Cancel" }));
  expect(screen.getByLabelText("Password")).toHaveValue("draft");
  expect(manage).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Uninstall" }));
  manage.mockResolvedValueOnce(removed);
  getIntegrations.mockRejectedValueOnce(new Error("offline"));
  await user.click(screen.getByRole("button", { name: "Confirm uninstall" }));
  expect(manage).toHaveBeenCalledExactlyOnceWith({
    action: "uninstall",
    id: "webshare",
    version: "1.0.0",
    sha256: service.artifact.sha256,
  });
  expect(disconnectIntegration).not.toHaveBeenCalled();
  expect(screen.queryByLabelText("Password")).toBeNull();
  expect(screen.queryByRole("button", { name: "Disconnect" })).toBeNull();
  getIntegrations.mockResolvedValue({ items: [account] });
  manage.mockResolvedValueOnce({ ...removed, installed: [plugin] });
  await user.click(screen.getByRole("tab", { name: "Marketplace" }));
  await user.click(screen.getByRole("button", { name: "Install" }));
  await user.click(screen.getByRole("button", { name: "Confirm install" }));
  expect(await screen.findByLabelText("Password")).toHaveValue("");
  expect(screen.queryByRole("button", { name: "Disconnect" })).toBeNull();
});

it("clears the open setup on disable and reloads the provider when enabled", async () => {
  const { account, plugin } = mediaAccount("webshare");
  const initial = { ...catalog, installed: [plugin] };
  const getIntegrations = vi.fn().mockResolvedValue({ items: [account] });
  const { user, manage } = openServices(initial, { getIntegrations });
  await user.click(
    await screen.findByRole("button", { name: "Connection settings" }),
  );
  await user.type(await screen.findByLabelText("Password"), "temporary");
  getIntegrations.mockClear().mockResolvedValue({ items: [] });
  manage.mockResolvedValueOnce({
    ...initial,
    installed: [{ ...plugin, enabled: false }],
  });
  await user.click(screen.getByRole("button", { name: "Disable" }));
  await waitFor(() => expect(getIntegrations).toHaveBeenCalled());
  expect(screen.queryByLabelText("Password")).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Connection settings" }),
  ).toBeNull();
  getIntegrations.mockClear().mockResolvedValue({ items: [account] });
  await user.click(screen.getByRole("button", { name: "Enable" }));
  expect(screen.getByText(/Webshare API/)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Confirm enable" }));
  await waitFor(() => expect(getIntegrations).toHaveBeenCalled());
  await user.click(screen.getByRole("button", { name: "Connection settings" }));
  expect(await screen.findByLabelText("Password")).toHaveValue("");
});

it("reviews media account permissions on update and never offers a credential form for custom repositories", async () => {
  const { account, plugin, service } = mediaAccount("webshare");
  const custom = mediaAccount("hellspy");
  const previous = {
    ...plugin,
    manifest: { ...plugin.manifest, version: "0.9.9" },
  };
  const { user, manage } = openServices(
    {
      ...catalog,
      available: [service],
      installed: [previous, { ...custom.plugin, repo: "third" }],
    },
    {
      getIntegrations: vi.fn().mockResolvedValue({
        items: [account, { ...custom.account, configured: true }],
      }),
    },
  );
  const card = within(await screen.findByRole("article", { name: "Hellspy" }));
  expect(
    card.queryByRole("button", { name: "Connection settings" }),
  ).toBeNull();
  expect(screen.getAllByText("Hellspy")).toHaveLength(1);
  await user.click(screen.getByRole("tab", { name: /Updates/ }));
  await user.click(screen.getByRole("button", { name: "Update" }));
  expect(screen.getByText(/Webshare API/)).toHaveTextContent(
    "Install Webshare Subtitles separately",
  );
  expect(manage).not.toHaveBeenCalled();
});

it.each(["webshare", "hellspy"] as const)(
  "does not migrate a legacy %s connection from an old bundle link",
  async (id) => {
    window.history.replaceState({}, "", "/admin?tab=services&bundle=" + id);
    const { account, service } = mediaAccount(id);
    const { user, manage } = openServices(
      {
        ...catalog,
        available: [{ ...service, legacyConnected: true }],
      },
      {
        getIntegrations: vi.fn().mockResolvedValue({
          items: [{ ...account, managed: false, configured: true }],
        }),
      },
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("not included");
    expect(screen.queryByRole("button", { name: "Install" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Show all services" }));
    await user.click(screen.getByRole("button", { name: "Install" }));
    expect(
      screen.getByText(/keeps existing profile connections/),
    ).toBeVisible();
    await user.click(screen.getByRole("tab", { name: "Installed" }));
    expect(screen.getByRole("button", { name: "Disconnect" })).toBeVisible();
    expect(manage).not.toHaveBeenCalled();
  },
);

it("removes a disconnected legacy service from the picker when the catalog is offline", async () => {
  const { account } = mediaAccount("webshare");
  const offline = { ...catalog, available: [], bundled: [localFolders] };
  const getPlugins = vi.fn().mockResolvedValue(offline);
  const getIntegrations = vi.fn().mockResolvedValue({
    items: [{ ...account, managed: false, configured: true }],
  });
  const { user, manage } = openServices(offline, {
    getPlugins,
    getIntegrations,
    disconnectIntegration: vi.fn().mockResolvedValue(undefined),
  });
  await user.click(await screen.findByRole("button", { name: "Disconnect" }));
  getIntegrations.mockResolvedValue({ items: [] });
  await user.click(screen.getByRole("button", { name: "Disconnect now" }));
  await waitFor(() => expect(getPlugins).toHaveBeenCalledTimes(2));
  expect(
    screen.queryByRole("button", { name: /Choose a stream source/ }),
  ).toBeNull();
  expect(screen.queryByText("Webshare")).toBeNull();
  expect(manage).not.toHaveBeenCalled();
});

it("filters bundled and signed services together and protects preinstalled services", async () => {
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
  await user.click(communityCard.getByRole("button", { name: "Uninstall" }));
  expect(communityCard.getByText(/disconnect every profile/)).toHaveTextContent(
    /delete the saved sign-in details/,
  );
  await user.click(communityCard.getByRole("button", { name: "Cancel" }));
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
  expect(
    streams.queryByRole("button", { name: /Choose a stream source/ }),
  ).toBeNull();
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

it("still supports disconnecting without uninstalling the service", async () => {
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

it("keeps subtitle folders in Local files and only toggles shared lookup", async () => {
  const settings = { enabled: true, local: true, folders: ["/captions"] };
  const save = vi.fn(async (value) => value);
  const bundle = {
    ...localFolders,
    id: "local-subtitles",
    name: "Local files",
    category: "subtitle" as const,
    connected: true,
  };
  const { user } = openServices(
    { ...catalog, bundled: [bundle] },
    {
      getIntegrations: vi.fn().mockResolvedValue({
        items: [
          {
            ...bundle,
            description: "Local captions",
            setup: { documentationUrl: null },
            planned: false,
            selected: true,
            configured: true,
          },
        ],
      }),
      getSubtitleLookup: async () => settings,
      saveSubtitleLookup: save,
      browseServerFolders: vi
        .fn()
        .mockResolvedValue({ path: null, parent: null, folders: ["/media"] }),
    },
  );
  const toggle = await screen.findByLabelText("Automatically find subtitles");
  const card = await screen.findByRole("article", { name: "Local files" });
  const button = within(card).getByRole("button", { name: "Settings" });
  expect(within(card).queryByText("/captions")).toBeNull();
  await user.click(button);
  expect(button).toHaveAttribute("aria-expanded", "true");
  expect(within(card).queryByRole("checkbox")).toBeNull();
  expect(within(card).queryByRole("textbox")).toBeNull();
  expect(within(card).getByText("/captions")).toBeVisible();
  expect(card.contains(toggle)).toBe(false);
  expect(
    card.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(toggle).toBeChecked();
  await user.click(toggle);
  expect(save).toHaveBeenLastCalledWith({ ...settings, enabled: false });
  await user.click(
    within(card).getByRole("button", { name: "Remove /captions" }),
  );
  expect(save).toHaveBeenLastCalledWith({
    ...settings,
    enabled: false,
    folders: [],
  });
  await user.click(within(card).getByRole("button", { name: "Select folder" }));
  expect(await within(card).findByText("Drives and mounts")).toBeVisible();
  await user.click(within(card).getByRole("button", { name: "Enter path" }));
  await user.type(within(card).getByRole("textbox"), "/media");
  await user.click(within(card).getByRole("button", { name: "Add folder" }));
  expect(save).toHaveBeenLastCalledWith({
    ...settings,
    enabled: false,
    folders: ["/media"],
  });
  await user.click(button);
  expect(within(card).queryByText("/media")).toBeNull();
  await user.click(screen.getByRole("tab", { name: "Marketplace" }));
  const offer = await screen.findByRole("article", { name: "Local files" });
  await user.click(within(offer).getByRole("button", { name: "Settings" }));
  expect(await within(card).findByText("/media")).toBeVisible();
  await user.click(within(card).getByRole("button", { name: "Disconnect" }));
  await user.click(
    within(card).getByRole("button", { name: "Disconnect now" }),
  );
  expect(save).toHaveBeenLastCalledWith({
    enabled: false,
    local: false,
    folders: ["/media"],
  });
  await user.click(
    await within(card).findByRole("button", { name: "Connect" }),
  );
  expect(save).toHaveBeenLastCalledWith({
    enabled: false,
    local: true,
    folders: ["/media"],
  });
  expect(
    await within(card).findByRole("button", { name: "Settings" }),
  ).toBeVisible();
});

it("includes the standalone Webshare subtitle installer in household setup without a stream login", async () => {
  const bundle = {
    ...localFolders,
    id: "webshare-subtitles",
    name: "Webshare Subtitles",
    category: "subtitle",
    installed: false,
    preinstalled: false,
  };
  const api = {
    getPlugins: async () => ({ ...catalog, bundled: [bundle] }),
    managePlugin: vi.fn(),
    getIntegrations: async () => ({ items: [] }),
  } as unknown as StreamerApi;
  render(<ServiceManager setup api={api} profileId="alex" />);
  fireEvent.click(await screen.findByRole("tab", { name: "Marketplace" }));
  const card = await screen.findByRole("article", {
    name: "Webshare Subtitles",
  });
  expect(within(card).getByRole("button", { name: "Install" })).toBeEnabled();
  expect(screen.queryByLabelText("Automatically find subtitles")).toBeNull();
});
