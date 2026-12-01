# Motion media in product-page image blocks

Status: draft for Onur's approval (2026-12-01).

## Intent

Onur wants to put moving things — GIFs, screen recordings, short clips — into the image blocks of product pages (Highlights and the rest), uploaded from the admin like images are today. He handed the "how" over: follow web best practice and make it work.

## Goals

- An image slot in an `images` block can hold a short, silent, looping animation instead of a still.
- Onur uploads whatever he has (GIF, MOV, MP4, WebM) from the admin, desktop or phone; the site does the conversion.
- Pages stay fast and accessible: nothing heavy loads before it is needed, motion can be paused, reduced-motion is respected.

## Non-goals

- Audio, long-form video, chapters, captions/subtitles.
- Motion in Notes, Photos or Life.
- Motion through the repo path (`images-src/` + `npm run images`); repo images stay stills.
- Any-ratio media (the shelved Frame/Natural work stays shelved).

## Anti-goals

- Serving GIF files to visitors (256 colours, 5–10× heavier than the same clip as video).
- A home page full of simultaneously playing videos.
- Motion that can't be stopped, or plays for visitors who asked for reduced motion.

## Decisions (Onur, 2026-12-01)

- **Size rule:** 16:10 (same 1% tolerance as images), at least **960px** wide. Stills keep 1280px. (Superseded by `2026-11-18-image-ratio-design.md`: any ratio 1:3–3:1, at least 320px.)
- **Selected work:** a motion item can be pinned; on the home it shows its **poster** (still), no playback.
- **Playback on product pages:** autoplay when visible, muted, looping, inline.

## Approaches

1. **Server-side ffmpeg (chosen).** Browser uploads the original to Blob as today; a dedicated route handler runs ffmpeg (static binary) to produce one H.264 MP4 plus a poster frame, which goes through the existing AVIF/JPEG rendition pipeline. Same flow as images, identical output for every browser and device.
2. Browser-side transcoding (WebCodecs, e.g. Mediabunny). No server CPU, but H.264 encoding and GIF decoding are uneven in Firefox and on phones, and Onur uploads from his phone.
3. No transcoding: accept only ready MP4/WebM. Simplest, but pushes encoding settings onto Onur and rules out GIFs.

## Design

### Formats and limits (my calls)

- Accepted uploads: `image/gif`, `video/mp4`, `video/quicktime` (MOV), `video/webm`. Max **100 MB** (stills stay 25 MB), max **60 s** duration.
- Output: one MP4, H.264 High profile, yuv420p, no audio track, `+faststart`, CRF ~23, preset chosen so a 60 s 1080p clip finishes well inside the time limit. Width capped at **1920px** (16:10 → 1920×1200), never upscaled; even dimensions. Frame rate capped at 30 fps.
- iPhone recordings can be HEVC and HDR (HLG/Dolby Vision): decode them and tone-map to SDR BT.709, so colours don't look washed out on the page.
- One MP4 only (no WebM/AV1 second encode): H.264 plays everywhere and halves the encode time.
- Poster: first frame, extracted by ffmpeg as PNG, then fed to the existing `processImageWith` so it gets the usual AVIF+JPEG renditions under the same key.

### Data

- `media` table gets a nullable `video` jsonb column (expand-only migration): `{ url, width, height, durationMs, bytes }`.
- `MediaRecord` / `MediaEntry` / `ResolvedImage` carry an optional `video`. The record's `key`, `baseUrl`, `widths` describe the poster, so every place that already renders a still (pins, og:image, viewer thumbnails, placeholders) keeps working unchanged.
- MP4 stored at `media/work/<slug>/<imageId>-<hash8>.mp4`, public, 1-year cache like renditions. Work media are never deleted today (only Photos call `deleteRenditions`), so no MP4 deletion is needed.
- The content doc is unchanged: a `WorkImage.image` still points at a media key; whether that key is motion is a property of the media record.

### Upload flow

- Admin pickers accept the new types; browser pre-check uses the per-type size cap. HEIC conversion stays for stills only.
- Client upload token route allows the new content types and 100 MB.
- New route handler `app/api/admin/process-video/route.ts` (admin-only, `maxDuration = 300`, `ffmpeg-static` traced only into this route): read source (streamed to a temp file, 100 MB cap), probe (duration, dimensions), check 16:10 + 960px + 60 s, transcode, extract poster, render poster renditions, store MP4, record media, delete the original either way. Returns the same `{ key, entry }` shape as `processUploadAction`; the page editor calls it for motion files instead of the action.
- Errors read like the image ones ("The clip is 75 s long; motion items are at most 60 s.").
- Editor shows a small "Motion" tag on motion slots.

### Rendering

- `MediaFigure` renders `<MotionView>` when `media.image.video` is set, except where told to render still (`still` prop): home Selected work and viewer thumbnails.
- `<MotionView>`: `<video muted loop playsinline preload="none" poster=<poster JPEG at a sensible width>>` with the MP4 source, same classes/aspect as the still.
  - Plays when ≥ 50% in view (IntersectionObserver), pauses when out of view or the tab is hidden.
  - A small pause/play button over the corner (visible on focus/hover, always on touch), with an accessible label; a user pause sticks for that element.
  - `prefers-reduced-motion: reduce`: no autoplay; poster with a play button.
  - Without JS: poster plus native controls.
- Media viewer (dialog): same component, larger, plays when open.
- og:image: the poster JPEG (unchanged code path). Social video tags are out of scope.

### Tests

- Unit: rules (types, 960px, 60 s, 100 MB), record mapping.
- Processing test with tiny fixture GIF and MP4 (local storage) asserting MP4 output props via ffprobe and poster renditions.
- UI: MotionView reduced-motion and pause behaviour; Selected work renders a still for motion pins.
- e2e:admin: upload a fixture GIF into a block, publish, page shows a `<video>`.

## Left to the builder

- Exact CRF/preset after timing a 60 s 1080p clip locally; ffprobe via `ffprobe-static` or ffmpeg's own output parsing.
- Poster width chosen for `poster=`.
- Whether the e2e fixtures need a smaller ffmpeg run in CI.

## Rollout

Worktree `../onursenture.github.com-motion`, branch `claude/motion-media` → PR into `v2`. Prod migration (expand-only) before merge. After merge Onur checks on production with a real GIF and a phone screen recording.
