import { type Translate, useTranslation } from "../i18n";
import { useState } from "react";
import type {
  BundledService,
  InstalledPlugin,
  PlannedService,
  PluginAction,
  PluginOffer,
} from "../api/plugins";
import { AdminIcon, AdminNote, AdminStatus } from "./AdminUI";
import {
  isAccountService,
  isOfficialRelease,
  offerStatus,
  publisherName,
} from "./pluginCatalog";
import { SourceIcon } from "./SourceIcon";

export interface PluginControls {
  busy: boolean;
  perform: (action: PluginAction) => Promise<boolean>;
}

const categories = {
  metadata: "Movie databases",
  media: "Stream sources",
  subtitle: "Subtitle sources",
  sync: "Sync services",
  search: "Web search",
};

type Service = PluginOffer | BundledService;
type CardListProps = PluginControls & {
  items: (Service | PlannedService)[];
  canReserve: boolean;
  reservations?: PlannedService[];
  installed: InstalledPlugin[];
  openSetup: (id: string) => void;
};

function description(item: Service | PlannedService) {
  return "manifest" in item ? item.manifest : item;
}

function originLabel(t: Translate, item: Service | PlannedService) {
  if ("preinstalled" in item) return t("Included with StreamerAI");
  if ("reserved" in item) return t("StreamerAI catalog");
  return item.repo === "official" ? t("StreamerAI catalog") : item.repo;
}

function Reservation({
  item,
  busy,
  perform,
}: PluginControls & { item: PlannedService }) {
  const t = useTranslation();
  const [confirming, setConfirming] = useState(false);
  const { id, name, reserved, released } = item;
  if (reserved)
    return (
      <>
        <p>
          <AdminStatus tone="success">{t("Reserved")}</AdminStatus>{" "}
          {released
            ? t(
                "Released. We’ll try installing it again at the next catalog check.",
              )
            : t("We’ll install this service when it’s released.")}
        </p>
        <div className="integration-block__actions">
          <button
            type="button"
            disabled={busy}
            onClick={() => void perform({ action: "cancel-reservation", id })}
          >
            <AdminIcon name="close" />
            {t("Cancel reservation")}
          </button>
        </div>
      </>
    );
  if (!confirming)
    return (
      <div className="integration-block__actions">
        <button
          type="button"
          disabled={busy}
          onClick={() => setConfirming(true)}
        >
          <AdminIcon name="reserve" />
          {t("Reserve")}
        </button>
      </div>
    );
  return (
    <div
      className="plugin-review"
      role="group"
      aria-label={t("Reserve") + " " + name}
    >
      <strong>{t("Reserve for the whole household?")}</strong>
      <p>
        {t(
          "While you have a reservation, StreamerAI checks the official catalog every 15 minutes. It installs the first release as soon as it finds it. You can cancel any time before then.",
        )}
      </p>
      <p>
        {t(
          "If a service needs network access, it stays off until you review its permissions and choose Enable in Installed.",
        )}
      </p>
      <div className="integration-block__actions">
        <button
          type="button"
          disabled={busy}
          className="plugin-confirm"
          onClick={async () => {
            if (await perform({ action: "reserve", id })) setConfirming(false);
          }}
        >
          <AdminIcon name="check" />
          {t("Confirm reservation")}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => setConfirming(false)}
        >
          <AdminIcon name="close" />
          {t("Cancel")}
        </button>
      </div>
    </div>
  );
}

function PlannedCard({
  item,
  canReserve,
  busy,
  perform,
}: PluginControls & {
  item: PlannedService;
  canReserve: boolean;
}) {
  const t = useTranslation();
  return (
    <article className="integration-block plugin-card" aria-label={item.name}>
      <div className="integration-block__top">
        <div className="integration-block__identity">
          <SourceIcon providerId={item.id} />
          <div>
            <h4>{item.name}</h4>
            <span className="integration-block__status">
              {t(categories[item.category])}
            </span>
          </div>
        </div>
        <AdminStatus tone="official">{t("Official")}</AdminStatus>
      </div>
      {!item.released && (
        <p>
          <AdminStatus tone="warning">{t("Planned")}</AdminStatus>{" "}
          {t("In development by StreamerAI")}
        </p>
      )}
      <p>{item.description}</p>
      <Reservation
        item={item}
        busy={busy || (!item.reserved && !canReserve)}
        perform={perform}
      />
    </article>
  );
}

function Introduction({
  item,
  previous,
}: {
  item: Service;
  previous?: string;
}) {
  const t = useTranslation();
  const {
    id,
    name,
    category,
    version,
    author,
    description: summary,
  } = "manifest" in item ? item.manifest : item;
  const publisher = publisherName(item);
  return (
    <>
      <div className="integration-block__top">
        <div className="integration-block__identity">
          <SourceIcon providerId={id} />
          <div>
            <h4>
              <bdi>{name}</bdi>
            </h4>
            <span className="integration-block__status">
              {t(categories[category])} · {previous && <>{previous} → </>}
              {version}
            </span>
          </div>
        </div>
        <AdminStatus tone={publisher === "Official" ? "official" : "neutral"}>
          {t(publisher)}
        </AdminStatus>
      </div>
      <p>
        {t("By")} <bdi>{author}</bdi> · <bdi>{originLabel(t, item)}</bdi>
      </p>
      <p>
        <bdi>{summary}</bdi>
      </p>
    </>
  );
}

function UninstallWarning() {
  const t = useTranslation();
  return (
    <AdminNote tone="warning">
      {t(
        "This will disconnect every profile and delete the saved sign-in details for this service. If you reinstall it, you’ll need to sign in again.",
      )}
    </AdminNote>
  );
}

export function BundledCard({
  inline,
  item,
  busy,
  perform,
  openSetup,
}: PluginControls & {
  item: BundledService;
  inline?: boolean;
  openSetup: (id: string) => void;
}) {
  const t = useTranslation();
  const [confirming, setConfirming] = useState(false);
  const { name, id, version, installed, connected, preinstalled } = item;
  const label = installed ? t("Uninstall") : t("Install");
  const confirm = async () => {
    if (
      await perform({
        action: installed ? "uninstall-bundled" : "install-bundled",
        id,
        version,
      })
    )
      setConfirming(false);
  };
  const Frame = inline ? "div" : "article";
  return (
    <Frame
      className={
        inline ? "service-management" : "integration-block plugin-card"
      }
      aria-label={inline ? undefined : name}
    >
      {!inline && <Introduction item={item} />}
      {!inline && installed && (
        <p>
          <AdminStatus tone={connected ? "success" : "neutral"}>
            {preinstalled ? t("Preinstalled") : t("Installed")}
            {connected && " · " + t("Connected")}
          </AdminStatus>
        </p>
      )}
      {confirming ? (
        <div
          className="plugin-review"
          role="group"
          aria-label={label + " " + name}
        >
          <strong>
            {label} {t("for the whole household?")}
          </strong>
          <code>
            {id} · {version}
          </code>
          {installed ? (
            <UninstallWarning />
          ) : (
            <p>
              {t("Setup opens next. You can connect the service when ready.")}
            </p>
          )}
          <div className="integration-block__actions">
            <button
              type="button"
              className="plugin-confirm"
              disabled={busy}
              onClick={() => void confirm()}
            >
              <AdminIcon name={installed ? "trash" : "check"} />
              {t("Confirm")} {label.toLowerCase()}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirming(false)}
            >
              <AdminIcon name="close" />
              {t("Cancel")}
            </button>
          </div>
        </div>
      ) : (
        <div className="integration-block__actions">
          {!inline && installed && (
            <button type="button" disabled={busy} onClick={() => openSetup(id)}>
              <AdminIcon name="settings" />
              {connected ? t("Settings") : t("Set up")}
            </button>
          )}
          {!preinstalled && (
            <button
              type="button"
              disabled={busy}
              className={installed ? "integration-block__remove" : undefined}
              onClick={() => setConfirming(true)}
            >
              <AdminIcon name={installed ? "trash" : "install"} />
              {label}
            </button>
          )}
        </div>
      )}
    </Frame>
  );
}

function Permissions({
  item,
  origins,
}: {
  item: PluginOffer;
  origins: string[];
}) {
  const t = useTranslation();
  if (isAccountService(item))
    return (
      <AdminNote tone="warning">
        {t("StreamerAI uses the")} {item.manifest.name}{" "}
        {t("API to sign in, send searches and stream selected files.")}
        {item.manifest.id === "webshare" &&
          " " +
            t(
              "Webshare supports downloads. Install Webshare Subtitles separately for subtitle lookup.",
            )}
        {origins.map((origin) => (
          <code key={origin}>{origin}</code>
        ))}
        {item.legacyConnected && (
          <p>
            {t("Installing this version keeps existing profile connections.")}
          </p>
        )}
        <p>{t("Manage account credentials in Installed.")}</p>
      </AdminNote>
    );
  if (!origins.length) return <p>{t("No network access required.")}</p>;
  return (
    <AdminNote tone="warning">
      {t(
        "This service may send your searches, selected titles, episode details and language choices to the address below. Your account credentials stay on this server.",
      )}
      {origins.map((origin) => (
        <code key={origin}>{origin}</code>
      ))}
    </AdminNote>
  );
}

type Review = "Install" | "Update" | "Uninstall" | "Roll back" | "Enable";

export function PluginCard({
  inline,
  item,
  installed,
  busy,
  perform,
  openSetup,
  reservation,
}: PluginControls & {
  item: PluginOffer | InstalledPlugin;
  inline?: boolean;
  reservation?: PlannedService;
  installed: InstalledPlugin[];
  openSetup: (id: string) => void;
}) {
  const t = useTranslation();
  const { manifest, repo, artifact } = item;
  const { id, version, name } = manifest;
  const [review, setReview] = useState<Review | null>(null);
  const local = "enabled" in item ? item : undefined;
  const status = offerStatus(item, installed);
  const previous = installed.find((entry) => entry.manifest.id === id);
  const account = isAccountService(item);
  const canSetUp =
    account && status === "Installed" && previous?.enabled && !previous.revoked;
  const identity = { id, version, sha256: artifact.sha256 };
  const confirm = async () => {
    if (!review) return;
    let action: PluginAction;
    if (review === "Install" || review === "Update") {
      action = { action: "install", repo, ...identity };
    } else if (review === "Roll back") {
      if (!local?.rollbackVersion) return;
      action = {
        action: "rollback",
        rollbackVersion: local.rollbackVersion,
        ...identity,
      };
    } else {
      action = {
        action: review === "Enable" ? "enable" : "uninstall",
        ...identity,
      };
    }
    if (await perform(action)) setReview(null);
  };
  const Frame = inline ? "div" : "article";
  return (
    <Frame
      className={
        inline ? "service-management" : "integration-block plugin-card"
      }
      aria-label={inline ? undefined : name}
    >
      {!inline && (
        <Introduction
          item={item}
          previous={
            status === "Update" ? previous?.manifest.version : undefined
          }
        />
      )}
      {status === "Update" && (
        <p>
          <AdminStatus tone="success">{t("Update available")}</AdminStatus>
        </p>
      )}
      {reservation && (
        <Reservation item={reservation} busy={busy} perform={perform} />
      )}
      {manifest.category === "media" && !account && (
        <p>
          {t(
            "Direct streaming from external media add-ons is not available yet.",
          )}
        </p>
      )}
      {local && (
        <p>
          <AdminStatus
            tone={
              local.revoked ? "danger" : local.enabled ? "success" : "neutral"
            }
          >
            {local.revoked
              ? t("Withdrawn")
              : local.enabled
                ? t("Enabled")
                : t("Disabled")}
          </AdminStatus>
        </p>
      )}
      {review ? (
        <div
          className="plugin-review"
          role="group"
          aria-label={t(review) + " " + name}
        >
          <strong>
            {t(review)} {t("for the whole household?")}
          </strong>
          <code>
            {repo} / {id} ·{" "}
            {review === "Roll back" ? local?.rollbackVersion : version}
          </code>
          {review === "Uninstall" ? (
            account ? (
              <UninstallWarning />
            ) : (
              <p>{t("This service will be removed for every profile.")}</p>
            )
          ) : (
            <Permissions
              item={item}
              origins={
                review === "Roll back" && local
                  ? local.rollbackOrigins
                  : manifest.permissions.origins
              }
            />
          )}
          {(review === "Install" || review === "Update") && (
            <details>
              <summary>{t("Package details")}</summary>
              <p>
                {artifact.bytes.toLocaleString(t.locale)} {t("bytes")}
              </p>
              <code>{artifact.url}</code>
              <p>SHA-256</p>
              <code>{artifact.sha256}</code>
            </details>
          )}
          <div className="integration-block__actions">
            <button
              type="button"
              className="plugin-confirm"
              disabled={busy}
              onClick={() => void confirm()}
            >
              <AdminIcon name={review === "Uninstall" ? "trash" : "check"} />
              {t("Confirm")} {t(review).toLowerCase()}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setReview(null)}
            >
              <AdminIcon name="close" />
              {t("Cancel")}
            </button>
          </div>
        </div>
      ) : (
        <div className="integration-block__actions">
          {!inline && canSetUp && (
            <button type="button" disabled={busy} onClick={() => openSetup(id)}>
              <AdminIcon name="settings" />
              {t("Connection settings")}
            </button>
          )}
          {local ? (
            <>
              {!local.revoked &&
                (local.enabled ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void perform({ action: "disable", ...identity })
                    }
                  >
                    <AdminIcon name="pause" />
                    {t("Disable")}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setReview("Enable")}
                  >
                    <AdminIcon name="power" />
                    {t("Enable")}
                  </button>
                ))}
              {local.rollbackVersion && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setReview("Roll back")}
                >
                  <AdminIcon name="backups" />
                  {t("Roll back")}
                </button>
              )}
              <button
                type="button"
                className="integration-block__remove"
                disabled={busy}
                onClick={() => setReview("Uninstall")}
              >
                <AdminIcon name="trash" />
                {t("Uninstall")}
              </button>
            </>
          ) : status === "Install" || status === "Update" ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => setReview(status)}
            >
              <AdminIcon name={status === "Install" ? "download" : "updates"} />
              {t(status)}
            </button>
          ) : (
            <AdminStatus>{t(status)}</AdminStatus>
          )}
        </div>
      )}
    </Frame>
  );
}

export function PluginCards({ items, reservations, ...props }: CardListProps) {
  return (
    <div className="integration-group__cards">
      {items.map((item) =>
        "reserved" in item ? (
          <PlannedCard key={"planned/" + item.id} item={item} {...props} />
        ) : "preinstalled" in item ? (
          <BundledCard
            key={[item.id, item.version, item.installed, item.connected].join(
              "/",
            )}
            item={item}
            {...props}
          />
        ) : (
          <PluginCard
            reservation={reservations?.find(
              (plan) =>
                plan.released &&
                plan.reserved &&
                isOfficialRelease(item, plan.id),
            )}
            key={[item.repo, item.manifest.id, item.artifact.sha256].join("/")}
            item={item}
            {...props}
          />
        ),
      )}
    </div>
  );
}

export function BrowsePlugins({
  items,
  initialCategory = "",
  ...props
}: CardListProps & { initialCategory?: string }) {
  const t = useTranslation();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState(initialCategory);
  const [publisher, setPublisher] = useState("");
  const choices = Object.entries(categories).filter(
    ([id]) =>
      initialCategory === id ||
      items.some((item) => description(item).category === id),
  );
  const activeCategory = choices.some(([id]) => id === category)
    ? category
    : "";
  const filtered = items.filter((item) => {
    const manifest = description(item);
    const source = "reserved" in item ? "Official" : publisherName(item);
    if (publisher && source !== publisher) return false;
    if (activeCategory && manifest.category !== activeCategory) return false;
    return [
      manifest.id,
      manifest.name,
      "author" in manifest ? manifest.author : "StreamerAI",
      manifest.description,
      t(source),
      "reserved" in item
        ? item.reserved
          ? t("Planned Reserved")
          : t("Planned")
        : "",
      originLabel(t, item),
    ].some((value) => value.toLowerCase().includes(query.trim().toLowerCase()));
  });
  return (
    <>
      <div className="plugin-filters">
        <input
          aria-label={t("Search services")}
          type="search"
          placeholder={t("Search services or publishers")}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <select
          aria-label={t("Category")}
          value={activeCategory}
          onChange={(event) => setCategory(event.target.value)}
        >
          <option value="">{t("All categories")}</option>
          {choices.map(([id, label]) => (
            <option value={id} key={id}>
              {t(label)}
            </option>
          ))}
        </select>
        <select
          aria-label={t("Publisher")}
          value={publisher}
          onChange={(event) => setPublisher(event.target.value)}
        >
          <option value="">{t("All publishers")}</option>
          <option value="Official">{t("Official")}</option>
          <option value="Community">{t("Community")}</option>
          <option value="Custom">{t("Custom")}</option>
        </select>
      </div>
      {filtered.length ? (
        <PluginCards items={filtered} {...props} />
      ) : (
        <p>{t("No services match your search.")}</p>
      )}
    </>
  );
}
