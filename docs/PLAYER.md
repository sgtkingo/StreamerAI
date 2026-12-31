# Player implementation

## Architecture and grant security

The player uses one selected media file per playback grant. `WebshareMediaProvider`
rechecks the file, obtains a private Webshare link, and issues a one-minute grant.
Starting playback extends that grant for a film-length session. The browser uses
same-origin grant endpoints; the signed media URL stays in server memory and the
Webshare credential stays in the server-side secret store. The server refreshes the private URL after its short local
cache expires. Grant revocation stops the active media process and cancels
subtitle work.

```mermaid
flowchart LR
  Browser --> Manifest[Grant manifest]
  Browser --> Media[Media endpoint]
  Browser --> Subtitles[Subtitle window endpoints]
  Manifest --> FFprobe
  FFprobe --> Discovery[Check preferred subtitle language]
  Discovery --> Providers[Existing subtitle sources]
  Providers -->|Missing language| Webshare[Optional Webshare Subtitles]
  Webshare -->|Still missing or unavailable| OpenSubtitles[Optional OpenSubtitles]
  Media --> FFmpeg
  FFmpeg --> FMP4[Fragmented MP4 to browser]
  Subtitles --> Service[SubtitleService]
  Service --> Embedded[FFmpeg timestamp seek]
  Service --> External[Bounded external download]
```

## Probe, Range, and media stream

`createVideoLink` checks the remote source with `Range: bytes=0-0`. It requires
HTTP 206 and a valid `Content-Range: bytes 0-0/<size>`; an ignored or malformed
range fails preparation. `ffprobe` reads the remote URL and finds duration,
video, audio, and supported text subtitle streams. The manifest includes
seekability, source size when Webshare reports it, the Webshare file ID as source
identity, stream metadata, and discovered external subtitles. Bitmap subtitles
such as PGS and VobSub are excluded from usable text tracks.

`GET /api/v1/playback/grants/:id/media?start=<seconds>&audio=<index>` starts an
FFmpeg process. Input-side `-ss` lets FFmpeg seek into the remote file. The first
video stream is copied from the beginning when it is H.264 with a compatible
4:2:0 pixel format. After a seek, FFmpeg encodes H.264/yuv420p even for those
sources: stream copy would retain video from the preceding keyframe while AAC
audio starts at the requested timestamp, putting audio ahead of the picture.
Other video codecs are always encoded to H.264/yuv420p. Selected audio is encoded to AAC and
tracks with more than two channels are downmixed to stereo. Output remains
fragmented MP4 (`frag_keyframe`, `empty_moov`, `default_base_moof`, one-second
fragment target). The generated stream has no browser-facing byte-range seek.
Seeking or changing audio stops the previous stream and starts a new one at the
absolute title position. Title-specific subtitle choices survive an audio
switch. With profile automation enabled, the player follows the new audio
language. A stream with no output for three minutes is terminated and logged as
timed out; active movie-length streams continue as long as output progresses.
After a playback failure, the player can request a new stream from its last
known position with `refresh=1`, which bypasses the short private-link cache.

## Embedded subtitle windows

`GET /api/v1/playback/grants/:id/subtitles/:streamIndex/window?startMs=<ms>&durationMs=120000`
returns `{trackId,startMs,endMs,cues}` in JSON. All timestamps are absolute
movie milliseconds. The server aligns requests to deterministic windows, clips
the final window to movie duration, and rejects negative timestamps or windows
outside 30–300 seconds. The normal duration is 120 seconds. Cues overlapping a
window are included, including those starting shortly before it.

`SubtitleService` asks FFmpeg for only the selected text stream. It seeks ten
seconds before the aligned window with input-side `-ss`, preserves absolute
timestamps with `-copyts`, and stops at the absolute end with output-side `-to`.
The command emits WebVTT to a bounded pipe; the service parses and deduplicates
cues, filters by interval overlap, and returns JSON. Using output-side `-t`
with `-copyts` was tested and discarded because it can cut off late cues.
For Matroska SubRip, an all-stream `ffprobe` packet scan covers the requested
time interval before extraction. An empty window returns immediately after that
scan; a populated window passes the target packet count to FFmpeg `-frames:s`.
Keeping all streams in the preflight lets video/audio packet timestamps end the
interval even when subtitle packets are sparse. FFmpeg 9 may still read far
beyond a sparse populated window; the extraction timeout remains a hard bound.
Extraction has a 45-second timeout, a 2 MiB output cap, and at most two active
subtitle jobs. The ten-second lookback covers ordinary boundary-spanning cues;
an unusually long cue beginning earlier may still be missed after a seek.

The browser keeps nearby windows, requests the current window immediately, and
prefetches the next after 80% of the current window. A seek aborts old requests
and increments a generation token so stale responses cannot replace new state.
Video seek and subtitle fetching proceed concurrently. The player deduplicates
the same cue across adjacent windows and renders against the absolute media
clock. Local SRT, VTT, ASS, and SSA upload remains available; native `<track>`
placement is not used. Cue text is updated from media `timeupdate` events.

## AI subtitle translation

When enabled in **Agents**, the [subtitle translation harness](SUBTITLES_PLAN.md)
runs after subtitle lookup. It follows title and profile language preferences.
Select the lightning bolt in **Subtitles** to translate the offered text track.
The menu identifies the source and target languages. With subtitles off, only
manual translation into the primary audio language is offered if missing.
The household must enable translation first. Dedicated Ollama can start
automatically or manually. **Same as global agent** uses the global agent’s
model and API or CLI connection. Translation starts only when you select the
lightning bolt and may send dialogue to an external provider and incur charges.
With **Use title context**, the translator also receives available catalog
details and short name hints to keep translations consistent. **Look up names
on Wikipedia** defaults to on, requires Wikipedia in Harness and can add a few seconds to the first translation.
Wikipedia receives a title, year and language codes. Dialogue stays out of
this lookup. Both options are under **AI subtitle translation**.

The original remains selectable. Translation uses 30-second windows with
15 seconds of prefetch and requires an existing text track. Seeking or
selecting another track cancels outstanding requests.

## Generate subtitles from audio

The owner can enable **Whisper audio transcription** under **Agents → AI subtitle translation**.
Confirm the one-time download and wait for **Ready**. Voice search and AI
translation have independent settings.

When there is audio but no embedded, external or browser-loaded subtitle track,
select the teal lightning bolt **Generate subtitles** in **Subtitles**. The home
server reads the selected audio from the start and sends timed captions in the
spoken language. A percentage shows progress when duration is known.
A seek can move ahead of the transcript. Select **Cancel transcription** or
**Off** to stop. Changing audio and closing the player also cancel processing.
Completed captions stay in the current player for the current audio track.

## External subtitles

The owner controls automatic lookup for all profiles under **Administration → Services → Subtitle sources**. It starts enabled and only uses connected sources. Turning it off keeps manual lookup and embedded tracks available. Legacy profile lookup switches are ignored.

**Local files** is a preinstalled subtitle source. It reads matching SRT, WebVTT, ASS and SSA files alongside local videos and downloads. The owner can also add up to 12 separate folders on the server for any stream with a filename. Place subtitles directly inside those folders, for example `Film.cs.srt` for `Film.mkv`. Files over 5 MiB and symbolic links are skipped.

The server and player use the [same playback preferences](../packages/contracts/src/playback-preferences.ts).
An explicit movie or series subtitle choice overrides the profile. Otherwise
automatic lookup uses the selected primary or secondary audio language.
A complete seekable embedded text track or a reliable full external track
in the requested language satisfies the preference. Forced-only tracks may
contain just signs. Fuzzy matches and unknown languages remain manual choices.

Install **Webshare Subtitles** independently of the Webshare stream source.
It uses its own login and can fill a gap on any source with a usable
filename. For Webshare grants it first asks `similar_files` about the video.
If its subtitle group lacks a match, it searches across file types, smallest
first. Other sources, including local files, go directly to that search.
The query contains the normalized title inferred from the filename and the
year or episode marker when available. Direct video URLs, paths, and other
providers' IDs stay private. Each stage runs at most once per grant. Opening
the subtitle menu on a Webshare grant can request deferred suggestions even
when automatic selection is off. Provider failures leave playback available.

Webshare candidates must have
SRT/VTT/ASS/SSA extensions, be at most 5 MiB, and match the selected release
conservatively. The matcher recognizes language and forced/default suffixes,
removes common release tokens, and requires the same episode number for TV or
year for movie normalization. Potentially unrelated files are omitted. The
manifest exposes a grant-scoped file ID, filename, format, language, status
and match score. The best 20 tracks are returned with full preferred matches
first. No direct subtitle URL is sent to the browser.

If the language is still missing, the optional **OpenSubtitles** service can
search once per grant and requested language, including when Webshare is absent.
It sends the catalog title, media type, language and movie year or season and
episode numbers. The server compares the release and file names locally.
A title-only match stays in the manual menu. The server requests an SRT using
the saved API key only when the chosen track is read. It downloads UTF-8 text
from an allowlisted HTTPS host without forwarding the key or following
redirects. The same 5 MiB limit applies. A rate limit pauses further requests.

`GET /api/v1/playback/grants/:id/subtitles/external/:fileId/window?startMs=<ms>`
requires the file ID to be in that grant's discovered candidates. For Webshare,
the server rechecks the file restrictions, downloads it once through an
allowlisted HTTPS Webshare host with a hard 5 MiB limit, verifies that its name
has not changed, and parses all cues. Later windows filter the cached cues.
UTF-8, UTF-16 BOM, and Windows-1250 text are supported. ASS/SSA override tags
are stripped while text and line breaks are kept; complex fonts, animation,
placement, and karaoke styling are not rendered.

## Cache, cancellation, and failures

The dedicated subtitle cache is in memory and bounded to 32 MiB with eviction.
Embedded keys contain converter version, provider/media ID, size when known,
grant identity, track, and canonical window. Grant identity prevents stale data
being reused when Webshare cannot supply an immutable content version. External
files are parsed and cached by grant and file ID; adjacent windows reuse the
same downloaded cues. Concurrent requests for the same key share one job.
Each request can detach on browser abort; the FFmpeg/download job is canceled
when no subscribers remain. A closed server cancels all subtitle jobs.

Non-seekable sources fail playback preparation's Range check. If a ticket
explicitly reports no Range support, embedded subtitle windows return
`SUBTITLE_SOURCE_NOT_SEEKABLE`; the server does not launch a whole-file scan.
Invalid windows, busy processing, and extraction failures return fixed codes.
Structured logs record phases, counts, duration, and fixed error codes without
source URLs, grant IDs, credentials, or FFmpeg stderr. The old full-track
`202`/`Retry-After` subtitle endpoint has been removed with the client migration.

## Audio output and series playback

The Audio menu shows source channel layout. The player applies the saved output
device through `HTMLMediaElement.setSinkId` where supported, otherwise uses the
system default and shows a notice. Settings can refresh available devices and
play a short test cue. If autoplay is refused, a manual Play action is shown.
At the end of a series episode, the player can fetch an updated episode guide
and show a cancellable five-second next-episode countdown.

## Validation and limitations

The server Docker image installs Debian Bookworm's FFmpeg 5.1 family; the exact
Debian package revision is currently not pinned. At startup the server logs the
first `ffmpeg -version` and `ffprobe -version` lines as
`MEDIA_TOOLCHAIN_VERSION`. The timestamp and HTTP Range fixture was run against
FFmpeg 5.1.2 and 9.0.2 on a local 600-second, approximately 17 MiB MKV/MP4
pair. The integration test compares a late subtitle window with the former
full-track extraction: the window issued nonzero byte-range requests and read
less than half as many remote bytes. MKV and MP4 both retained absolute cues.
MP4 used `mov_text`; MKV tested SubRip and ASS. For a populated sparse MKV
SubRip interval spanning two cues, FFmpeg 5.1.2 read substantially less than
FFmpeg 9.0.2; a 120-second window with one cue read about 70% of this small
fixture under 9.0.2. This is a container/version limitation, not constant-cost
random access.
The deployed build needs HTTP/HTTPS input, Matroska and MOV/MP4 demuxers,
SubRip/ASS/`mov_text` subtitle decoders, WebVTT output, H.264/libx264, and AAC.
The automated fixture skips when FFmpeg/ffprobe are absent. Local loopback
timings are not a Webshare latency benchmark. Live Webshare byte-range behavior
still depends on each returned CDN link; the preparation probe is the runtime
capability check.

The design does not provide adaptive bitrate, seamless audio rendition changes,
bitmap subtitle OCR, or full ASS styling. HLS/DASH remains a possible future
transport if adaptive bitrate or CDN distribution becomes necessary. The
in-memory subtitle cache can later gain a persistent media version key if the
provider exposes a trustworthy immutable hash or revision. Very sparse
Matroska text codecs other than validated SubRip may still make FFmpeg scan
past the requested time window; extraction caps and timeout apply, and a
codec-specific bounded path is a follow-up.
