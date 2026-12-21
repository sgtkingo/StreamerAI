import { useEffect, useId, useRef, useState } from "react";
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
  const container = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const [draft, setDraft] = useState<TitleLanguages | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const custom = saved.audio || saved.subtitles;
  const summary = custom
    ? `${languageName(saved.audio)} audio · Subtitles ${languageName(saved.subtitles)}`
    : "Profile defaults";
  const open = !!draft;
  useEffect(() => {
    if (!open || pending) return;
    function dismiss(event: Event) {
      if (
        event.target instanceof Node &&
        !container.current?.contains(event.target)
      )
        setDraft(null);
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [open, pending]);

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
      ref={container}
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
        title={`Audio & subtitles · ${summary}`}
        aria-expanded={open}
        aria-controls={panel}
        aria-disabled={pending}
        onClick={() => {
          if (pending) return;
          setError("");
          setDraft(draft ? null : saved);
        }}
      >
        <svg
          aria-hidden="true"
          width="21"
          height="21"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinejoin="round"
          strokeLinecap="round"
        >
          <path d="M5 4h14a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3h-6l-4 3v-3H5a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3Z" />
          <path d="M6 10h4m4 0h4M6 14h12" />
        </svg>
        <span className="sr-only">Audio &amp; subtitles · {summary}</span>
        {custom ? (
          <span aria-hidden="true">
            {saved.audio?.toUpperCase() ?? "Default"} ·{" "}
            {saved.subtitles === "off"
              ? "Off"
              : (saved.subtitles?.toUpperCase() ?? "Default")}
          </span>
        ) : (
          <span aria-hidden="true" className="title-languages__label">
            Audio &amp; subtitles
          </span>
        )}
      </button>
      <div id={panel} className="title-languages__panel" hidden={!open}>
        {draft && (
          <>
            <strong>Audio &amp; subtitles</strong>
            <p>
              {series
                ? "Applies to all episodes of this series"
                : "Applies to this movie"}{" "}
              for this profile only.
              {draft.subtitles &&
                draft.subtitles !== "off" &&
                " If subtitles are missing, connected services can search for this title, including for local files."}
            </p>
            <div className="title-languages__fields">
              <label className="field">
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
              <label className="field">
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
              <button
                type="button"
                className="text-button"
                disabled={pending}
                onClick={close}
              >
                Cancel
              </button>
            </div>
            {custom && (
              <button
                type="button"
                className="text-button title-languages__reset"
                disabled={pending}
                onClick={() => void apply(defaults)}
              >
                Use profile defaults
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
