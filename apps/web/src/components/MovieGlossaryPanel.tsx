import { useState } from "react";
import type { MovieGlossaryCatalog } from "@streamer-ai/contracts";
import type { StreamerApi } from "../api/client";
import { AdminHelp, AdminIcon } from "./AdminUI";

function fold(text: string) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export function MovieGlossaryPanel({
  load,
  enabled,
  useContext,
  onChange,
}: {
  load: NonNullable<StreamerApi["getMovieGlossary"]>;
  enabled: boolean;
  useContext: boolean;
  onChange: (enabled: boolean) => void;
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
      <div className="movie-glossary__header">
        <AdminIcon name="library" />
        <label htmlFor="movie-glossary-enabled">Offline movie glossary</label>
        <AdminHelp label="About the offline movie glossary">
          StreamerAI checks the movie ID and release year on your server. Only
          names found in a line go to your translator. This works without
          Wikipedia. Films in a series can share terms.
        </AdminHelp>
        <input
          id="movie-glossary-enabled"
          className="connection-switch"
          type="checkbox"
          checked={useContext && enabled}
          disabled={!useContext}
          aria-describedby="movie-glossary-note"
          onChange={(event) => onChange(event.target.checked)}
        />
      </div>
      <p id="movie-glossary-note">
        {useContext
          ? "Help your translator use familiar Czech names for characters, places and objects. For example, Gollum becomes Glum."
          : "Turn on Use title context to match a movie to its glossary."}
      </p>
      <div className="movie-glossary__footer">
        <span>English → Czech · Included</span>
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
