import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { IntegrationCatalogItem, StreamerApi } from "../api/client";
import { IntegrationManager } from "./IntegrationManager";
import { ToastProvider } from "./ToastProvider";

const items: IntegrationCatalogItem[] = [
  {
    id: "tmdb",
    name: "TMDB",
    description: "Movie metadata.",
    category: "metadata",
    planned: false,
    selected: false,
    configured: true,
    setup: { documentationUrl: null, supportsDisconnect: true },
  },
  {
    id: "webshare",
    name: "Webshare",
    description: "Playable video.",
    category: "media",
    planned: false,
    selected: false,
    configured: true,
    setup: { documentationUrl: null, supportsDisconnect: true },
  },
  {
    id: "opensubtitles",
    name: "OpenSubtitles",
    description: "External subtitles.",
    category: "subtitle",
    planned: true,
    selected: false,
    configured: false,
    setup: { documentationUrl: null, supportsDisconnect: true },
  },
  {
    id: "local-files",
    name: "Local folder or drive",
    description: "Local media.",
    category: "media",
    planned: false,
    selected: false,
    configured: false,
    setup: { documentationUrl: null, supportsDisconnect: true },
  },
];

function apiWith(integrations: IntegrationCatalogItem[]) {
  return {
    getIntegrations: vi.fn().mockResolvedValue({ items: integrations }),
    getMediaSourcePreferences: vi.fn().mockResolvedValue({
      mode: "auto",
      providerOrder: ["local-files", "webshare"],
      requireSeeking: false,
      requireDirectPlay: false,
    }),
    saveMediaSourcePreferences: vi
      .fn()
      .mockImplementation(async (preferences) => preferences),
    setIntegrationSelected: vi
      .fn()
      .mockImplementation(async (id: string, selected: boolean) => ({
        ...integrations.find((item) => item.id === id),
        selected,
      })),
    disconnectIntegration: vi.fn().mockResolvedValue(undefined),
    getLocalFolders: vi.fn().mockResolvedValue({
      roots: [],
      extensions: ["mkv", "avi", "mp4"],
      availableExtensions: ["mkv", "avi", "mp4"],
      scan: { state: "idle", fileCount: 0, error: null, completedAt: null },
    }),
    addLocalFolder: vi.fn(),
    selectLocalFolder: vi.fn(),
    removeLocalFolder: vi.fn(),
    setLocalFormats: vi.fn(),
    scanLocalFolders: vi.fn(),
    connectTmdb: vi.fn().mockResolvedValue({
      ok: true,
      integrationId: "tmdb",
      status: "connected",
      messageCode: "CONNECTED",
      persistence: "secure-local",
    }),
    connectWebshare: vi.fn(),
    connectHellspy: vi.fn().mockResolvedValue({
      ok: true,
      integrationId: "hellspy",
      status: "connected",
      messageCode: "CONNECTED",
      persistence: "secure-local",
    }),
  } as unknown as StreamerApi;
}

describe("integration manager", () => {
  it("hides planned selections and empty add controls in Installed", async () => {
    const user = userEvent.setup();
    const api = apiWith([
      ...items,
      { ...items[2], id: "imdb", name: "IMDb", category: "metadata" },
      {
        ...items[2],
        id: "csfd",
        name: "ČSFD",
        category: "metadata",
        selected: true,
      },
      { ...items[2], id: "future", name: "Future source", category: "media" },
    ]);
    render(<IntegrationManager api={api} context="settings" />);

    await screen.findByRole("heading", { name: "TMDB" });
    const databases = within(
      screen.getByRole("region", { name: "Movie databases" }),
    );
    expect(databases.queryByRole("button", { name: /add more/i })).toBeNull();
    expect(
      screen.queryByRole("region", { name: "Subtitle sources" }),
    ).toBeNull();
    expect(screen.queryByText("ČSFD")).toBeNull();

    await user.click(screen.getByRole("button", { name: /add more/i }));
    expect(
      screen.getByRole("button", { name: /Local folder or drive/ }),
    ).toBeVisible();
    expect(screen.queryByText("Future source")).toBeNull();
    expect(screen.queryByText(/Planned/)).toBeNull();
    expect(api.setIntegrationSelected).not.toHaveBeenCalled();
  });

  it("labels bundled services and keeps managed add-ons out of connection setup", async () => {
    const connected = (
      id: string,
      name: string,
      category: IntegrationCatalogItem["category"],
    ) => ({ ...items[0], id, name, category, configured: true });
    const api = apiWith([
      ...items,
      connected("local-files", "Local folders and data", "media"),
      connected("cloudflare-sync", "Cloud sync", "sync"),
      connected("hellspy", "Hellspy", "media"),
      {
        ...connected("managed-example", "Managed example", "subtitle"),
        managed: true,
      },
      connected("other-example", "Other example", "metadata"),
    ]);
    render(
      <IntegrationManager
        api={api}
        context="settings"
        managedIds={["other-example"]}
        bundled={["webshare", "hellspy", "cloudflare-sync", "local-files"].map(
          (id, index) => ({
            id,
            name: id,
            description: "Test service",
            version: "1.0.0",
            author: "Team",
            category: id === "cloudflare-sync" ? "sync" : "media",
            publisher: index < 2 ? "community" : "official",
            preinstalled: index >= 2,
            installed: true,
            connected: true,
          }),
        )}
      />,
    );
    await screen.findByText("Cloud sync");
    for (const name of ["Webshare", "Hellspy"]) {
      expect(screen.getByText(name).closest("article")).toHaveTextContent(
        "Community",
      );
    }
    for (const name of ["Local folders and data", "Cloud sync"]) {
      expect(screen.getByText(name).closest("article")).toHaveTextContent(
        "Official · Preinstalled",
      );
    }
    expect(screen.queryByText("Managed example")).toBeNull();
    expect(screen.queryByText("Other example")).toBeNull();
  });

  it.each(["services", "sync"] as const)(
    "pauses and resumes only the current profile from the Cloud sync card (%s)",
    async (category) => {
      const cloud = {
        id: "cloudflare-sync",
        name: "Cloud sync",
        description: "Account sync",
        category: "sync",
        planned: false,
        selected: true,
        configured: true,
        status: "connected",
        setup: { documentationUrl: null, supportsDisconnect: true },
      } as IntegrationCatalogItem;
      const api = apiWith([...items, cloud]);
      api.getAccount = vi.fn().mockResolvedValue({
        account: { id: "owner", cloudLinked: true },
        manageUrl: "https://example.com/account",
        devices: [],
        sync: {
          configured: true,
          status: "idle",
          lastSyncedAt: "2026-11-07T12:16:15Z",
        },
      });
      api.getProfileSync = vi.fn().mockResolvedValue({ paused: false });
      api.setProfileSyncPaused = vi
        .fn()
        .mockImplementation(async (_id, paused) => ({ paused }));
      const user = userEvent.setup();
      render(
        <IntegrationManager
          api={api}
          context="settings"
          category={category}
          profileId="viewer"
        />,
      );
      if (category === "sync") {
        expect(
          screen.queryByRole("heading", { name: "Movie databases" }),
        ).not.toBeInTheDocument();
        expect(
          screen.queryByRole("heading", { name: "Stream sources" }),
        ).not.toBeInTheDocument();
      }
      const pause = await screen.findByRole("button", {
        name: "Pause sync",
      });
      expect(
        screen.getByText(
          `Last synchronized ${new Date("2026-11-07T12:16:15Z").toLocaleString("en")}`,
        ),
      ).toBeVisible();
      expect(pause).toHaveAttribute("title", "Pause sync");
      await waitFor(() => expect(pause).toBeEnabled());
      await user.click(pause);
      expect(api.setProfileSyncPaused).toHaveBeenCalledWith("viewer", true);
      expect(await screen.findByText("Paused for this profile")).toBeVisible();
      await user.click(screen.getByRole("button", { name: "Resume sync" }));
      expect(api.setProfileSyncPaused).toHaveBeenCalledWith("viewer", false);
    },
  );
  it("refreshes cloud sync status when returning to settings", async () => {
    const cloud = {
      id: "cloudflare-sync",
      name: "Cloud sync",
      description: "Account sync",
      category: "sync",
      planned: false,
      selected: true,
      configured: true,
      status: "connected",
      setup: { documentationUrl: null, supportsDisconnect: true },
    } as IntegrationCatalogItem;
    const api = apiWith([...items, cloud]);
    render(
      <IntegrationManager api={api} context="settings" profileId="viewer" />,
    );
    const card = (
      await screen.findByRole("heading", { name: "Cloud sync" })
    ).closest("article")!;
    expect(within(card).getByText("Active")).toBeVisible();
    vi.mocked(api.getIntegrations).mockResolvedValue({
      items: [
        ...items,
        { ...cloud, configured: false, status: "action_required" },
      ],
    });
    fireEvent.focus(window);
    await waitFor(() => expect(within(card).getByText("Paused")).toBeVisible());
  });
  it.each([
    [{ selected: true, configured: true, status: "connected" }, "Active"],
    [
      { selected: true, configured: false, status: "action_required" },
      "Paused",
    ],
    [{ selected: true, configured: true, status: "unavailable" }, "Sync issue"],
  ])(
    "shows the actual cloud sync status and account portal",
    async (state, label) => {
      const cloud = {
        id: "cloudflare-sync",
        name: "Cloud sync",
        description: "Account sync",
        category: "sync",
        planned: false,
        setup: { documentationUrl: null, supportsDisconnect: true },
        ...state,
      } as IntegrationCatalogItem;
      const api = apiWith([...items, cloud]);
      api.getAccount = vi.fn().mockResolvedValue({
        account: { id: "owner", cloudLinked: true },
        manageUrl: "https://example.com/account?account_id=owner",
        devices: [],
      });
      render(
        <IntegrationManager api={api} context="settings" profileId="viewer" />,
      );
      const card = (
        await screen.findByRole("heading", { name: "Cloud sync" })
      ).closest("article")!;
      expect(within(card).getByText(label)).toBeVisible();
      const link = await within(card).findByRole("link", {
        name: /Manage account/,
      });
      expect(link).toHaveAttribute(
        "href",
        "https://example.com/account?account_id=owner",
      );
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
      expect(
        within(card).queryByText(/needs its own setup flow/),
      ).not.toBeInTheDocument();
      expect(
        within(card).queryByText(/managed in its own setup flow/),
      ).not.toBeInTheDocument();
    },
  );
  it("defaults to Auto and saves By Order for the active profile", async () => {
    const user = userEvent.setup();
    const api = apiWith(items);
    render(
      <IntegrationManager api={api} context="settings" profileId="viewer" />,
    );
    const auto = await screen.findByRole("radio", { name: "Auto" });
    const byOrder = screen.getByRole("radio", { name: "By Order" });
    await waitFor(() => expect(auto).toBeChecked());
    await user.click(byOrder);
    await waitFor(() =>
      expect(api.saveMediaSourcePreferences).toHaveBeenCalledWith(
        {
          mode: "by-order",
          providerOrder: ["local-files", "webshare"],
          requireSeeking: false,
          requireDirectPlay: false,
        },
        "viewer",
      ),
    );
    expect(byOrder).toBeChecked();
  });
  it("saves seeking and direct-play filters for the active profile", async () => {
    const user = userEvent.setup();
    const api = apiWith(items);
    render(
      <IntegrationManager api={api} context="settings" profileId="viewer" />,
    );
    const seeking = await screen.findByRole("checkbox", {
      name: "Only videos I can skip through",
    });
    const direct = screen.getByRole("checkbox", {
      name: "Only videos that play directly",
    });
    await waitFor(() => expect(seeking).toBeEnabled());
    await user.click(seeking);
    await waitFor(() => expect(seeking).toBeChecked());
    await user.click(direct);
    await waitFor(() =>
      expect(api.saveMediaSourcePreferences).toHaveBeenLastCalledWith(
        {
          mode: "auto",
          providerOrder: ["local-files", "webshare"],
          requireSeeking: true,
          requireDirectPlay: true,
        },
        "viewer",
      ),
    );
  });
  it("defaults local storage first and saves a drag-and-drop source order for this profile", async () => {
    const configured = items.map((item) =>
      item.id === "local-files" ? { ...item, configured: true } : item,
    );
    const api = apiWith(configured);
    render(
      <ToastProvider>
        <IntegrationManager api={api} context="settings" profileId="viewer" />
      </ToastProvider>,
    );
    const region = await screen.findByRole("region", {
      name: "Stream sources",
    });
    const local = await screen.findByRole("heading", {
      name: "Local folder or drive",
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Drag Webshare to reorder" }),
      ).toBeEnabled(),
    );
    expect(
      within(region)
        .getAllByRole("heading", { level: 4 })
        .map((heading) => heading.textContent),
    ).toEqual(["Local folder or drive", "Webshare"]);
    const transfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
    fireEvent.dragStart(
      screen.getByRole("button", { name: "Drag Webshare to reorder" }),
      { dataTransfer: transfer },
    );
    fireEvent.dragOver(local.closest("article")!, { dataTransfer: transfer });
    fireEvent.drop(local.closest("article")!, { dataTransfer: transfer });
    await waitFor(() =>
      expect(api.saveMediaSourcePreferences).toHaveBeenCalledWith(
        {
          mode: "auto",
          providerOrder: ["webshare", "local-files"],
          requireSeeking: false,
          requireDirectPlay: false,
        },
        "viewer",
      ),
    );
    expect(
      within(region)
        .getAllByRole("heading", { level: 4 })
        .map((heading) => heading.textContent),
    ).toEqual(["Webshare", "Local folder or drive"]);
    expect(
      await screen.findByText("Source preference saved."),
    ).toBeInTheDocument();
  });

  it("supports keyboard reordering and restores the previous order when saving fails", async () => {
    const user = userEvent.setup();
    const api = apiWith(
      items.map((item) =>
        item.id === "local-files" ? { ...item, configured: true } : item,
      ),
    );
    vi.mocked(api.saveMediaSourcePreferences).mockRejectedValueOnce(
      new Error("offline"),
    );
    render(
      <ToastProvider>
        <IntegrationManager api={api} context="settings" />
      </ToastProvider>,
    );
    const grip = await screen.findByRole("button", {
      name: "Drag Webshare to reorder",
    });
    await waitFor(() => expect(grip).toBeEnabled());
    grip.focus();
    await user.keyboard("{ArrowUp}");
    expect(
      await screen.findByText(/Your previous choices still apply/),
    ).toBeInTheDocument();
    const region = screen.getByRole("region", { name: "Stream sources" });
    expect(
      within(region)
        .getAllByRole("heading", { level: 4 })
        .map((heading) => heading.textContent),
    ).toEqual(["Local folder or drive", "Webshare"]);
    await user.click(screen.getByRole("button", { name: "Move Webshare up" }));
    expect(
      await screen.findByText("Source preference saved."),
    ).toBeInTheDocument();
    expect(
      within(region).getAllByRole("heading", { level: 4 })[0],
    ).toHaveTextContent("Webshare");
  });
  it("connects Hellspy with an email and clears the password after verification", async () => {
    const user = userEvent.setup();
    const api = apiWith([
      ...items,
      {
        id: "hellspy",
        name: "Hellspy",
        description: "Authenticated video.",
        category: "media",
        planned: false,
        selected: false,
        configured: false,
        setup: {
          documentationUrl: "https://www.hellspy.to/",
          supportsDisconnect: true,
        },
      },
    ]);
    render(
      <IntegrationManager api={api} context="settings" profileId="viewer" />,
    );
    await screen.findByRole("heading", { name: "Webshare" });
    await user.click(
      within(screen.getByRole("region", { name: "Stream sources" })).getByRole(
        "button",
        { name: /add more/i },
      ),
    );
    await user.click(await screen.findByRole("button", { name: /Hellspy/ }));
    await user.type(screen.getByLabelText("Email"), "viewer@example.test");
    await user.type(
      screen.getByLabelText("Password", { exact: true }),
      "private-password",
    );
    await user.click(screen.getByRole("button", { name: "Connect Hellspy" }));
    await waitFor(() =>
      expect(api.connectHellspy).toHaveBeenCalledWith(
        "viewer@example.test",
        "private-password",
        "viewer",
      ),
    );
    expect(
      screen.queryByDisplayValue("private-password"),
    ).not.toBeInTheDocument();
    const card = screen
      .getByRole("heading", { name: "Hellspy" })
      .closest("article")!;
    expect(within(card).getByText("Connected")).toBeInTheDocument();
  });
  it("lets a remote owner choose a server folder without invoking a dialog on the host", async () => {
    const user = userEvent.setup();
    const api = apiWith(
      items.map((item) =>
        item.id === "local-files" ? { ...item, configured: true } : item,
      ),
    );
    const config = {
      roots: [],
      extensions: ["mkv"],
      availableExtensions: ["mkv"],
      scan: {
        state: "idle" as const,
        fileCount: 0,
        error: null,
        completedAt: null,
      },
    };
    vi.mocked(api.getLocalFolders).mockResolvedValue(config);
    api.addLocalFolder = vi.fn().mockResolvedValue({
      ...config,
      roots: [{ id: "movies", path: "/media" }],
    });
    api.browseServerFolders = vi
      .fn()
      .mockResolvedValueOnce({ path: null, parent: null, folders: ["/media"] })
      .mockResolvedValue({ path: "/media", parent: "/", folders: [] });
    render(<IntegrationManager api={api} context="settings" />);
    const card = (await screen.findByText("Local folder or drive")).closest(
      "article",
    )!;
    await user.click(within(card).getByRole("button", { name: "Settings" }));
    await user.click(
      await screen.findByRole("button", { name: "Select folder" }),
    );
    await user.click(await screen.findByRole("button", { name: "media" }));
    await user.click(screen.getByRole("button", { name: "Use this folder" }));
    expect(api.addLocalFolder).toHaveBeenCalledWith("/media");
    expect(api.selectLocalFolder).not.toHaveBeenCalled();
    expect(screen.queryByText("Download destinations")).not.toBeInTheDocument();
  });
  it("shows the default local integration and connects a folder through Select folder", async () => {
    const user = userEvent.setup();
    const configured = items.map((item) =>
      item.id === "local-files" ? { ...item, configured: true } : item,
    );
    const api = apiWith(configured);
    const selected = {
      roots: [{ id: "picked", path: "D:\\Media" }],
      extensions: ["mkv"],
      availableExtensions: ["mkv"],
      scan: {
        state: "scanning" as const,
        fileCount: 0,
        error: null,
        completedAt: null,
      },
    };
    vi.mocked(api.getLocalFolders).mockResolvedValue(selected);
    vi.mocked(api.selectLocalFolder).mockResolvedValue(selected);
    render(<IntegrationManager api={api} context="settings" />);
    const card = (await screen.findByText("Local folder or drive")).closest(
      "article",
    )!;
    await user.click(within(card).getByRole("button", { name: "Settings" }));
    await user.click(
      await screen.findByRole("button", { name: "Select folder" }),
    );
    await waitFor(() => expect(api.selectLocalFolder).toHaveBeenCalledOnce());
    expect(screen.getByText("D:\\Media")).toBeInTheDocument();
  });

  it("shows existing connections in their groups and disconnects one service", async () => {
    const user = userEvent.setup();
    const api = apiWith(items);
    const onConnectionChange = vi.fn();
    render(
      <IntegrationManager
        api={api}
        context="settings"
        onConnectionChange={onConnectionChange}
      />,
    );

    const tmdb = (await screen.findByRole("heading", { name: "TMDB" })).closest(
      "article",
    )!;
    const webshare = screen
      .getByRole("heading", { name: "Webshare" })
      .closest("article")!;
    expect(within(tmdb).getByText("Connected")).toBeInTheDocument();
    expect(within(webshare).getByText("Connected")).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Movie databases" }),
    ).toContainElement(tmdb);
    expect(
      screen.getByRole("region", { name: "Stream sources" }),
    ).toContainElement(webshare);
    expect(
      within(tmdb)
        .getByRole("button", { name: "Settings" })
        .querySelector("svg"),
    ).toHaveAttribute("aria-hidden", "true");
    expect(
      within(webshare)
        .getByRole("button", { name: "Disconnect" })
        .querySelector("svg"),
    ).toHaveAttribute("aria-hidden", "true");

    await user.click(within(tmdb).getByRole("button", { name: "Settings" }));
    await user.type(
      screen.getByLabelText("TMDB Read Access Token"),
      "new-token",
    );
    await user.click(
      screen.getByRole("button", { name: "Verify and connect" }),
    );
    expect(api.connectTmdb).toHaveBeenCalledWith("new-token", "default");
    expect(screen.queryByDisplayValue("new-token")).not.toBeInTheDocument();

    await user.click(
      within(webshare).getByRole("button", { name: "Disconnect" }),
    );
    expect(api.disconnectIntegration).not.toHaveBeenCalled();
    await user.click(
      within(webshare).getByRole("button", { name: "Disconnect now" }),
    );
    await waitFor(() =>
      expect(api.disconnectIntegration).toHaveBeenCalledWith(
        "webshare",
        "default",
      ),
    );
    expect(
      screen.queryByRole("heading", { name: "Webshare" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /choose a stream source/i }),
    ).toBeInTheDocument();
    expect(onConnectionChange).toHaveBeenCalledWith("webshare", false);
  });

  it("starts with empty onboarding blocks and adds or removes a planned source", async () => {
    const user = userEvent.setup();
    const api = apiWith(items.map((item) => ({ ...item, configured: false })));
    render(<IntegrationManager api={api} context="onboarding" />);

    expect(
      screen.getByRole("button", { name: /choose a movie database/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /choose a stream source/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /choose a subtitle source/i }),
    ).toBeInTheDocument();
    const streams = screen.getByRole("region", { name: "Stream sources" });
    await user.click(
      within(streams).getByRole("button", { name: /add more/i }),
    );
    const streamPicker = within(streams).getByRole("region", {
      name: "Stream sources available integrations",
    });
    expect(
      within(streamPicker).getByRole("button", { name: /Webshare/i }),
    ).toBeInTheDocument();
    expect(
      within(streamPicker).queryByRole("button", { name: /OpenSubtitles/i }),
    ).not.toBeInTheDocument();
    const subtitles = screen.getByRole("region", { name: "Subtitle sources" });
    const addSubtitles = within(subtitles).getByRole("button", {
      name: /add more/i,
    });
    await user.click(addSubtitles);
    expect(
      within(streams).queryByRole("region", {
        name: "Stream sources available integrations",
      }),
    ).not.toBeInTheDocument();
    const picker = within(subtitles).getByRole("region", {
      name: "Subtitle sources available integrations",
    });
    expect(picker.previousElementSibling).toBe(addSubtitles);
    expect(
      within(picker).getByRole("button", { name: /OpenSubtitles/i }),
    ).toBeInTheDocument();
    expect(
      within(picker).queryByRole("button", { name: /TMDB|Webshare/i }),
    ).not.toBeInTheDocument();
    await user.click(
      within(picker).getByRole("button", { name: /OpenSubtitles/i }),
    );
    await waitFor(() =>
      expect(api.setIntegrationSelected).toHaveBeenCalledWith(
        "opensubtitles",
        true,
        "default",
      ),
    );
    const card = (
      await screen.findByRole("heading", {
        name: "OpenSubtitles",
      })
    ).closest("article")!;
    expect(within(card).getByText("Planned")).toBeInTheDocument();
    expect(within(card).getByText(/can’t connect yet/i)).toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: "Remove" }));
    await waitFor(() =>
      expect(api.setIntegrationSelected).toHaveBeenCalledWith(
        "opensubtitles",
        false,
        "default",
      ),
    );
    expect(
      screen.getByRole("button", { name: /choose a subtitle source/i }),
    ).toBeInTheDocument();
  });

  it("keeps a typed server path across browsing and failed attempts, then submits with Enter", async () => {
    const user = userEvent.setup();
    const api = apiWith(items.map((item) => ({ ...item, configured: true })));
    api.browseServerFolders = vi
      .fn()
      .mockResolvedValue({ path: null, parent: null, folders: ["/media"] });
    const config = await api.getLocalFolders();
    vi.mocked(api.addLocalFolder)
      .mockRejectedValueOnce(new Error())
      .mockResolvedValue({
        ...config,
        roots: [{ id: "movies", path: "/media/Filmy" }],
      });
    render(<IntegrationManager api={api} context="settings" />);
    const card = (await screen.findByText("Local folder or drive")).closest(
      "article",
    )!;
    const button = (name: string) => within(card).getByRole("button", { name });
    await user.click(button("Settings"));
    await screen.findByText("Connect your first folder");
    expect(within(card).queryByRole("textbox")).not.toBeInTheDocument();
    await user.click(button("Enter path"));
    expect(button("Add folder")).toBeDisabled();
    await user.type(within(card).getByRole("textbox"), "/media/Filmy");
    await user.click(button("Select folder"));
    await user.click(
      await within(card).findByRole("button", { name: "Cancel" }),
    );
    expect(button("Select folder")).toHaveFocus();
    expect(api.addLocalFolder).not.toHaveBeenCalled();
    await user.click(button("Enter path"));
    await user.keyboard("{Enter}");
    expect(await within(card).findByRole("alert")).toBeVisible();
    expect(within(card).getByRole("textbox")).toHaveValue("/media/Filmy");
    await user.click(button("Add folder"));
    expect(await within(card).findByText("/media/Filmy")).toBeVisible();
    expect(api.addLocalFolder).toHaveBeenLastCalledWith("/media/Filmy");
    expect(within(card).queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("includes saved downloads in the scan total and distinguishes other videos", async () => {
    const user = userEvent.setup();
    const api = apiWith(items.map((item) => ({ ...item, configured: true })));
    const empty = await api.getLocalFolders();
    const config = {
      ...empty,
      roots: [{ id: "movies", path: "/media/Movies" }],
      scan: {
        ...empty.scan,
        state: "complete" as const,
        downloadCount: 56,
        fileCount: 0,
      },
    };
    vi.mocked(api.getLocalFolders).mockResolvedValue(config);
    vi.mocked(api.scanLocalFolders).mockResolvedValue({
      ...config,
      scan: { ...config.scan, fileCount: 1, downloadCount: 1 },
    });
    render(<IntegrationManager api={api} context="settings" />);
    const card = within(
      (await screen.findByText("Local folder or drive")).closest("article")!,
    );
    await user.click(card.getByRole("button", { name: "Settings" }));
    expect(await card.findByText("56 files found")).toBeVisible();
    expect(card.getByText("56 saved downloads")).toBeVisible();
    await user.click(card.getByRole("button", { name: "Scan now" }));
    expect(await card.findByText("2 files found")).toBeVisible();
    expect(card.getByText("1 saved download · 1 other file")).toBeVisible();
  });

  it("retries a failed scan and only removes a folder after confirmation", async () => {
    const user = userEvent.setup();
    const api = apiWith(items.map((item) => ({ ...item, configured: true })));
    const empty = await api.getLocalFolders();
    const config = {
      ...empty,
      roots: [{ id: "movies", path: "/media/Filmy" }],
    };
    vi.mocked(api.getLocalFolders).mockResolvedValue({
      ...config,
      scan: { ...config.scan, state: "failed", error: "Folder offline" },
    });
    vi.mocked(api.scanLocalFolders).mockResolvedValue({
      ...config,
      scan: {
        ...config.scan,
        state: "complete",
        fileCount: 56,
        completedAt: "2026-12-16T08:30:00Z",
      },
    });
    vi.mocked(api.removeLocalFolder).mockResolvedValue(empty);
    render(<IntegrationManager api={api} context="settings" />);
    const card = (await screen.findByText("Local folder or drive")).closest(
      "article",
    )!;
    const button = (name: string) => within(card).getByRole("button", { name });
    await user.click(button("Settings"));
    expect(await within(card).findByRole("alert")).toHaveTextContent(
      "Folder offline",
    );
    await user.click(button("Retry scan"));
    expect(await within(card).findByText("56 files indexed")).toBeVisible();
    expect(card.querySelector("time")).toHaveAttribute(
      "datetime",
      "2026-12-16T08:30:00Z",
    );
    expect(button("Scan now")).toBeEnabled();
    await user.click(button("Remove /media/Filmy"));
    await user.click(button("Cancel"));
    expect(api.removeLocalFolder).not.toHaveBeenCalled();
    await user.click(button("Remove /media/Filmy"));
    await user.click(button("Remove folder"));
    expect(api.removeLocalFolder).toHaveBeenCalledWith("movies");
    expect(
      await within(card).findByText("Connect your first folder"),
    ).toBeVisible();
    expect(within(card).queryByText("Scan now")).not.toBeInTheDocument();
  });

  it("connects a local folder and saves a video format filter", async () => {
    const user = userEvent.setup();
    const api = apiWith(items.map((item) => ({ ...item, configured: false })));
    const config = {
      roots: [{ id: "root-1", path: "D:\\Movies" }],
      extensions: ["mkv", "avi", "mp4"],
      availableExtensions: ["mkv", "avi", "mp4"],
      scan: {
        state: "scanning" as const,
        fileCount: 0,
        error: null,
        completedAt: null,
      },
    };
    vi.mocked(api.addLocalFolder).mockResolvedValue(config);
    vi.mocked(api.setLocalFormats).mockResolvedValue({
      ...config,
      extensions: ["mkv", "mp4"],
    });
    const onConnectionChange = vi.fn();
    render(
      <IntegrationManager
        api={api}
        context="onboarding"
        onConnectionChange={onConnectionChange}
      />,
    );
    const streams = screen.getByRole("region", { name: "Stream sources" });
    await user.click(
      within(streams).getByRole("button", { name: /add more/i }),
    );
    await user.click(
      within(streams).getByRole("button", { name: /Local folder or drive/i }),
    );
    await user.click(await screen.findByRole("button", { name: "Enter path" }));
    await user.type(
      screen.getByLabelText("Folder or mounted drive path"),
      "D:\\Movies",
    );
    await user.click(screen.getByRole("button", { name: "Add folder" }));
    await waitFor(() =>
      expect(api.addLocalFolder).toHaveBeenCalledWith("D:\\Movies"),
    );
    expect(onConnectionChange).toHaveBeenCalledWith("local-files", true);
    await user.click(screen.getByRole("checkbox", { name: ".avi" }));
    await waitFor(() =>
      expect(api.setLocalFormats).toHaveBeenCalledWith(["mkv", "mp4"]),
    );
  });
});
