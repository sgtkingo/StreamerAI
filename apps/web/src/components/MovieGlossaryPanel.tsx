import { useState } from "react";
import type { MovieGlossaryCatalog } from "@streamer-ai/contracts";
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
  const [catalog, setCatalog] = useState<MovieGlossaryCatalog>();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(6);

  async function browse() {
    setOpen(true);
    if (catalog || loading) return;
    setLoading(true);
    setFailed(false);
    try {
      setCatalog(await load());
    } catch {
      setFailed(true);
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
  const matches =
    open && catalog
      ? catalog.movies.filter(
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
          {open ? "Hide glossary" : "Browse glossary"}
          <AdminIcon name={open ? "chevronDown" : "chevronRight"} />
        </button>
      </div>
      {open && (
        <div className="movie-glossary__browser">
          {loading && <span role="status">Opening glossary…</span>}
          {failed && (
            <div role="alert">
              Couldn’t load the preview.{" "}
              <button
                type="button"
                className="text-button"
                onClick={() => void browse()}
              >
                Retry
              </button>
            </div>
          )}
          {catalog && (
            <>
              <label className="movie-glossary__search">
                <AdminIcon name="search" />
                <input
                  type="search"
                  aria-label="Search movies or terms"
                  placeholder="Search movies or terms"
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
                    ? "No matches. Try the English movie title or a name in either language."
                    : `${matches.length} matching ${matches.length === 1 ? "movie" : "movies"}`
                  : `${catalog.movies.length} movies · ${catalog.termCount} terms`}
              </span>
              {matches.length > 0 && (
                <div className="movie-glossary__list" key={query}>
                  {matches
                    .slice(0, limit)
                    .map(({ title, year, terms }, index) => (
                      <details key={title + year + index}>
                        <summary>
                          {title} <span>({year})</span>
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
                                <dt lang="en">{source}</dt>
                                <dd lang="cs">{target}</dd>
                              </div>
                            ))}
                        </dl>
                      </details>
                    ))}
                  {matches.length > limit && (
                    <button
                      className="text-button"
                      type="button"
                      onClick={() => setLimit((n) => n + 20)}
                    >
                      Show more movies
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
