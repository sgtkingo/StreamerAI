import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { ApiError, type StreamerApi } from "../api/client";
import type { NetworkStorageId } from "../api/networkStorage";
import type { BundledService, PluginCatalog } from "../api/plugins";
import { ServiceManager } from "./ServiceManager";
import { SourceOriginStack } from "./SourceIcon";

afterEach(() => window.history.replaceState({}, "", "/"));

const hostKey = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI" + "A".repeat(43);
const checked = {
  configured: true,
  fileCount: 3,
  checkedAt: "2026-01-02T03:04:05.000Z",
};

function openStorage(id: NetworkStorageId, installed = false) {
  const name = id.toUpperCase();
  const user = userEvent.setup();
  const service: BundledService = {
    id,
    name,
    description: "Network videos",
    author: "StreamerAI",
    version: "1.0.0",
    category: "media",
    publisher: "official",
    preinstalled: false,
    installed,
    connected: false,
  };
  const catalog: PluginCatalog = {
    repositories: [],
    available: [],
    installed: [],
    bundled: [service],
  };
  const connection = {
    id,
    name,
    category: "media",
    description: service.description,
    configured: false,
    planned: false,
    selected: false,
    setup: { documentationUrl: null },
  };
  const getIntegrations = vi
    .fn()
    .mockResolvedValue({ items: installed ? [connection] : [] });
  const managePlugin = vi.fn().mockImplementation(async () => {
    getIntegrations.mockResolvedValue({ items: [connection] });
    return { ...catalog, bundled: [{ ...service, installed: true }] };
  });
  const connectNetworkStorage = vi.fn().mockResolvedValue(checked);
  const recheckNetworkStorage = vi
    .fn()
    .mockResolvedValue({ ...checked, fileCount: 1 });
  const disconnectIntegration = vi.fn().mockResolvedValue(undefined);
  const api = {
    getPlugins: vi.fn().mockResolvedValue(catalog),
    managePlugin,
    getIntegrations,
    connectNetworkStorage,
    recheckNetworkStorage,
    disconnectIntegration,
  } as unknown as StreamerApi;
  const show = (profileId: string) => (
    <ServiceManager api={api} profileId={profileId}>
      {null}
    </ServiceManager>
  );
  const view = render(show("alex"));
  const changeProfile = () => view.rerender(show("sam"));
  return {
    name,
    user,
    managePlugin,
    connectNetworkStorage,
    recheckNetworkStorage,
    disconnectIntegration,
    changeProfile,
  };
}

it.each([
  ["ftp", 21, { allowInsecure: true }],
  ["ftps", 21, {}],
  ["sftp", 22, { hostKey }],
  ["nas", 445, { share: "Media", domain: "movies" }],
] as const)(
  "installs %s and uses the existing profile and source controls",
  async (id, port, options) => {
    const {
      name,
      user,
      managePlugin,
      connectNetworkStorage,
      recheckNetworkStorage,
      disconnectIntegration,
    } = openStorage(id);
    await user.click(screen.getByRole("tab", { name: "Marketplace" }));
    const card = await screen.findByRole("article", { name });
    expect(card).toHaveTextContent("Official");
    expect(card.querySelector("img")).toHaveAttribute(
      "src",
      "/source-icons/" + id + ".svg",
    );
    await user.click(within(card).getByRole("button", { name: "Install" }));
    expect(managePlugin).not.toHaveBeenCalled();
    await user.click(
      within(card).getByRole("button", { name: "Confirm install" }),
    );
    expect(managePlugin).toHaveBeenCalledWith({
      action: "install-bundled",
      id,
      version: "1.0.0",
    });
    expect(connectNetworkStorage).not.toHaveBeenCalled();
    const form = within(
      await screen.findByRole("form", { name: name + " connection" }),
    );
    expect(form.getByText(/All profiles on this account share/)).toBeVisible();
    expect(form.getByLabelText("Port")).toHaveValue(port);
    expect(form.getByLabelText("Folder path")).toHaveValue("/");
    await user.type(form.getByLabelText("Host"), "storage.lan");
    await user.type(form.getByLabelText("Username"), "viewer");
    await user.type(form.getByLabelText("Password"), "secret");
    const connect = form.getByRole("button", { name: "Connect " + name });
    if (id === "ftp") {
      expect(connect).toBeDisabled();
      await user.click(
        form.getByRole("checkbox", { name: /without encryption/ }),
      );
    } else {
      expect(form.queryByRole("checkbox")).toBeNull();
    }
    if (id === "ftps") expect(form.getByText(/explicit TLS/)).toBeVisible();
    if (id === "sftp") {
      const key = form.getByLabelText("SSH host public key");
      await user.click(key);
      await user.paste(hostKey + " comment");
      await user.click(connect);
      expect(form.getByRole("alert")).toHaveTextContent(/without a comment/);
      expect(connectNetworkStorage).not.toHaveBeenCalled();
      await user.clear(key);
      await user.paste(hostKey);
    }
    if (id === "nas") {
      expect(form.getByText(/SMB/)).toBeVisible();
      const share = form.getByLabelText("Share name");
      await user.type(share, "Media/Films");
      await user.click(connect);
      expect(form.getByRole("alert")).toHaveTextContent(/without slashes/);
      expect(connectNetworkStorage).not.toHaveBeenCalled();
      await user.clear(share);
      await user.type(share, "Media");
      await user.type(form.getByLabelText("Domain (optional)"), "movies");
    }
    await user.click(connect);
    expect(connectNetworkStorage).toHaveBeenCalledWith(
      id,
      {
        host: "storage.lan",
        port,
        username: "viewer",
        password: "secret",
        path: "/",
        ...options,
      },
      "alex",
    );
    expect(await screen.findByText(/Found 3 files. Checked/)).toBeVisible();
    expect(screen.queryByDisplayValue("secret")).toBeNull();
    expect(screen.queryByText("storage.lan")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Drag " + name + " to reorder" }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Recheck" }));
    expect(recheckNetworkStorage).toHaveBeenCalledWith(id, "alex");
    expect(await screen.findByText(/Found 1 file. Checked/)).toBeVisible();
    if (id === "ftps") {
      recheckNetworkStorage.mockRejectedValueOnce(new Error("storage.lan"));
      await user.click(screen.getByRole("button", { name: "Recheck" }));
      expect(await screen.findByRole("alert")).not.toHaveTextContent(
        "storage.lan",
      );
      expect(screen.getByRole("button", { name: "Disconnect" })).toBeVisible();
    }
    expect(connectNetworkStorage).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Settings" }));
    expect(screen.getByLabelText("Host")).toHaveValue("");
    expect(screen.getByLabelText("Password")).toHaveValue("");
    await user.click(screen.getByRole("button", { name: "Disconnect" }));
    expect(screen.getByText(/for all profiles on this account/)).toBeVisible();
    expect(disconnectIntegration).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Disconnect now" }));
    expect(disconnectIntegration).toHaveBeenCalledWith(id, "alex");
    expect(screen.queryByRole("button", { name: "Recheck" })).toBeNull();
    await user.click(screen.getByRole("tab", { name: "Marketplace" }));
    expect(screen.getByRole("button", { name: "Uninstall" })).toBeEnabled();
  },
);

it.each(["ssh-rsa", "ecdsa-sha2-nistp256"])(
  "accepts a pasted %s public host key",
  async (type) => {
    window.history.replaceState({}, "", "/admin?tab=services&bundle=sftp");
    const { user, connectNetworkStorage } = openStorage("sftp", true);
    await user.click(await screen.findByRole("button", { name: "Set up" }));
    await user.type(await screen.findByLabelText("Host"), "storage.lan");
    await user.type(screen.getByLabelText("Username"), "viewer");
    await user.type(screen.getByLabelText("Password"), "password");
    const key = type + " " + "A".repeat(120);
    await user.click(screen.getByLabelText("SSH host public key"));
    await user.paste(key);
    await user.click(screen.getByRole("button", { name: "Connect SFTP" }));
    expect(connectNetworkStorage).toHaveBeenCalledWith(
      "sftp",
      expect.objectContaining({ hostKey: key }),
      "alex",
    );
  },
);

it("validates folders, clears rejected passwords and resets unfinished fields for a new profile", async () => {
  window.history.replaceState({}, "", "/admin?tab=services&bundle=ftps");
  const { user, changeProfile, connectNetworkStorage } = openStorage(
    "ftps",
    true,
  );
  await user.click(await screen.findByRole("button", { name: "Set up" }));
  const host = await screen.findByLabelText("Host");
  await user.type(host, "storage.lan");
  await user.type(screen.getByLabelText("Username"), "viewer");
  const password = screen.getByLabelText("Password");
  await user.type(password, "password");
  const path = screen.getByLabelText("Folder path");
  await user.clear(path);
  await user.type(path, "Films");
  const connect = screen.getByRole("button", { name: "Connect FTPS" });
  await user.click(connect);
  expect(screen.getByRole("alert")).toHaveTextContent(
    "full path to the folder",
  );
  expect(connectNetworkStorage).not.toHaveBeenCalled();
  await user.clear(path);
  await user.type(path, "/Films");
  connectNetworkStorage.mockRejectedValueOnce(
    new ApiError("Network storage requires rclone."),
  );
  await user.click(connect);
  expect(await screen.findByRole("alert")).toHaveTextContent("rclone");
  expect(password).toHaveValue("");
  expect(host).toHaveValue("storage.lan");
  expect(connectNetworkStorage).toHaveBeenCalledWith(
    "ftps",
    expect.objectContaining({ path: "/Films" }),
    "alex",
  );
  await user.type(password, "retry");
  changeProfile();
  expect(screen.getByLabelText("Host")).toHaveValue("");
  expect(screen.getByLabelText("Password")).toHaveValue("");
  expect(screen.getByLabelText("Folder path")).toHaveValue("/");
});

it("uses the SFTP icon and provider name in title sources", () => {
  render(<SourceOriginStack providerIds={["sftp", "ftps", "nas"]} />);
  const stack = screen.getByRole("img", { name: "Sources: SFTP, FTPS, NAS" });
  expect(stack.querySelector("img")).toHaveAttribute(
    "src",
    "/source-icons/sftp.svg",
  );
});
