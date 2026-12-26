import { useEffect, useRef, useState } from "react";
import type { DiscoveryPlan, DiscoveryRequest } from "@streamer-ai/contracts";
import "./DiscoveryQuestion.css";

const seconds = 8;
type Question = Exclude<DiscoveryPlan, { question: null }>;
export type SearchChoice = Pick<DiscoveryRequest, "searchDepth" | "searchKind">;
export interface PendingQuestion {
  plan: Question;
  answer: (choice: SearchChoice) => void;
}

const copy = {
  cs: {
    depth: "Jak důkladně mám hledat?",
    format: "Na co se chceš podívat?",
    top: [
      "Nejlepší tipy",
      "Vyberu až tři favority a ověřím, kde se dají přehrát.",
    ],
    deep: ["Hledat do hloubky", "Porovnám víc možností. Může to chvíli trvat."],
    any: ["Obojí", "Vyberu podle shody s dotazem."],
    movie: ["Film", "Jen celovečerní a krátké filmy."],
    series: ["Seriál", "Včetně minisérií."],
    recommended: "Doporučuji",
    edit: "Upravit dotaz",
    pause: "Pozastavit odpočet",
    resume: "Pokračovat v odpočtu",
    auto: "Automaticky vyberu",
    paused: "Odpočet je pozastavený",
  },
  en: {
    depth: "How thoroughly should I search?",
    format: "What would you like to watch?",
    top: [
      "Top picks",
      "I’ll pick up to three favorites and check where you can watch them.",
    ],
    deep: [
      "Deep search",
      "I’ll compare more options. This may take a little longer.",
    ],
    any: ["Either", "I’ll choose the closest matches."],
    movie: ["Movies", "Feature films and shorts."],
    series: ["Series", "Including miniseries."],
    recommended: "Recommended",
    edit: "Edit request",
    pause: "Pause countdown",
    resume: "Resume countdown",
    auto: "I’ll automatically choose",
    paused: "Countdown paused",
  },
  de: {
    depth: "Wie gründlich soll ich suchen?",
    format: "Was möchtest du sehen?",
    top: [
      "Top-Tipps",
      "Ich wähle bis zu drei Favoriten und prüfe, wo du sie ansehen kannst.",
    ],
    deep: [
      "Gründlich suchen",
      "Ich vergleiche mehr Treffer. Das dauert etwas länger.",
    ],
    any: ["Beides", "Ich wähle die passendsten Treffer."],
    movie: ["Filme", "Spiel- und Kurzfilme."],
    series: ["Serien", "Auch Miniserien."],
    recommended: "Empfohlen",
    edit: "Anfrage ändern",
    pause: "Countdown anhalten",
    resume: "Countdown fortsetzen",
    auto: "Automatisch gewählt wird",
    paused: "Countdown angehalten",
  },
} as const;

const icons = {
  top: "M13 2 4 14h7l-1 8 10-13h-8z",
  deep: "M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0m-2 5 6 6M7 10h6m-3-3v6",
  movie: "M3 5h18v14H3z M3 9h18M8 5l-3 4m9-4-3 4m9-4-3 4",
  series: "M3 7h18v13H3z M8 3l4 4 4-4M10 11v5l5-2.5z",
  any: "M3 5h8v6H3zM15 5h6v6h-6zM3 15h6v5H3zM13 15h8v5h-8z",
  pause: "M8 5v14m8-14v14",
  resume: "M7 4v16l12-8z",
};
function Icon({ name }: { name: keyof typeof icons }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={icons[name]} />
    </svg>
  );
}

type Option = "top" | "deep" | "movie" | "series" | "any";
function choice(option: Option): SearchChoice {
  if (option === "any") return {};
  return option === "top" || option === "deep"
    ? { searchDepth: option }
    : { searchKind: option };
}

export function DiscoveryQuestion({
  pending,
  locale,
  onEdit,
}: {
  pending: PendingQuestion;
  locale: string;
  onEdit: () => void;
}) {
  const { plan, answer } = pending;
  const text = copy[locale === "cs" || locale === "de" ? locale : "en"];
  const options: Option[] =
    plan.question === "depth" ? ["top", "deep"] : ["movie", "series", "any"];
  const [remaining, setRemaining] = useState(seconds);
  const [paused, setPaused] = useState(false);
  const [hidden, setHidden] = useState(document.hidden);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.parentElement?.scrollIntoView?.({ block: "nearest" });
    const update = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);

  useEffect(() => {
    if (hidden || paused) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) setRemaining((current) => Math.max(0, current - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [hidden, paused]);

  useEffect(() => {
    if (!hidden && !paused && remaining === 0) answer(choice(plan.recommended));
  }, [answer, hidden, paused, plan.recommended, remaining]);

  return (
    <section
      className="discovery-question"
      aria-labelledby="question-title"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          onEdit();
        }
      }}
    >
      <h2 id="question-title" tabIndex={-1} ref={heading}>
        <span aria-hidden="true">✦</span>
        {text[plan.question]}
      </h2>
      <div className="discovery-question__options">
        {options.map((option) => (
          <button
            type="button"
            className="discovery-choice"
            key={option}
            data-recommended={option === plan.recommended}
            onClick={() => answer(choice(option))}
          >
            <Icon name={option} />
            <span className="discovery-choice__name">{text[option][0]}</span>
            {option === plan.recommended && (
              <span className="discovery-choice__tag">{text.recommended}</span>
            )}
            <span className="discovery-choice__description">
              {text[option][1]}
            </span>
          </button>
        ))}
      </div>
      <div className="discovery-question__footer">
        <button
          type="button"
          className="discovery-question__pause"
          aria-label={paused ? text.resume : text.pause}
          title={paused ? text.resume : text.pause}
          onClick={() => setPaused((v) => !v)}
        >
          <Icon name={paused ? "resume" : "pause"} />
        </button>
        <span>
          {paused ? (
            text.paused
          ) : (
            <>
              {text.auto} <strong>{text[plan.recommended][0]}</strong>
            </>
          )}{" "}
          · <time>{remaining} s</time>
        </span>
        <button
          type="button"
          className="discovery-question__edit"
          onClick={onEdit}
        >
          {text.edit}
        </button>
      </div>
      <div className="discovery-question__progress" aria-hidden="true">
        <span style={{ transform: "scaleX(" + remaining / seconds + ")" }} />
      </div>
    </section>
  );
}
