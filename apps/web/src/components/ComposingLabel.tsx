import { useTranslation } from "../i18n";
export function ComposingDots() {
  const t = useTranslation();
  return (
    <span
      className="composing-dots"
      role="status"
      aria-label={t("Composing")}
    />
  );
}
