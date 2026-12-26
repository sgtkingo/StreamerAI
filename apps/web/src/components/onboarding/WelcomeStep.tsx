import { useTranslation } from "../../i18n";
import { EncryptedRecovery } from "../EncryptedRecovery";
import { Icon } from "../Icon";

export function WelcomeStep({
  allowRestore = false,
  onRestored,
}: {
  allowRestore?: boolean;
  onRestored?: () => void | Promise<void>;
}) {
  const t = useTranslation();
  return (
    <div className="step-copy step-copy--welcome">
      <p className="eyebrow">{t("Private by design")}</p>
      <h1 tabIndex={-1}>
        {t("Your cinema.")}
        <br />
        {t("On your terms.")}
      </h1>
      <p className="step-lead">
        {t(
          "StreamerAI brings conversational discovery, your Library and a private AI curator together on your home server.",
        )}
      </p>
      <div className="trust-note">
        <span className="trust-icon" aria-hidden="true">
          <Icon name="household" size={22} />
        </span>
        <div>
          <strong>{t("Your viewing data stays at home.")}</strong>
          <p>
            {t(
              "Your profile and history are stored by your configured home server. Provider credentials are never saved in this browser.",
            )}
          </p>
        </div>
      </div>
      {allowRestore && (
        <details className="trust-note welcome-restore">
          <summary>
            {t("Restore an encrypted household instead of starting over")}
          </summary>
          <EncryptedRecovery
            restoreOnly
            clientMasterPinDialog
            onRestored={onRestored}
          />
        </details>
      )}
    </div>
  );
}
