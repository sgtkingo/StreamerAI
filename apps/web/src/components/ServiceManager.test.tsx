import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { StreamerApi } from "../api/client";
import type {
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
afterEach(() => window.history.replaceState({}, "", "/"));

function openServices(state: PluginCatalog = catalog) {
  const user = userEvent.setup();
  const manage = vi.fn().mockResolvedValue(state);
  const api = {
    getPlugins: vi.fn().mockResolvedValue(state),
    managePlugin: manage,
    getIntegrations: vi.fn().mockResolvedValue({ items: [] }),
  } as unknown as StreamerApi;
  render(
    <ServiceManager api={api} profileId="alex">
      <h2>AI agent</h2>
    </ServiceManager>,
  );
  return { user, manage };
}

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
  expect(await screen.findByText("Community")).toBeVisible();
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
  expect(await screen.findByText("Community")).toBeVisible();
  expect(screen.getByText("Custom")).toBeVisible();
  await user.type(screen.getByRole("searchbox"), "custom");
  expect(screen.queryByText("Community")).toBeNull();
  expect(screen.getByText("Custom")).toBeVisible();
});
