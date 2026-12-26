import { useEffect, useRef, useState } from "react";
import {
  SearchDepthSchema,
  type SearchDepth,
  type DiscoveryPlan,
  type DiscoveryRequest,
} from "@streamer-ai/contracts";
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
    top: ["Rychle", "Vyberu až tři favority a ověřím, kde si je můžeš pustit."],
    balanced: ["Vyváženě", "Porovnám víc tipů a ověřím, jak dobře ti sedí."],
    deep: [
      "Co nejhlouběji",
      "Prověřím i méně známé tituly a víc zdrojů. Potrvá to déle.",
    ],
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
      "Quick search",
      "I’ll pick up to three favorites and check where to watch them.",
    ],
    balanced: [
      "Balanced",
      "I’ll compare more suggestions against your preferences.",
    ],
    deep: [
      "Deep search",
      "I’ll check lesser-known titles and more sources. This takes longer.",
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
    top: ["Schnell", "Ich prüfe, wo du bis zu drei Favoriten ansehen kannst."],
    balanced: [
      "Ausgewogen",
      "Ich vergleiche mehr Vorschläge mit deinen Wünschen.",
    ],
    deep: [
      "So gründlich wie möglich",
      "Ich prüfe auch weniger bekannte Titel und mehr Quellen. Das dauert länger.",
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
  balanced: "M3 7h5m4 0h9M3 17h9m4 0h5M8 4h4v6H8zM12 14h4v6h-4z",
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

type Option = SearchDepth | "movie" | "series" | "any";
function choice(option: Option, depth: SearchDepth): SearchChoice {
  if (option === "any") return { searchDepth: depth };
  if (option === "movie" || option === "series")
    return { searchKind: option, searchDepth: depth };
  return { searchDepth: option };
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
  const depths = SearchDepthSchema.options;
  const options: Option[] =
    plan.question === "depth" ? depths : ["movie", "series", "any"];
  const [depth, setDepth] = useState<SearchDepth>(
    plan.question === "format"
      ? (plan.recommendedDepth ?? "balanced")
      : plan.recommended,
  );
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
  }, [depth, hidden, paused]);

  useEffect(() => {
    if (!hidden && !paused && remaining === 0)
      answer(choice(plan.recommended, depth));
  }, [answer, depth, hidden, paused, plan.recommended, remaining]);

  return (
    <section
      className="discovery-question"
      aria-labelledby="question-title"
      onKeyDown={(event) => {
        if (event.key === "Tab") setPaused(true);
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
      {plan.question === "format" && (
        <fieldset className="discovery-question__depth">
          <legend>{text.depth}</legend>
          {depths.map((level) => (
            <button
              type="button"
              key={level}
              aria-pressed={depth === level}
              title={text[level][1]}
              onClick={() => {
                setDepth(level);
                setRemaining(seconds);
              }}
            >
              {text[level][0]}
            </button>
          ))}
        </fieldset>
      )}
      <div className="discovery-question__options">
        {options.map((option) => (
          <button
            type="button"
            className="discovery-choice"
            key={option}
            data-recommended={option === plan.recommended}
            onClick={() => answer(choice(option, depth))}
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
              <span className="discovery-question__auto">{text.auto}</span>{" "}
              <strong>
                {text[plan.recommended][0]}
                {plan.question === "format" && " · " + text[depth][0]}
              </strong>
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
