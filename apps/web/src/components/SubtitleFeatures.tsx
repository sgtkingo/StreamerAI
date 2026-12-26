import { useTranslation } from "../i18n";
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
  const t = useTranslation();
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
        <AdminHelp label={t("About") + " " + title}>{help}</AdminHelp>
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
  const t = useTranslation();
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
      setError(t("Choose a UTF-8 CSV file up to 64 KB."));
      return;
    }
    const reader = new FileReader();
    setReading(true);
    reader.onloadend = () => {
      setReading(false);
      if (typeof reader.result !== "string" || reader.error) {
        setError(t("Couldn’t read this file. Try another CSV."));
        return;
      }
      try {
        const rows = parseSubtitleDictionary(reader.result);
        change({ dictionary: rows, customDictionary: true });
      } catch (reason) {
        setError(
          reason instanceof Error
            ? reason.message
            : t("Check your CSV and try again."),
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
        aria-label={t("Dictionary CSV file")}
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
          {dictionary ? t("Replace CSV") : t("Upload CSV")}
        </button>
        <a
          href={csvLink(SUBTITLE_DICTIONARY_TEMPLATE)}
          download="subtitle-dictionary-example.csv"
        >
          <AdminIcon name="download" />
          {t("Example CSV")}
        </a>
        {dictionary && (
          <>
            <a
              href={csvLink(subtitleDictionaryCsv(dictionary))}
              download="subtitle-dictionary.csv"
            >
              <AdminIcon name="download" />
              {t("Download CSV")}
            </a>
            <button
              type="button"
              className="text-button"
              onClick={() => {
                setError("");
                change({ dictionary: null, customDictionary: false });
              }}
            >
              {t("Remove")}
            </button>
          </>
        )}
      </div>
      {error && <div role="alert">{error}</div>}
      {dictionary && (
        <details>
          <summary>
            {dictionary.length} {t.unit(dictionary.length, "term")}{" "}
            {t("· Preview")}
          </summary>
          <div className="subtitle-dictionary__preview">
            {dictionary.map((row) => (
              <div key={[row.from, row.to, row.tmdbId, row.source].join("/")}>
                <small>
                  {row.from} → {row.to}
                  {row.tmdbId
                    ? " · TMDB " + row.tmdbId
                    : " " + t("· All titles")}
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
          {t("Saving will remove your dictionary. Choose Discard to keep it.")}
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
  const t = useTranslation();
  return (
    <fieldset disabled={busy}>
      <legend>{t("Features and dictionaries")}</legend>
      <div className="subtitle-features">
        {draft.engine === "agent" && (
          <Feature
            title={t("Ask before paid translations")}
            description={t(
              "Ask for confirmation before sending subtitles to an agent that may charge for translation.",
            )}
            help={t(
              "This also applies in Auto mode and when the cost is unknown. If you turn it off, the agent can translate all subtitles without asking.",
            )}
            checked={draft.confirmPaidTranslation ?? true}
            onChange={(confirmPaidTranslation) =>
              change({ confirmPaidTranslation })
            }
          />
        )}
        <Feature
          title={t("Use title context")}
          description={t(
            "Help the translator understand what you’re watching.",
          )}
          help={t(
            "Share the title, year, synopsis and episode with the translator when available. It remembers names during playback.",
          )}
          checked={useContext}
          onChange={(titleContext) => change({ titleContext })}
        />
        <Feature
          title={t("Look up names on Wikipedia")}
          description={t("Check how names are translated in other languages.")}
          help={t(
            "Requires title context and Wikipedia in Harness. Only the title, year and language codes go to Wikipedia. Your dialogue stays out of the lookup.",
          )}
          disabled={!useContext}
          checked={useContext && !!draft.wikipedia}
          onChange={(wikipedia) => change({ wikipedia })}
        />
        {api.getMovieGlossary && (
          <Feature
            title={t("Offline movie glossary")}
            description={t(
              "Use familiar names for characters, places and objects when a glossary is available.",
            )}
            help={t(
              "Requires title context. StreamerAI automatically matches the subtitle language, translation language, movie or series ID and release year. Browse the included glossaries below. They update with the app.",
            )}
            disabled={!useContext}
            checked={useContext && (draft.movieGlossary ?? true)}
            onChange={(movieGlossary) => change({ movieGlossary })}
          >
            <MovieGlossaryPanel load={api.getMovieGlossary} />
          </Feature>
        )}
        <Feature
          title={t("My dictionary")}
          description={t(
            "Give your translations priority for all titles or a specific movie.",
          )}
          help={t(
            "Upload one UTF-8 CSV with up to 500 terms (64 KB). Leave tmdb_id empty for all titles. Your translator receives only matching terms. Replacing the file takes effect when you save.",
          )}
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
