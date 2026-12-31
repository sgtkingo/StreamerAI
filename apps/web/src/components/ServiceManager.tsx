import { useTranslation } from "../i18n";
import { useEffect, useState, type ReactNode } from "react";
import { safeErrorMessage, type StreamerApi } from "../api/client";
import type {
  InstalledPlugin,
  PluginAction,
  PluginCatalog,
  PluginOffer,
} from "../api/plugins";
import { IntegrationManager } from "./IntegrationManager";
import { AdminIcon, AdminNote } from "./AdminUI";
import { MarketplaceLauncher } from "./MarketplaceLauncher";
import {
  clearPluginLink,
  isAccountService,
  isMediaAccountId,
  isOfficialRelease,
  offerStatus,
  readPluginLink,
} from "./pluginCatalog";
import {
  BrowsePlugins,
  PluginCards,
  PluginCard,
  BundledCard,
} from "./PluginCards";
import { PluginRepositories } from "./PluginRepositories";
import { useUpdatePending } from "./updateSave";
import { useToasts } from "./ToastProvider";

const tabs = ["Installed", "Marketplace", "Updates"] as const;
type Tab = (typeof tabs)[number];

const results = {
  reserve: "Service reserved.",
  "cancel-reservation": "Reservation canceled.",
  install: "Service installed.",
  "install-bundled": "Service installed.",
  "uninstall-bundled": "Service uninstalled.",
  uninstall: "Service uninstalled.",
  enable: "Service enabled.",
  disable: "Service disabled.",
  rollback: "Previous service version restored.",
  "add-repository": "Repository added.",
  "remove-repository": "Repository removed.",
};

export function ServiceManager({
  api,
  profileId,
  onCloud,
  children,
  setup = false,
}: {
  setup?: boolean;
  api: StreamerApi;
  profileId: string;
  onCloud?: () => void;
  children?: ReactNode;
}) {
  const t = useTranslation();
  const available = !!api.getPlugins && !!api.managePlugin;
  const [link, setLink] = useState(() =>
    readPluginLink(window.location.search),
  );
  const [tab, setTab] = useState<Tab>(
    available && link ? "Marketplace" : "Installed",
  );
  const [marketCategory, setMarketCategory] = useState("");
  const [catalog, setCatalog] = useState<PluginCatalog>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadRequest, setLoadRequest] = useState(1);
  useEffect(() => {
    setLoadRequest(1);
  }, [t]);
  const reload = () => setLoadRequest((current) => current + 1);
  const [setupRequest, setSetupRequest] = useState<{ id: string }>();
  const { showToast } = useToasts();
  useUpdatePending(busy);

  useEffect(() => {
    if (!available || !loadRequest || busy) return;
    let active = true;
    setError("");
    void api.getPlugins!()
      .then((next) => {
        if (active) setCatalog(next);
      })
      .catch((reason) => {
        if (active) setError(safeErrorMessage(reason));
      })
      .finally(() => {
        if (active)
          setLoadRequest((current) => (current === loadRequest ? 0 : current));
      });
    return () => {
      active = false;
    };
  }, [api, available, busy, loadRequest, t]);

  const installed = catalog?.installed ?? [];
  const accounts = new Map<string, PluginOffer | InstalledPlugin>();
  for (const offer of catalog?.available ?? []) {
    if (offer.legacyConnected && isAccountService(offer))
      accounts.set(offer.manifest.id, offer);
  }
  for (const plugin of installed) {
    if (isAccountService(plugin)) accounts.set(plugin.manifest.id, plugin);
  }

  const dismissLink = () => {
    if (!link) return;
    setLink(undefined);
    const url = new URL(window.location.href);
    clearPluginLink(url);
    window.history.replaceState(window.history.state, "", url);
  };

  const selectTab = (next: Tab, category = "") => {
    setMarketCategory(category);
    if (tab === next) return;
    dismissLink();
    setTab(next);
    if (catalog) setError("");
  };

  const openSetup = (id: string) => {
    if (id === "cloudflare-sync" && onCloud) {
      onCloud();
      return;
    }
    if (id === "local-subtitles") {
      selectTab("Installed");
      requestAnimationFrame(() =>
        document
          .getElementById(
            setup ? "service-card-local-subtitles" : "subtitle-lookup",
          )
          ?.focus(),
      );
      return;
    }
    setSetupRequest({ id });
    selectTab("Installed");
  };

  const connectionChanged = (id: string, connected: boolean) => {
    if (
      isMediaAccountId(id) &&
      !catalog?.bundled?.some((service) => service.id === id)
    ) {
      // Another profile may still be connected after this one disconnects.
      reload();
      return;
    }
    setCatalog((current) =>
      !current?.bundled
        ? current
        : {
            ...current,
            bundled: current.bundled.map((service) =>
              service.id === id ? { ...service, connected } : service,
            ),
          },
    );
  };

  const perform = async (action: PluginAction) => {
    if (busy || loadRequest || !api.managePlugin) return false;
    setError("");
    setBusy(true);
    try {
      const next = await api.managePlugin(action);
      setCatalog(next);
      if (
        action.action === "uninstall" ||
        action.action === "uninstall-bundled"
      )
        setSetupRequest((current) =>
          current?.id === action.id ? undefined : current,
        );
      if (action.action !== "refresh")
        showToast(t(results[action.action]), "success");
      else if (
        next.repositories.every((entry) => entry.status !== "unavailable")
      )
        showToast(t("Service catalog refreshed."), "success");
      if (action.action === "install") {
        const plugin = next.installed.find(
          (entry) => entry.manifest.id === action.id,
        );
        if (
          plugin?.enabled &&
          !plugin.revoked &&
          isAccountService(plugin) &&
          !installed.some((entry) => entry.manifest.id === action.id)
        )
          openSetup(action.id);
        else selectTab("Installed");
      }
      if (action.action === "install-bundled") openSetup(action.id);
      return true;
    } catch (reason) {
      const message = safeErrorMessage(reason);
      setError(message);
      showToast(message, "error");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const updates =
    catalog?.available.filter(
      (item) => offerStatus(item, installed) === "Update",
    ) ?? [];
  const marketplace = [
    ...(catalog?.bundled ?? []),
    ...(catalog?.available ?? []),
    ...(catalog?.planned ?? []).filter(
      (plan) =>
        !plan.released ||
        !catalog?.available.some((offer) => isOfficialRelease(offer, plan.id)),
    ),
  ];
  const requested =
    link &&
    link !== "invalid" &&
    marketplace.find((item) => {
      if ("reserve" in link)
        return "reserved" in item
          ? item.id === link.reserve
          : "manifest" in item && isOfficialRelease(item, link.reserve);
      if ("reserved" in item) return false;
      if ("bundle" in link)
        return !("manifest" in item) && item.id === link.bundle;
      return "manifest" in item
        ? item.repo === link.repo &&
            item.manifest.id === link.id &&
            item.manifest.version === link.version
        : link.repo === "official" &&
            item.id === link.id &&
            item.version === link.version;
    });
  const controls = { busy: busy || loadRequest !== 0, perform };
  const official = catalog?.repositories.find((repo) => repo.id === "official");
  const canReserve = !!official && official.status !== "unconfigured";
  const cards = {
    ...controls,
    installed,
    openSetup,
    canReserve,
    reservations: catalog?.planned,
  };
  const lastRefresh = canReserve
    ? official.lastRefreshedAt
    : catalog?.repositories
        .map((repo) => repo.lastRefreshedAt)
        .filter(Boolean)
        .sort()
        .at(-1);
  const canRefresh = catalog?.repositories.some(
    (repo) => repo.status !== "unconfigured",
  );
  const disconnected = catalog?.repositories.filter(
    (repo) => repo.status === "expired" || repo.status === "unavailable",
  );

  return (
    <>
      {available && (
        <div role="tablist" aria-label={t("Services")} className="service-tabs">
          {tabs.map((name, index) => (
            <button
              key={name}
              type="button"
              role="tab"
              id={"services-" + name}
              aria-controls={
                tab === name ? "services-panel-" + name : undefined
              }
              aria-selected={tab === name}
              tabIndex={tab === name ? 0 : -1}
              onClick={() => selectTab(name)}
              onKeyDown={(event) => {
                const next =
                  event.key === "ArrowRight"
                    ? (index + 1) % tabs.length
                    : event.key === "ArrowLeft"
                      ? (index + tabs.length - 1) % tabs.length
                      : event.key === "Home"
                        ? 0
                        : event.key === "End"
                          ? tabs.length - 1
                          : null;
                if (next === null) return;
                event.preventDefault();
                selectTab(tabs[next]);
                document.getElementById("services-" + tabs[next])?.focus();
              }}
            >
              {t(name)}
              {name === "Updates" && updates.length > 0 && (
                <span>{updates.length}</span>
              )}
            </button>
          ))}
        </div>
      )}
      {error && (
        <div role="alert" className="plugin-error">
          {error}
          <button
            className="button button--secondary"
            type="button"
            disabled={controls.busy}
            onClick={reload}
          >
            {t("Reload services")}
          </button>
        </div>
      )}
      <div
        role={available ? "tabpanel" : undefined}
        aria-labelledby={available ? "services-Installed" : undefined}
        id="services-panel-Installed"
        hidden={tab !== "Installed"}
        className="services-installed"
      >
        <section className="profile-page__section">
          <h2>{t("Connected services")}</h2>
          <IntegrationManager
            api={api}
            context={setup ? "onboarding" : "settings"}
            profileId={profileId}
            managedIds={installed.map((item) => item.manifest.id)}
            bundled={catalog?.bundled}
            accounts={accounts}
            setupRequest={setupRequest}
            onConnectionChange={connectionChanged}
            marketplace={
              available
                ? {
                    categories: new Set([
                      ...marketplace.map((offer) =>
                        "manifest" in offer
                          ? offer.manifest.category
                          : offer.category,
                      ),
                      ...installed.map((entry) => entry.manifest.category),
                    ]),
                    browse(category) {
                      selectTab("Marketplace", category);
                      document.getElementById("services-Marketplace")?.focus();
                    },
                    actions(id) {
                      const service = accounts.get(id);
                      if (service && "enabled" in service)
                        return <PluginCard inline item={service} {...cards} />;
                      const bundle = catalog?.bundled?.find(
                        (item) =>
                          item.id === id &&
                          item.installed &&
                          !item.preinstalled,
                      );
                      return bundle ? (
                        <BundledCard inline item={bundle} {...cards} />
                      ) : null;
                    },
                    addons(category, visible) {
                      const items = installed.filter(
                        (item) =>
                          item.manifest.category === category &&
                          !visible.has(item.manifest.id),
                      );
                      return items.length ? (
                        <PluginCards items={items} {...cards} />
                      ) : null;
                    },
                  }
                : undefined
            }
          />
        </section>
        {children}
      </div>
      {tab !== "Installed" && (
        <section
          className="profile-page__section service-market"
          role="tabpanel"
          aria-labelledby={"services-" + tab}
          id={"services-panel-" + tab}
        >
          <div className="integration-block__top">
            <h2>
              {tab === "Updates" ? t("Service updates") : t("Marketplace")}
            </h2>
            {canRefresh && (
              <div className="integration-block__actions">
                {lastRefresh && (
                  <time className="plugin-refresh-time" dateTime={lastRefresh}>
                    {t("Last refreshed")}{" "}
                    {new Date(lastRefresh).toLocaleString(t.locale, {
                      dateStyle: "short",
                      timeStyle: "short",
                    })}
                  </time>
                )}
                <button
                  type="button"
                  disabled={controls.busy}
                  onClick={() => void perform({ action: "refresh" })}
                >
                  <AdminIcon name="updates" />
                  {t("Refresh catalog")}
                </button>
              </div>
            )}
          </div>
          {tab === "Marketplace" && (
            <MarketplaceLauncher
              busy={controls.busy}
              onSelect={({ path, link: selection }) => {
                if (selection === "cloud") {
                  onCloud?.();
                  return;
                }
                window.history.replaceState(window.history.state, "", path);
                setMarketCategory("");
                setLink(selection);
              }}
            />
          )}
          {controls.busy && (
            <p role="status">
              {busy ? t("Applying changes…") : t("Loading services…")}
            </p>
          )}
          {catalog && (
            <>
              {disconnected?.length ? (
                <AdminNote tone="warning">
                  {t("Could not refresh")}{" "}
                  {disconnected.map((repo) => repo.id).join(", ")}
                  {t(". Updates may be incomplete.")}{" "}
                </AdminNote>
              ) : null}
              {tab === "Updates" ? (
                updates.length ? (
                  <PluginCards items={updates} {...cards} />
                ) : (
                  <p>{t("No service updates in the local catalog.")}</p>
                )
              ) : (
                <>
                  {link ? (
                    <>
                      {requested ? (
                        <PluginCards items={[requested]} {...cards} />
                      ) : (
                        <p role="alert">
                          {link === "invalid"
                            ? t("This installation link is invalid.")
                            : "reserve" in link
                              ? t(
                                  "You can’t reserve this service right now. Refresh the catalog to see if it’s available to install.",
                                )
                              : "bundle" in link
                                ? t(
                                    "This service is not included with your server.",
                                  )
                                : t(
                                    "This version isn’t in your local catalog. Refresh your repositories or ask the publisher for a new link.",
                                  )}
                        </p>
                      )}
                      <div className="integration-block__actions">
                        <button type="button" onClick={dismissLink}>
                          <AdminIcon name="back" />
                          {t("Show all services")}
                        </button>
                      </div>
                    </>
                  ) : marketplace.length ? (
                    <BrowsePlugins
                      initialCategory={marketCategory}
                      items={marketplace}
                      {...cards}
                    />
                  ) : (
                    <p>
                      {canRefresh
                        ? t(
                            "Refresh the catalog to check for available services.",
                          )
                        : t("Add a trusted repository to browse services.")}
                    </p>
                  )}
                  {official?.status === "unconfigured" && (
                    <AdminNote>
                      {t(
                        "This server needs a signing key to check the official catalog. You can still use installed services.",
                      )}
                    </AdminNote>
                  )}
                  <PluginRepositories
                    repositories={catalog.repositories}
                    installed={installed}
                    {...controls}
                  />
                </>
              )}
            </>
          )}
        </section>
      )}
    </>
  );
}
