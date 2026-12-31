import { useTranslation } from "../../i18n";
import { Icon } from "../Icon";

export function SetupProgress({
  steps,
  step,
  title,
  note,
  disabled,
  onSelect,
  profileOnly = false,
}: {
  steps: readonly string[];
  step: number;
  title: string;
  note: string;
  disabled: boolean;
  onSelect: (step: number) => void;
  profileOnly?: boolean;
}) {
  const t = useTranslation();
  const visible = steps
    .map((label, index) => ({ label, index }))
    .filter(({ index }) => !profileOnly || (index !== 2 && index !== 3));
  const position = visible.findIndex((item) => item.index === step) + 1;
  return (
    <aside className="progress-panel">
      <p className="eyebrow">{title}</p>
      <div className="setup-position">
        <span>{t("Step {0} of {1}", position, visible.length)}</span>
        <progress
          max={visible.length}
          value={position}
          aria-label={t("Setup progress")}
        />
      </div>
      <select
        className="setup-jump"
        aria-label={t("Setup progress")}
        value={step}
        disabled={disabled || step === 0}
        onChange={(event) => onSelect(Number(event.target.value))}
      >
        {visible.map(({ index, label }) => (
          <option disabled={index > step} key={label} value={index}>
            {t(label)}
          </option>
        ))}
      </select>
      <ol aria-label={t("Setup progress")}>
        {visible.map(({ index, label }, i) => (
          <li
            key={label}
            aria-current={index === step ? "step" : undefined}
            className={index === step ? "is-current" : ""}
          >
            <button
              type="button"
              disabled={disabled || index >= step}
              onClick={() => onSelect(index)}
            >
              <span aria-hidden="true">{i + 1}</span>
              {t(label)}
              {index === step && <Icon name="chevronRight" size={16} />}
            </button>
          </li>
        ))}
      </ol>
      <p className="progress-privacy">
        <Icon name="security" size={18} />
        {note}
      </p>
    </aside>
  );
}
