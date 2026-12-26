import { useTranslation } from "../i18n";
import { useEffect, useState } from "react";
import type { AccountOverview, StreamerApi } from "../api/client";
import { safeErrorMessage } from "../api/client";
import { DigitSlotsInput } from "./DigitSlotsInput";
import { useToasts } from "./ToastProvider";
import { AdminHelp as InfoTip } from "./AdminUI";
import { AdminIcon, AdminNote, AdminStatus } from "./AdminUI";
import { UpdateSaveError, useUpdateSave, useUpdatePending } from "./updateSave";

export function AccountSecurity({
  api,
  masterPinEnabled,
}: {
  api: StreamerApi;
  masterPinEnabled?: boolean;
}) {
  const t = useTranslation();
  const [account, setAccount] = useState<AccountOverview | null>(null);
  const [changeOpen, setChangeOpen] = useState(false);
  const [currentPin, setCurrentPin] = useState("");
  const [newPin, setNewPin] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const { showToast } = useToasts();
  useUpdatePending(pending);
  const savePin = async () => {
    if (
      !api.changeMasterPin ||
      pending ||
      !/^\d{8}$/.test(currentPin) ||
      !/^\d{8}$/.test(newPin) ||
      newPin !== confirmation
    )
      throw new UpdateSaveError(
        t(
          "Enter your current Master PIN and type the new PIN twice, or close the form to keep your current PIN.",
        ),
      );
    setPending(true);
    setError("");
    try {
      await api.changeMasterPin(currentPin, newPin, confirmation);
      setCurrentPin("");
      setNewPin("");
      setConfirmation("");
      setChangeOpen(false);
      showToast(
        t("Master PIN changed. New backups will use the new PIN."),
        "success",
      );
    } catch (reason) {
      setError(safeErrorMessage(reason));
      throw reason;
    } finally {
      setPending(false);
    }
  };
  useUpdateSave(
    changeOpen && Boolean(currentPin || newPin || confirmation),
    savePin,
  );
  useEffect(() => {
    let active = true;
    const refresh = () =>
      void api
        .getAccount?.()
        .then((value) => {
          if (active) setAccount(value);
        })
        .catch((reason) => {
          if (active) setError(safeErrorMessage(reason));
        });
    refresh();
    window.addEventListener("streamer:household-changed", refresh);
    return () => {
      active = false;
      window.removeEventListener("streamer:household-changed", refresh);
    };
  }, [api]);

  return (
    <section className="profile-page__section" id="account-security">
      <p className="eyebrow">{t("Account protection")}</p>
      <div className="admin-card-heading">
        <h2>{t("Household protection")}</h2>
        {masterPinEnabled !== undefined && (
          <AdminStatus tone={masterPinEnabled ? "success" : "warning"}>
            {masterPinEnabled
              ? t("Master PIN enabled")
              : t("PIN not configured")}
          </AdminStatus>
        )}
      </div>
      <section
        className="account-security__subsection admin-subsection"
        aria-labelledby="account-master-pin-title"
      >
        <h3 id="account-master-pin-title">
          <AdminIcon name="lock" />
          {t("Master PIN")}{" "}
          <InfoTip label={t("What your Master PIN protects")}>
            {t(
              "Your 8-digit Master PIN opens household administration, unlocks any profile and encrypts backup files. You can set a separate PIN for each person in Profiles.",
            )}
          </InfoTip>
        </h3>
        <p>
          {t(
            "Your 8-digit Master PIN unlocks any profile and encrypts household backups.",
          )}
        </p>
        <AdminNote>
          {t("Changing the PIN protects")} <strong>{t("new backups")}</strong>
          {t(". Older backups still require the PIN that protected them.")}{" "}
        </AdminNote>
        {api.changeMasterPin && (
          <>
            <div className="deployment-actions">
              <button
                className="button button--secondary"
                type="button"
                aria-expanded={changeOpen}
                onClick={() => {
                  if (changeOpen) {
                    setCurrentPin("");
                    setNewPin("");
                    setConfirmation("");
                  }
                  setChangeOpen((open) => !open);
                  setError("");
                }}
              >
                <AdminIcon name="lock" />
                {t("Change Master PIN")}
              </button>
              {account?.account.cloudLinked && account.manageUrl && (
                <span>
                  <a href="/admin/recover">{t("Forgot PIN?")}</a>{" "}
                  <InfoTip label={t("How to recover your Master PIN")}>
                    {t(
                      "Sign in to this household’s cloud account to reset the Master PIN on this server. You’ll still need the original PIN to open older backups.",
                    )}
                  </InfoTip>
                </span>
              )}
            </div>
            {changeOpen && (
              <form
                className="form-stack admin-pin-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (
                    pending ||
                    !/^\d{8}$/.test(currentPin) ||
                    !/^\d{8}$/.test(newPin) ||
                    newPin !== confirmation
                  )
                    return;
                  void savePin().catch(() => undefined);
                }}
              >
                <DigitSlotsInput
                  label={t("Current Master PIN")}
                  value={currentPin}
                  onChange={setCurrentPin}
                  disabled={pending}
                />
                <DigitSlotsInput
                  label={t("New Master PIN")}
                  value={newPin}
                  onChange={setNewPin}
                  disabled={pending}
                />
                <DigitSlotsInput
                  label={t("Confirm new Master PIN")}
                  value={confirmation}
                  onChange={setConfirmation}
                  disabled={pending}
                />
                {confirmation.length === 8 && confirmation !== newPin && (
                  <p className="profile-pin-match profile-pin-match--mismatch">
                    {t("The PINs do not match.")}
                  </p>
                )}
                <button
                  className="button button--primary"
                  type="submit"
                  disabled={
                    pending ||
                    !/^\d{8}$/.test(currentPin) ||
                    !/^\d{8}$/.test(newPin) ||
                    confirmation !== newPin
                  }
                >
                  {pending ? t("Saving PIN…") : t("Save Master PIN")}
                </button>
              </form>
            )}
          </>
        )}
        {account?.account.cloudLinked === false && (
          <div className="admin-note admin-note--warning">
            <AdminIcon name="security" />
            <p>
              {t(
                "Keep your Master PIN somewhere safe. We can’t recover it for a local account.",
              )}
            </p>
          </div>
        )}
        {error && (
          <p className="account-inline-error" role="alert">
            {error}
          </p>
        )}
      </section>
    </section>
  );
}
