/** Server-only capability. Only trusted adapters can issue download URLs.
 * Download URLs and provider credentials must never be persisted in jobs.
 */
export interface DownloadProvider {
  readonly id: string;
  /** Accept old Fast Search requests that predate the providerId field. */
  readonly legacyDirect?: boolean;
  /** Return null for unavailable or protected files. */
  inspect(
    profileId: string,
    candidateId: string,
  ): Promise<{
    name: string;
    sizeBytes: number | null;
  } | null>;
  /** Check authorization and obtain a fresh provider-validated link at transfer time. */
  createLink(
    profileId: string,
    candidateId: string,
    signal: AbortSignal,
  ): Promise<string>;
}
