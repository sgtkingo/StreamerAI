import type { AppearancePreferences } from "@streamer-ai/contracts";
import { useId } from "react";
import { useTheme } from "./ThemeProvider";
import "./settings.css";

const labels = {
  cs: {
    title: "Optimalizace pro rychlost a plynulost",
    hint: "Vypne jen animace motivu a počasí. Vyhledávání, agent i ukazatele průběhu zůstanou animované.",
    reduced:
      "Na tomto zařízení je kvůli omezení pohybu optimalizace ve výchozím nastavení zapnutá.",
  },
  en: {
    title: "Optimize for speed and smoothness",
    hint: "Turns off weather and seasonal animations. Search, agent and progress indicators stay animated.",
    reduced:
      "Optimization is on by default because this device requests reduced motion.",
  },
  de: {
    title: "Für eine schnelle und flüssige Darstellung optimieren",
    hint: "Schaltet Wetter- und Jahreszeitenanimationen aus. Suche, Agent und Fortschrittsanzeigen bleiben animiert.",
    reduced:
      "Die Optimierung ist standardmäßig aktiv, weil dieses Gerät Bewegungen reduziert.",
  },
};

export function ThemePerformanceToggle({
  locale,
  onChange,
}: {
  locale: keyof typeof labels;
  onChange: (
    patch: Partial<AppearancePreferences>,
    allowMotion?: boolean,
  ) => void;
}) {
  const { appearance, optimizeThemePerformance, reducedMotion } = useTheme();
  const hintId = useId();
  const copy = labels[locale];
  return (
    <div className="theme-performance-option">
      <label className="theme-checkbox">
        <input
          type="checkbox"
          aria-describedby={hintId}
          checked={optimizeThemePerformance}
          onChange={(event) => {
            const optimizePerformance = event.target.checked;
            onChange(
              {
                optimizePerformance,
                // Clear the old independent switch when restoring animation.
                ...(!appearance.ambientMotion && { ambientMotion: true }),
              },
              reducedMotion ? !optimizePerformance : undefined,
            );
          }}
        />
        <span>{copy.title}</span>
      </label>
      <p className="settings-note" id={hintId}>
        {copy.hint} {reducedMotion && copy.reduced}
      </p>
    </div>
  );
}
