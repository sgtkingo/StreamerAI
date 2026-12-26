import { useTranslation } from "../../i18n";
import type { ProfileDraft } from "../../api/client";
import { useState } from "react";
import { PinPad } from "../PinPad";
import { Icon } from "../Icon";
import { AutomaticSubtitles } from "../PlaybackLanguageFields";
import { StatusBadge } from "./StatusBadge";

interface FinishStepProps {
  profile: ProfileDraft;
  onPlaybackChange: (playback: ProfileDraft["playback"]) => void;
  services: string[];
  localAiEnabled: boolean;
  error: string;
  pinAvailable: boolean;
  pinRequested: boolean;
  onPinRequestedChange: (requested: boolean) => void;
  pin: string;
  onPinChange: (pin: string) => void;
  pinConfirmation: string;
  onPinConfirmationChange: (pin: string) => void;
  disabled: boolean;
}

export function FinishStep({
  profile,
  onPlaybackChange,
  services,
  localAiEnabled,
  error,
  pinAvailable,
  pinRequested,
  onPinRequestedChange,
  pin,
  onPinChange,
  pinConfirmation,
  onPinConfirmationChange,
  disabled,
}: FinishStepProps) {
  const t = useTranslation();
  const [confirming, setConfirming] = useState(false);
  return (
    <div className="step-copy step-copy--finish">
      <p className="eyebrow">{t("Ready for the first frame")}</p>
      <h1 tabIndex={-1}>
        {t("Welcome home")}
        {profile.name ? `, ${profile.name}` : ""}.
      </h1>
      <p className="step-lead">
        {t("Your private cinema is ready to explore.")}
      </p>

      <dl className="setup-summary">
        <div>
          <dt>{t("Profile")}</dt>
          <dd>
            {profile.name || t("Local viewer")} · {profile.locale.toUpperCase()}
          </dd>
          <StatusBadge status="success" label={t("Ready")} />
        </div>
        <div>
          <dt>{t("Services")}</dt>
          <dd>
            {services.length
              ? services.join(", ")
              : t("Connect later in Administration → Services")}
          </dd>
          <StatusBadge
            status={services.length ? "success" : "idle"}
            label={services.length ? t("Ready") : t("Optional")}
          />
        </div>
        <div>
          <dt>{t("AI agent")}</dt>
          <dd>
            {localAiEnabled ? t("Agent selected") : t("Optional for now")}
          </dd>
          <StatusBadge
            status={localAiEnabled ? "success" : "idle"}
            label={localAiEnabled ? t("Ready") : t("Optional")}
          />
        </div>
      </dl>

      <AutomaticSubtitles
        value={profile.playback}
        onChange={onPlaybackChange}
        disabled={disabled}
      />

      {pinAvailable && (
        <section className="pin-setup" aria-labelledby="setup-pin-title">
          <h2 id="setup-pin-title">{t("Protect your profile")}</h2>
          <p>{t("Keep your profile personal with a four-digit PIN.")}</p>
          <label className="pin-setup__choice">
            <input
              type="checkbox"
              checked={pinRequested}
              disabled={disabled}
              onChange={(event) => {
                onPinRequestedChange(event.target.checked);
                if (!event.target.checked) {
                  setConfirming(false);
                  onPinChange("");
                  onPinConfirmationChange("");
                }
              }}
            />
            <span>{t("Add a PIN to this profile")}</span>
          </label>
          {pinRequested && (
            <>
              <PinPad
                label={
                  confirming
                    ? t("Confirm profile PIN")
                    : t("Choose a 4-digit PIN")
                }
                value={confirming ? pinConfirmation : pin}
                disabled={disabled}
                onChange={(value) => {
                  if (confirming) onPinConfirmationChange(value);
                  else {
                    onPinChange(value);
                    if (value.length === 4) setConfirming(true);
                  }
                }}
              />
              {confirming && (
                <>
                  <p
                    className={`pin-setup__feedback${pinConfirmation.length === 4 ? (pinConfirmation === pin ? " is-success" : " is-error") : ""}`}
                    aria-live="polite"
                  >
                    {pinConfirmation.length < 4
                      ? t("Enter the same PIN again.")
                      : pinConfirmation === pin
                        ? t("PIN confirmed.")
                        : t("The PINs do not match. Try again.")}
                  </p>
                  <button
                    className="text-button"
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                      setConfirming(false);
                      onPinChange("");
                      onPinConfirmationChange("");
                    }}
                  >
                    {t("Choose a different PIN")}
                  </button>
                </>
              )}
            </>
          )}
          <p className="pin-setup__feedback">
            {t(
              "You can change or remove it later in Profile → Profile privacy.",
            )}
          </p>
        </section>
      )}
      {error && (
        <p className="inline-message inline-message--error" role="alert">
          <Icon name="error" /> {error}
        </p>
      )}
    </div>
  );
}
