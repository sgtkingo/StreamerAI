import { useTranslation } from "../i18n";
import { useId, useRef, useState, type FormEvent } from "react";
import {
  networkStoragePorts,
  type NetworkStorageId,
  type NetworkStorageSettings,
} from "../api/networkStorage";

export function NetworkStorageForm({
  id,
  name,
  configured,
  busy,
  onConnect,
}: {
  id: NetworkStorageId;
  name: string;
  configured: boolean;
  busy: boolean;
  onConnect: (settings: NetworkStorageSettings) => void;
}) {
  const t = useTranslation();
  const password = useRef<HTMLInputElement>(null);
  const keyHint = useId();
  const [error, setError] = useState("");
  const [allowInsecure, setAllowInsecure] = useState(false);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || (id === "ftp" && !allowInsecure)) return;
    const fields = new FormData(event.currentTarget);
    const text = (key: string) => String(fields.get(key) ?? "").trim();
    const settings: NetworkStorageSettings = {
      host: text("host"),
      port: Number(text("port")),
      path: text("path") || "/",
      username: text("username"),
      password: password.current?.value ?? "",
    };
    if (!settings.host || /[\s/@\\]/.test(settings.host))
      return setError(
        t(
          "Enter just the host name or IP address. Leave out the protocol and folder path.",
        ),
      );
    if (
      !Number.isInteger(settings.port) ||
      settings.port < 1 ||
      settings.port > 65535
    )
      return setError(t("Enter a port between 1 and 65535."));
    if (!settings.username || !settings.password)
      return setError(t("Enter the storage username and password."));
    if (
      !settings.path.startsWith("/") ||
      /[\\:]|\/\/|(?:^|\/)\.+(?:\/|$)/.test(settings.path)
    )
      return setError(
        t(
          "Enter the full path to the folder, such as /Movies. Start with a slash.",
        ),
      );
    if (id === "nas") {
      const share = text("share");
      if (!share || /[\\/:]|^\.+$/.test(share))
        return setError(t("Enter just the share name without slashes."));
      settings.share = share;
      const domain = text("domain");
      if (domain && !/^[a-z0-9._-]+$/i.test(domain))
        return setError(t("Enter a domain such as workgroup or company.lan."));
      if (domain) settings.domain = domain;
    }
    if (id === "sftp") {
      const key = text("hostKey");
      if (
        !/^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(?:256|384|521)) [A-Za-z0-9+/]{40,}={0,2}$/.test(
          key,
        )
      )
        return setError(
          t("Paste the complete SSH host public key without a comment."),
        );
      settings.hostKey = key;
    }
    if (id === "ftp") settings.allowInsecure = true;
    setError("");
    if (password.current) password.current.value = "";
    onConnect(settings);
  }

  return (
    <form
      className="integration-block__form network-storage"
      aria-label={name + " connection"}
      method="post"
      onSubmit={submit}
      onInput={() => setError("")}
      autoComplete="off"
    >
      <p className="integration-block__hint">
        {t("All profiles on this account share this connection.")}
        {configured &&
          t(
            "To replace this connection, enter the address and sign-in details again.",
          )}
        {id === "ftps" && " " + t("FTPS uses explicit TLS.")}
        {id === "nas" && " " + t("NAS connects over SMB.")}
      </p>
      <div className="network-storage__server">
        <label className="field">
          <span>{t("Host")}</span>
          <input
            name="host"
            placeholder="storage.lan"
            maxLength={253}
            spellCheck={false}
            required
            disabled={busy}
          />
        </label>
        <label className="field">
          <span>{t("Port")}</span>
          <input
            type="number"
            name="port"
            min="1"
            max="65535"
            defaultValue={networkStoragePorts[id]}
            required
            disabled={busy}
          />
        </label>
      </div>
      {id === "nas" && (
        <>
          <label className="field">
            <span>{t("Share name")}</span>
            <input
              name="share"
              maxLength={255}
              placeholder={t("Media")}
              spellCheck={false}
              required
              disabled={busy}
            />
          </label>
          <label className="field">
            <span>{t("Domain (optional)")}</span>
            <input
              name="domain"
              maxLength={255}
              spellCheck={false}
              disabled={busy}
            />
          </label>
        </>
      )}
      <label className="field">
        <span>{t("Folder path")}</span>
        <input
          name="path"
          defaultValue="/"
          maxLength={1024}
          spellCheck={false}
          disabled={busy}
        />
      </label>
      {id === "sftp" && (
        <>
          <label className="field">
            <span>{t("SSH host public key")}</span>
            <input
              name="hostKey"
              placeholder={t("ssh-ed25519 AAAA…")}
              maxLength={4096}
              spellCheck={false}
              aria-describedby={keyHint}
              required
              disabled={busy}
            />
          </label>
          <small id={keyHint} className="integration-block__hint">
            {t(
              "Check the key with your server administrator first. Paste the full Ed25519, RSA or ECDSA public key and leave out the comment at the end.",
            )}
          </small>
        </>
      )}
      <label className="field">
        <span>{t("Username")}</span>
        <input
          name="username"
          maxLength={254}
          required
          disabled={busy}
          spellCheck={false}
        />
      </label>
      <label className="field">
        <span>{t("Password")}</span>
        <input
          type="password"
          ref={password}
          maxLength={1024}
          required
          disabled={busy}
        />
      </label>
      {id === "ftp" && (
        <label className="network-storage__warning">
          <input
            type="checkbox"
            checked={allowInsecure}
            onChange={(event) => setAllowInsecure(event.target.checked)}
            required
            disabled={busy}
          />
          {t(
            "I understand that FTP sends the username, password and files without encryption.",
          )}
        </label>
      )}
      {error && <span role="alert">{error}</span>}
      <button
        className="button button--secondary"
        type="submit"
        disabled={busy || (id === "ftp" && !allowInsecure)}
      >
        {busy
          ? t("Checking…")
          : (configured ? t("Reconnect") + " " : t("Connect") + " ") + name}
      </button>
    </form>
  );
}
