import { useTranslation } from "../i18n";
import { useState } from "react";
import { safeErrorMessage } from "../api/client";
import { DigitSlotsInput } from "./DigitSlotsInput";
import { UpdateSaveError, useUpdateSave, useUpdatePending } from "./updateSave";

export function MasterPinSetup({
  onSave,
  title: titleOverride,
  description,
}: {
  onSave: (pin: string) => Promise<void>;
  title?: string;
  description?: string;
}) {
  const t = useTranslation();
  const title = titleOverride ?? t("Choose your Master PIN");

  const [pin, setPin] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  useUpdatePending(pending);
  const save = async () => {
    if (pending || !/^\d{8}$/.test(pin) || pin !== confirmation)
      throw new UpdateSaveError(
        t("Enter the same 8 digits in both Master PIN fields."),
      );
    setPending(true);
    setError("");
    try {
      await onSave(pin);
      setPin("");
      setConfirmation("");
    } catch (reason) {
      setError(safeErrorMessage(reason));
      throw reason;
    } finally {
      setPending(false);
    }
  };
  useUpdateSave(Boolean(pin || confirmation), save);
  return (
    <section className="account-login__card">
      <p className="eyebrow">{t("Account security")}</p>
      <h1>{title}</h1>
      <p>
        {description ?? (
          <>
            {t(
              "Choose 8 digits to unlock any profile and encrypt local backups. Keep this PIN somewhere safe. You’ll need it to change the PIN, and we can’t recover it for a local account.",
            )}
          </>
        )}
      </p>
      <form
        className="form-stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (pending || !/^\d{8}$/.test(pin) || pin !== confirmation) return;
          void save().catch(() => undefined);
        }}
      >
        <DigitSlotsInput
          label={t("Master PIN (8 digits)")}
          value={pin}
          onChange={setPin}
          autoComplete="new-password"
          disabled={pending}
        />
        <DigitSlotsInput
          label={t("Confirm Master PIN")}
          value={confirmation}
          onChange={setConfirmation}
          autoComplete="new-password"
          disabled={pending}
        />
        {confirmation && confirmation !== pin && (
          <p className="settings-note">{t("The PINs must match.")}</p>
        )}
        {error && <p role="alert">{error}</p>}
        <button
          className="button button--primary"
          type="submit"
          disabled={pending || !/^\d{8}$/.test(pin) || pin !== confirmation}
        >
          {pending ? t("Saving…") : t("Save Master PIN")}
        </button>
      </form>
    </section>
  );
}
