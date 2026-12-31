import { useTranslation } from "../../i18n";
import { Icon, type IconName } from "../Icon";
import { StatusBadge } from "./StatusBadge";

interface ReviewItem {
  title: string;
  icon: IconName;
  value: string | null | undefined;
  empty: string;
  failed?: boolean;
  edit?: () => void;
  off?: boolean;
}

export function SetupSummary({
  items,
  disabled,
  retry,
}: {
  items: ReviewItem[];
  disabled: boolean;
  retry?: () => void;
}) {
  const t = useTranslation();
  return (
    <>
      <dl className="setup-summary" aria-label={t("Setup summary")}>
        {items.map(({ title, icon, value, empty, failed, edit, off }) => {
          const checking = value === undefined && !failed;
          return (
            <div key={title}>
              <dt>
                <Icon name={icon} size={20} />
                {title}
              </dt>
              <dd>
                <StatusBadge
                  status={
                    failed
                      ? "error"
                      : checking
                        ? "working"
                        : value
                          ? "success"
                          : "idle"
                  }
                  label={
                    failed
                      ? t("Check failed")
                      : checking
                        ? undefined
                        : value
                          ? t("Ready")
                          : off
                            ? t("Off")
                            : t("Optional")
                  }
                />
                <span>
                  {failed
                    ? t("Could not load this setting.")
                    : checking
                      ? ""
                      : value || empty}
                </span>
                {edit && (
                  <button
                    className="text-button"
                    type="button"
                    disabled={disabled}
                    onClick={edit}
                    aria-label={t("Edit {0}", title)}
                  >
                    {t("Edit")}
                    <Icon name="chevronRight" size={15} />
                  </button>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
      {retry && items.some((item) => item.failed) && (
        <button
          disabled={disabled}
          className="button button--secondary setup-retry"
          type="button"
          onClick={retry}
        >
          <Icon name="updates" size={16} />
          {t("Check again")}
        </button>
      )}
    </>
  );
}
