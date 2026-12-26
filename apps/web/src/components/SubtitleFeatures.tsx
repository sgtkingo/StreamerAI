import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  MAX_SUBTITLE_DICTIONARY_BYTES,
  SUBTITLE_DICTIONARY_TEMPLATE,
  parseSubtitleDictionary,
  subtitleDictionaryCsv,
  type SubtitleTranslationAdmin,
} from "@streamer-ai/contracts";
import type { StreamerApi } from "../api/client";
import { AdminHelp, AdminIcon } from "./AdminUI";
import { MovieGlossaryPanel } from "./MovieGlossaryPanel";

function Feature({
  title,
  description,
  help,
  checked,
  disabled,
  onChange,
  children,
}: {
  title: string;
  description: string;
  help: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  children?: ReactNode;
}) {
  const id = useId();
  return (
    <div className="subtitle-feature">
      <div className="subtitle-feature__heading">
        <label className="admin-toggle">
          <input
            id={id}
            type="checkbox"
            checked={checked}
            disabled={disabled}
            aria-label={title}
            aria-describedby={id + "-description"}
            onChange={(event) => onChange(event.target.checked)}
          />
          <strong>{title}</strong>
        </label>
        <AdminHelp label={"About " + title}>{help}</AdminHelp>
      </div>
      <div className="subtitle-feature__body">
        <label id={id + "-description"} htmlFor={id}>
          {description}
        </label>
        {children}
      </div>
    </div>
  );
}

function csvLink(csv: string) {
  return "data:text/csv;charset=utf-8,%EF%BB%BF" + encodeURIComponent(csv);
}

type Change = (patch: Partial<SubtitleTranslationAdmin>) => void;

function DictionaryUpload({
  draft,
  change,
  setReading,
}: {
  draft: SubtitleTranslationAdmin;
  change: Change;
  setReading: (value: boolean) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const dictionary = draft.dictionary;
  useEffect(() => setError(""), [draft]);
  function upload(file: File) {
    setError("");
    if (
      !/\.csv$/i.test(file.name) ||
      file.size > MAX_SUBTITLE_DICTIONARY_BYTES
    ) {
      setError("Choose a UTF-8 CSV file up to 64 KB.");
      return;
    }
    const reader = new FileReader();
    setReading(true);
    reader.onloadend = () => {
      setReading(false);
      if (typeof reader.result !== "string" || reader.error) {
        setError("Couldn’t read this file. Try another CSV.");
        return;
      }
      try {
        const rows = parseSubtitleDictionary(reader.result);
        change({ dictionary: rows, customDictionary: true });
      } catch (reason) {
        setError(
          reason instanceof Error
            ? reason.message
            : "Check your CSV and try again.",
        );
      }
    };
    reader.readAsText(file, "UTF-8");
  }
  return (
    <div className="subtitle-dictionary">
      <input
        hidden
        ref={input}
        type="file"
        accept=".csv,text/csv"
        aria-label="Dictionary CSV file"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) upload(file);
        }}
      />
      <div className="subtitle-dictionary__actions">
        <button
          className="button button--ghost"
          type="button"
          onClick={() => input.current?.click()}
        >
          {dictionary ? "Replace CSV" : "Upload CSV"}
        </button>
        <a
          href={csvLink(SUBTITLE_DICTIONARY_TEMPLATE)}
          download="subtitle-dictionary-example.csv"
        >
          <AdminIcon name="download" />
          Example CSV
        </a>
        {dictionary && (
          <>
            <a
              href={csvLink(subtitleDictionaryCsv(dictionary))}
              download="subtitle-dictionary.csv"
            >
              <AdminIcon name="download" />
              Download CSV
            </a>
            <button
              type="button"
              className="text-button"
              onClick={() => {
                setError("");
                change({ dictionary: null, customDictionary: false });
              }}
            >
              Remove
            </button>
          </>
        )}
      </div>
      {error && <div role="alert">{error}</div>}
      {dictionary && (
        <details>
          <summary>
            {dictionary.length} {dictionary.length === 1 ? "term" : "terms"} ·
            Preview
          </summary>
          <div className="subtitle-dictionary__preview">
            {dictionary.map((row) => (
              <div key={[row.from, row.to, row.tmdbId, row.source].join("/")}>
                <small>
                  {row.from} → {row.to}
                  {row.tmdbId ? " · TMDB " + row.tmdbId : " · All titles"}
                </small>
                <span lang={row.from}>{row.source}</span>{" "}
                <span aria-hidden="true">→</span>{" "}
                <span lang={row.to}>{row.target}</span>
              </div>
            ))}
          </div>
        </details>
      )}
      {dictionary === null && (
        <small role="status">
          Saving will remove your dictionary. Choose Discard to keep it.
        </small>
      )}
    </div>
  );
}

export function SubtitleFeatures({
  api,
  draft,
  useContext,
  change,
  busy,
  setReading,
}: {
  api: StreamerApi;
  draft: SubtitleTranslationAdmin;
  useContext: boolean;
  change: Change;
  busy: boolean;
  setReading: (value: boolean) => void;
}) {
  return (
    <fieldset disabled={busy}>
      <legend>Features and dictionaries</legend>
      <div className="subtitle-features">
        <Feature
          title="Use title context"
          description="Help the translator understand what you’re watching."
          help="Share the title, year, synopsis and episode with the translator when available. It remembers names during playback."
          checked={useContext}
          onChange={(titleContext) => change({ titleContext })}
        />
        <Feature
          title="Look up names on Wikipedia"
          description="Check how names are translated in other languages."
          help="Requires title context and Wikipedia in Harness. Only the title, year and language codes go to Wikipedia. Your dialogue stays out of the lookup."
          disabled={!useContext}
          checked={useContext && !!draft.wikipedia}
          onChange={(wikipedia) => change({ wikipedia })}
        />
        {api.getMovieGlossary && (
          <Feature
            title="Offline movie glossary"
            description="Use familiar names for characters, places and objects when a glossary is available."
            help="Requires title context. StreamerAI automatically matches the subtitle language, translation language, movie or series ID and release year. Browse the included glossaries below. They update with the app."
            disabled={!useContext}
            checked={useContext && (draft.movieGlossary ?? true)}
            onChange={(movieGlossary) => change({ movieGlossary })}
          >
            <MovieGlossaryPanel load={api.getMovieGlossary} />
          </Feature>
        )}
        <Feature
          title="My dictionary"
          description="Give your translations priority for all titles or a specific movie."
          help="Upload one UTF-8 CSV with up to 500 terms (64 KB). Leave tmdb_id empty for all titles. Your translator receives only matching terms. Replacing the file takes effect when you save."
          checked={!!draft.dictionary && !!draft.customDictionary}
          disabled={!draft.dictionary}
          onChange={(customDictionary) => change({ customDictionary })}
        >
          <DictionaryUpload
            draft={draft}
            change={change}
            setReading={setReading}
          />
        </Feature>
      </div>
    </fieldset>
  );
}
