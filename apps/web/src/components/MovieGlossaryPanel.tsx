import { useTranslation } from "../i18n";
import { useState } from "react";
import type {
  MovieGlossaryCatalog,
  MovieGlossaryPair,
} from "@streamer-ai/contracts";
import type { StreamerApi } from "../api/client";
import { AdminIcon } from "./AdminUI";

function fold(text: string) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export function MovieGlossaryPanel({
  load,
}: {
  load: NonNullable<StreamerApi["getMovieGlossary"]>;
}) {
  const t = useTranslation();
  const languageNames =
    typeof Intl.DisplayNames === "function"
      ? new Intl.DisplayNames([t.locale], { type: "language" })
      : undefined;
  function pairLabel({ from, to }: MovieGlossaryPair) {
    return (
      (languageNames?.of(from) ?? from) + " → " + (languageNames?.of(to) ?? to)
    );
  }

  const [catalog, setCatalog] = useState<MovieGlossaryCatalog>();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState<{
    pair: MovieGlossaryPair | undefined;
  }>();
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(6);

  async function browse(pair?: MovieGlossaryPair) {
    setOpen(true);
    if ((catalog && !pair) || loading) return;
    setLoading(true);
    setFailed(undefined);
    try {
      setCatalog(await load(pair));
      setQuery("");
      setLimit(6);
    } catch {
      setFailed({ pair });
    } finally {
      setLoading(false);
    }
  }

  const search = fold(query.trim());
  function termMatches(pair: { source: string; target: string }) {
    return (
      search.length > 0 &&
      (fold(pair.source).includes(search) || fold(pair.target).includes(search))
    );
  }
  const series = catalog?.series ?? [];
  const movies = catalog?.movies ?? [];
  const coverage = [
    (movies.length || !series.length) &&
      `${movies.length} ${t.unit(movies.length, "movie")}`,
    series.length && t("{0} series", series.length),
  ]
    .filter(Boolean)
    .join(" · ");
  const matches =
    open && catalog
      ? [...series, ...movies].filter(
          (movie) =>
            !search ||
            fold(movie.title + " " + movie.year).includes(search) ||
            movie.terms.some(termMatches),
        )
      : [];
  return (
    <div className="movie-glossary">
      <div className="movie-glossary__footer">
        <button
          type="button"
          className="text-button"
          aria-expanded={open}
          onClick={() => (open ? setOpen(false) : void browse())}
        >
          {open ? t("Hide glossary") : t("Browse glossary")}
          <AdminIcon name={open ? "chevronDown" : "chevronRight"} />
        </button>
      </div>
      {open && (
        <div className="movie-glossary__browser">
          {loading && <span role="status">{t("Opening glossary…")}</span>}
          {failed && (
            <div role="alert">
              {t("Couldn’t load the preview.")}{" "}
              <button
                type="button"
                className="text-button"
                onClick={() => void browse(failed.pair)}
              >
                {t("Retry")}
              </button>
            </div>
          )}
          {catalog && (
            <>
              {catalog.availablePairs.length > 1 ? (
                <label className="field">
                  <span>{t("Preview language pair")}</span>
                  <select
                    disabled={loading}
                    value={catalog.from + "-" + catalog.to}
                    onChange={(event) => {
                      const pair = catalog.availablePairs.find(
                        (p) => p.from + "-" + p.to === event.target.value,
                      );
                      if (pair) void browse(pair);
                    }}
                  >
                    {catalog.availablePairs.map((pair) => (
                      <option
                        key={pair.from + "-" + pair.to}
                        value={pair.from + "-" + pair.to}
                      >
                        {pairLabel(pair)}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <strong>{pairLabel(catalog)}</strong>
              )}
              <label className="movie-glossary__search">
                <AdminIcon name="search" />
                <input
                  type="search"
                  aria-label={t("Search movies, series or terms")}
                  placeholder={t("Search movies, series or terms")}
                  autoComplete="off"
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setLimit(6);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") event.preventDefault();
                  }}
                />
              </label>
              <span role="status">
                {search
                  ? matches.length === 0
                    ? t(
                        "No matches. Try the title or a name in either language.",
                      )
                    : t(
                        "{0} matching {1}",
                        matches.length,
                        t.unit(matches.length, "title"),
                      )
                  : `${coverage} · ${catalog.termCount} ${t.unit(catalog.termCount, "term")}`}
              </span>
              {matches.length > 0 && (
                <div
                  className="movie-glossary__list"
                  key={catalog.from + "-" + catalog.to + ":" + query}
                >
                  {matches.slice(0, limit).map((entry, index) => {
                    const { title, year, terms } = entry;
                    return (
                      <details key={title + year + index}>
                        <summary>
                          {title}{" "}
                          <span>
                            ({year})
                            {series.includes(entry) && " · " + t("Series")}
                          </span>
                        </summary>
                        <dl>
                          {terms
                            .map((pair) => ({
                              ...pair,
                              match: termMatches(pair),
                            }))
                            .sort((a, b) => Number(b.match) - Number(a.match))
                            .map(({ source, target, match }) => (
                              <div
                                key={source}
                                className={
                                  match ? "movie-glossary__match" : undefined
                                }
                              >
                                <dt lang={catalog.from}>{source}</dt>
                                <dd lang={catalog.to}>{target}</dd>
                              </div>
                            ))}
                        </dl>
                      </details>
                    );
                  })}
                  {matches.length > limit && (
                    <button
                      className="text-button"
                      type="button"
                      onClick={() => setLimit((n) => n + 20)}
                    >
                      {t("Show more titles")}
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
