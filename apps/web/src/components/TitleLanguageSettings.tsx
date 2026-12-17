import { useId, useRef, useState } from "react";
import type { TitleLanguages } from "@streamer-ai/contracts";
import { safeErrorMessage } from "../api/client";
import { MEDIA_LANGUAGES } from "./PlaybackLanguageFields";

const defaults: TitleLanguages = { audio: null, subtitles: null };
const languageName = (code: TitleLanguages["subtitles"]) =>
  code === "off"
    ? "Off"
    : (MEDIA_LANGUAGES.find(([id]) => id === code)?.[1] ?? "Profile default");

export function TitleLanguageSettings({
  series,
  saved = defaults,
  save,
}: {
  series: boolean;
  saved?: TitleLanguages;
  save: (value: TitleLanguages) => Promise<TitleLanguages>;
}) {
  const panel = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const [draft, setDraft] = useState<TitleLanguages | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const custom = saved.audio || saved.subtitles;
  function close() {
    setDraft(null);
    toggle.current?.focus();
  }
  async function apply(value: TitleLanguages) {
    setPending(true);
    setError("");
    try {
      await save(value);
      close();
    } catch (reason) {
      setError(safeErrorMessage(reason));
    } finally {
      setPending(false);
    }
  }
  return (
    <div
      className="title-languages"
      onKeyDown={(event) => {
        if (event.key === "Escape" && draft) {
          event.stopPropagation();
          if (!pending) close();
        }
      }}
    >
      <button
        ref={toggle}
        type="button"
        className="title-languages__toggle"
        aria-expanded={!!draft}
        aria-controls={panel}
        aria-disabled={pending}
        onClick={() => {
          if (pending) return;
          setError("");
          setDraft(draft ? null : saved);
        }}
      >
        <strong>Audio &amp; subtitles</strong>
        <span>
          {custom
            ? `${languageName(saved.audio)} audio · Subtitles ${languageName(saved.subtitles)}`
            : "Profile defaults"}
        </span>
        <svg
          aria-hidden="true"
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
        >
          <path d="m3 6 5 5 5-5" />
        </svg>
      </button>
      <div id={panel} hidden={!draft}>
        {draft && (
          <>
            <p>
              {series
                ? "Applies to all episodes of this series"
                : "Applies to this movie"}{" "}
              for this profile only.
            </p>
            <div className="settings-field-grid">
              <label className="field field--compact">
                <span>Audio language</span>
                <select
                  disabled={pending}
                  value={draft.audio ?? ""}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      audio: (event.target.value ||
                        null) as TitleLanguages["audio"],
                    })
                  }
                >
                  <option value="">Profile default</option>
                  {MEDIA_LANGUAGES.map(([code, label]) => (
                    <option key={code} value={code}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field field--compact">
                <span>Subtitles</span>
                <select
                  disabled={pending}
                  value={draft.subtitles ?? ""}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      subtitles: (event.target.value ||
                        null) as TitleLanguages["subtitles"],
                    })
                  }
                >
                  <option value="">Profile default</option>
                  <option value="off">Off</option>
                  {MEDIA_LANGUAGES.map(([code, label]) => (
                    <option key={code} value={code}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p>
              If the audio is unavailable, the player tries your profile
              languages. The player looks for matching subtitles in the video
              first, then in available subtitle files.
            </p>
            {error && <p role="alert">{error}</p>}
            <div className="title-languages__actions">
              <button
                type="button"
                className="button button--primary button--compact"
                disabled={
                  pending ||
                  (draft.audio === saved.audio &&
                    draft.subtitles === saved.subtitles)
                }
                onClick={() => void apply(draft)}
              >
                {pending ? "Saving…" : "Save languages"}
              </button>
              {custom && (
                <button
                  type="button"
                  className="button button--secondary button--compact"
                  disabled={pending}
                  onClick={() => void apply(defaults)}
                >
                  Use profile defaults
                </button>
              )}
              <button
                type="button"
                className="text-button"
                disabled={pending}
                onClick={close}
              >
                Cancel
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
