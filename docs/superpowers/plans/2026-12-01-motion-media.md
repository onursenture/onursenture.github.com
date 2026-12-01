# Motion Media Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a product-page image slot hold a short silent looping clip (uploaded as GIF/MOV/MP4/WebM), transcoded server-side to H.264 MP4 plus a still poster.

**Architecture:** The admin uploads the original to Blob (or the local dev route) exactly like a still. A new admin-only route handler (`maxDuration = 300`) runs `ffmpeg-static` to probe, transcode and grab a poster; the poster goes through the existing `processImageWith` rendition pipeline, so the media record's key/baseUrl/widths describe the poster and a new optional `video` field describes the MP4. Every still renderer keeps working; `MediaFigure` swaps in a client `MotionView` where motion is allowed.

**Tech Stack:** Next.js 16 (App Router), Drizzle/Neon, Vercel Blob, sharp, `ffmpeg-static`, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-01-motion-media-design.md`

## Global Constraints

- Accepted motion uploads: `image/gif`, `video/mp4`, `video/quicktime`, `video/webm`. Max **100 MB**, max **60 s**.
- Motion size rule: 16:10 within the same 1% tolerance as stills, at least **960px** wide. Stills keep 16:10 / 1280px / 25 MB unchanged.
- Output: one MP4, H.264 High, `yuv420p`, no audio, `+faststart`, width ≤ 1920 (never upscaled), even dimensions, ≤ 30 fps. HDR (transfer `smpte2084` or `arib-std-b67`) tone-mapped to SDR BT.709.
- Poster = first frame, rendered by `processImageWith` (AVIF + JPEG renditions) under the same key.
- MP4 pathname: `${key}.mp4` where key = `media/work/<slug>/<imageId>-<hash8>`; stored public with the renditions' 1-year cache.
- Motion is admin-upload only; `npm run images` and repo images are untouched. Notes/Photos untouched.
- Playback: `muted loop playsInline preload="none"` with poster; plays at ≥ 50% visible, pauses out of view or tab hidden; pause/play button with accessible label, a user pause sticks; `prefers-reduced-motion: reduce` → no autoplay; no JS → poster + native controls.
- Home Selected work, viewer thumbnails and the /system specimen render the still poster. og:image stays the poster JPEG.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; no "Task N" in subjects.
- Expand-only DB migration.

## Review Focus

1. **iPhone HDR HEVC screen/camera recording** → plays with normal colours (tone-mapped, output `color_transfer=bt709`). Test in Task 2.
2. **Odd-sized GIF (e.g. 961×601)** → accepted if within 1% of 16:10, output has even dimensions. Test in Task 2.
3. **Phone video with rotation metadata** → dimension check uses the displayed (rotated) size; a portrait clip is refused with the 16:10 message. Test in Task 2.
4. **30 MB GIF** → not refused by the stills' 25 MB read cap; the motion path reads with 100 MB. Test in Task 3.
5. **Clip with an audio track** → output has no audio stream. Test in Task 2.

---

### Task 1: Motion rules and the `video` field through the data layer

**Files:**
- Modify: `lib/media/rules.ts`, `lib/content/store.ts`, `lib/db/schema.ts`, `lib/content/drizzle-store.ts`, `lib/content/file-store.ts`, `lib/images/plan.ts` (ImageEntry), `lib/images/lookup.ts`, `lib/work/derive.ts` (`resolveImage`)
- Create: `drizzle/0005_media_video.sql` (via `npm run db:generate`), `tests/media/motion-rules.test.ts`
- Test: extend `tests/content/*store*.test.ts` round-trip, `tests/work/*derive*` (whichever exists for `resolveImage`)

**Interfaces:**
- Produces (rules.ts): `MOTION_TYPES = ["image/gif","video/mp4","video/quicktime","video/webm"] as const`, `MOTION_MAX_BYTES = 100*1024*1024`, `MOTION_MIN_WIDTH = 960`, `MOTION_MAX_MS = 60_000`, `MOTION_HINT = "Use a GIF, MP4, MOV or WebM."`, `isMotionType(type: string): boolean`, `checkMotionDimensions(width: number, height: number): string | null`, `checkMotionDuration(ms: number): string | null`.
- Produces (store.ts): `export interface MotionVideo { url: string; width: number; height: number; durationMs: number; bytes: number }`; `MediaRecord.video?: MotionVideo | null`.
- Produces: `ImageEntry.video?: MotionVideo` (so `MediaEntry`, `ResolvedImage` carry it); `toMediaEntry` copies `video` when set; `lookupWith` passes it; `resolveImage` copies it.

- [ ] **Step 1: Failing tests** — `motion-rules.test.ts`:
  - `checkMotionDimensions(960, 600)` → `null`; `(1920, 1200)` → `null`; `(961, 601)` → `null`; `(959, 600)`-ish 16:10 below width e.g. `(800, 500)` → `"The clip is 800px wide; it needs at least 960px."`; `(1080, 1920)` → `"The clip is 1080×1920; it must be 16:10, for example 1920×1200."`
  - `checkMotionDuration(60_000)` → `null`; `(75_000)` → `"The clip is 75 s long; motion items are at most 60 s."`
  - `isMotionType("video/quicktime")` true, `("image/png")` false.
  - Store round-trip (file store and, where the suite has it, drizzle store): `putMedia({...record, video: {url:"https://x/k.mp4",width:1920,height:1200,durationMs:4000,bytes:123}})` then `listMedia()` returns the same `video`; a record without `video` comes back with `video` absent or `null`.
  - `toMediaEntry` keeps `video`; `resolveImage` result has `video` for a motion entry and none for a still.
- [ ] **Step 2: Run** `npx vitest run tests/media/motion-rules.test.ts tests/content tests/work` → FAIL.
- [ ] **Step 3: Implement.** Schema: `video: jsonb("video").$type<MotionVideo>()` nullable; `npm run db:generate` → rename the generated file to `0005_media_video.sql` only if drizzle's journal allows (else keep its name). Drizzle store maps `null` → omit. Keep existing still copy/rules untouched.
- [ ] **Step 4: Run** the same tests plus `npm run typecheck` → PASS.
- [ ] **Step 5: Commit** "Add motion rules and a video field to media records".

### Task 2: ffmpeg probe, transcode and poster

**Files:**
- Create: `lib/media/ffmpeg.ts`, `tests/media/ffmpeg.test.ts`, `tests/helpers/motion-fixtures.ts`
- Modify: `package.json` (add `ffmpeg-static` dependency, exact version)

**Interfaces:**
- Produces:
  - `ffmpegPath(): string` (from `ffmpeg-static`; throws a clear error when missing).
  - `interface MotionProbe { width: number; height: number; durationMs: number; hdr: boolean; hasAudio: boolean }` — width/height are **displayed** size (rotation applied).
  - `probeMotion(file: string): Promise<MotionProbe>` — parse `ffmpeg -hide_banner -i file` stderr (no ffprobe binary: bundle size). Throws `MotionUnreadable` on no video stream.
  - `transcodeMotion(input: string, output: string, probe: MotionProbe): Promise<{ width: number; height: number }>` — args per Global Constraints; scale `min(1920, w)` keeping ratio with `-2` even rounding (also round width to even); `fps=min(src,30)`; `-an`; `-pix_fmt yuv420p -profile:v high -movflags +faststart`; CRF 23; preset chosen in Step 3. When `probe.hdr`: zscale/tonemap chain to BT.709 and tag `-color_primaries bt709 -color_trc bt709 -colorspace bt709`.
  - `extractPoster(input: string, probe: MotionProbe): Promise<Buffer>` — first frame as PNG, same scale/tonemap as the transcode.
- Fixtures helper: `makeClip(dir, { size: "960x600", seconds: 1, format: "mp4"|"gif"|"mov", audio?: boolean, hlg?: boolean, rotate90?: boolean }): Promise<string>` built with `ffmpegPath()` and `-f lavfi -i testsrc2=...` (`sine` for audio); HLG via `-color_trc arib-std-b67 -color_primaries bt2020 -colorspace bt2020nc`; rotation via `-display_rotation 90` input option or `-metadata:s:v rotate=90`.

- [ ] **Step 1: Failing tests** (`ffmpeg.test.ts`, temp dir per test):
  - mp4 960×600 1 s → probe `{width:960,height:600,hdr:false}`, `durationMs` within 1000±100.
  - gif 961×601 → transcode output dims both even, ratio within 1% of 1.6.
  - 2560×1600 mp4 → output width 1920, height 1200.
  - mp4 with audio → `probe.hasAudio` true; output probe `hasAudio` false.
  - hlg mov → `probe.hdr` true; output stderr shows `bt709` transfer (probe of output `hdr` false).
  - rotate90 on a 1920×1200 source → probe `{width:1200,height:1920}`.
  - `extractPoster` returns a PNG whose sharp metadata width equals the transcode width.
- [ ] **Step 2: Run** `npx vitest run tests/media/ffmpeg.test.ts` → FAIL.
- [ ] **Step 3: Implement.** Time a 60 s 1920×1200 testsrc2 encode locally with presets `medium`/`fast`; pick the slowest preset that finishes under 90 s on this Mac (Vercel Hobby is ~1 vCPU, keep ≥ 2× headroom against 300 s) and note the timing in a code comment. If the bundled ffmpeg lacks `zscale`, fall back to `colorspace`/`tonemap` filters that it has and say so in the comment.
- [ ] **Step 4: Run** tests → PASS (set the file's vitest timeout to 60 s).
- [ ] **Step 5: Commit** "Probe, transcode and grab posters with ffmpeg".

### Task 3: `processMotion` and a size cap per read

**Files:**
- Create: `lib/media/process-motion.ts`, `tests/media/process-motion.test.ts`
- Modify: `lib/media/storage.ts` (`readSource(source, maxBytes = MAX_BYTES)`, `saveSource` extension per type: gif/mp4/mov/webm), `tests/media/storage.test.ts`

**Interfaces:**
- Consumes: Task 1 rules/`MotionVideo`; Task 2 `probeMotion`, `transcodeMotion`, `extractPoster`; existing `processImageWith(input, { key, check }, storage, now)`.
- Produces: `processMotion(input: Buffer, target: UploadTarget, storage: MediaStorage, now: Date): Promise<{ ok: true; record: MediaRecord } | { ok: false; reason: string }>`.
  - Writes input to a temp dir, always removed in `finally`.
  - Unreadable → `"The file is not a readable clip."`; then `checkMotionDuration`, `checkMotionDimensions` on the probe (displayed size).
  - key = `media/work/${slug}/${imageId}-${sha256(input).slice(0,8)}`; poster via `processImageWith(png, { key: () => key, check: () => null }, …)`; MP4 via `storage.putFile(\`${key}.mp4\`, mp4, "video/mp4")`.
  - Record = poster record + `video: { url, width, height, durationMs, bytes }`.

- [ ] **Step 1: Failing tests** (memory storage like `tests/media/process.test.ts`):
  - 960×600 gif → ok; `files` has `${key}.mp4` and `${key}-<w>.avif/.jpg` for the poster widths; `record.video.url` ends with `.mp4`; `record.width` equals the poster's largest rendition.
  - 1080×1920 mp4 → `{ ok:false, reason: "The clip is 1080×1920; it must be 16:10, for example 1920×1200." }` and nothing written.
  - Random bytes → `"The file is not a readable clip."`.
  - Storage: `LocalMediaStorage.readSource` of a 30 MB file with `maxBytes = MOTION_MAX_BYTES` succeeds; with the default throws "too large". `saveSource(bytes, "image/gif")` returns a `.gif` source.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** `npx vitest run tests/media` → PASS.
- [ ] **Step 5: Commit** "Process uploaded clips into an MP4 and a poster".

### Task 4: Upload routes and the processing route

**Files:**
- Modify: `app/api/admin/upload/route.ts` (allowed types = stills + motion; `maximumSizeInBytes: MOTION_MAX_BYTES`), `app/api/admin/upload-dev/route.ts` (accept motion types; cap by type), `next.config.ts` (`outputFileTracingIncludes["/api/admin/process-video"] = ["./node_modules/ffmpeg-static/ffmpeg"]`; add `ffmpeg-static` to `serverExternalPackages`)
- Create: `app/api/admin/process-video/route.ts`, `tests/admin/process-video-route.test.ts`

**Interfaces:**
- Produces: `POST /api/admin/process-video/` body `{ source: string; slug: string; imageId: string }` → JSON `ActionResult<{ key: string; entry: MediaEntry }>` with HTTP 200 for ok/invalid, 401 for unauthorized, 503 for unavailable. `export const maxDuration = 300`. Same order as `processUploadAction`: admin check → store → kebab check → `readSource(source, MOTION_MAX_BYTES)` → `processMotion` → `store.putMedia` → `deleteSource` in `finally`. Issue `at: \`upload/${imageId}\``, `doc: workKey(slug)`.
- Extract the shared admin `context()`/`run()` from `app/admin/actions.ts` into `lib/admin/run.ts` if the route needs them (actions.ts imports it back; behaviour unchanged).

- [ ] **Step 1: Failing tests** (mock `isAdmin`, file store, local storage like existing admin action tests): unauthorized → 401; bad slug → invalid "the image needs a kebab-case id first"; fixture gif source → ok with `entry.video`; source deleted in every case.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** tests + `npm run build`; confirm in `.next/server/app/api/admin/process-video` trace (`.nft.json`) that the ffmpeg binary is included and the route is not prerendered (`await connection()` if needed).
- [ ] **Step 5: Commit** "Add the admin route that processes uploaded clips".

### Task 5: Admin editor uploads clips

**Files:**
- Modify: `components/admin/page-editor/upload.ts`, `components/admin/page-editor/upload-slot.tsx`, the editor's image row that shows the uploaded image (find where `UploadSlot` is used) for a "Motion" tag
- Create: `components/admin/page-editor/clip-metadata.ts`
- Test: `tests/admin/upload.test.ts` (or the existing page-editor upload test)

**Interfaces:**
- Produces: `readClipMetadata(file: File): Promise<{ width: number; height: number; durationMs: number | null }>` — `<video>` `loadedmetadata` for video types (5 s timeout → throw), `createImageBitmap` for GIF (`durationMs: null`).
- `uploadImage` branches on `isMotionType(file.type)` (also `.mov` with empty type): size cap 100 MB → `"The file is larger than 100 MB."`; client checks via `readClipMetadata` + motion rules (skip duration when null; if metadata can't be read, upload anyway and let the server decide); upload path `uploads/${slug}/${imageId}.${ext}`; then `fetch("/api/admin/process-video/", POST JSON)`; 401 → `{status:"unauthorized"}`. Still path unchanged.
- Upload slot: `accept` adds `image/gif,video/mp4,video/quicktime,video/webm,.mov`; copy: "Drop a 16:10 image or clip, or pick one" / "Images 2560×1600 · at least 1280px — clips at least 960px, up to 60 s". Busy text "Processing…" after the upload finishes for clips.
- Motion tag: `type-label` "Motion" next to the image when `entry.video` is set.

- [ ] **Step 1: Failing tests:** a 101 MB clip refused with the 100 MB message; a gif goes to `/api/admin/process-video/` (mock `fetch`/`upload`), a png still goes to `processUploadAction`; 401 from the route → unauthorized.
- [ ] **Step 2–4:** run → FAIL, implement, `npx vitest run tests/admin` + `npm run lint` → PASS.
- [ ] **Step 5: Commit** "Upload clips from the page editor".

### Task 6: Playback on the site

**Files:**
- Create: `components/work/motion-view.tsx` (client), `tests/ui/motion-view.test.tsx`
- Modify: `components/work/media-figure.tsx` (`still?: boolean` prop; motion when `media.image.video && !still`), `components/home/selected-work.tsx` (`still`), `components/work/media-viewer.tsx` (thumbnails `still`; main stage plays), `app/(work)/system/page.tsx` (specimen `still`), `tests/ui/work.test.tsx`

**Interfaces:**
- Produces: `MotionView({ image: ResolvedImage & { video: MotionVideo }, alt: string, className?: string, eager?: boolean })`. Poster = `renditionUrl(key, closest width ≥ 1280 or the largest, "jpg", baseUrl)`. Server render: `<video controls muted loop playsInline preload="none" poster=…>`; after mount remove `controls`, add the overlay button. `eager` (viewer) plays on mount unless reduced motion.
- Button: bottom-right, `aria-label` "Pause animation"/"Play animation", visible on hover/focus, always on `(hover: none)`; ≥ 24px target.

- [ ] **Step 1: Failing tests** (jsdom; stub `IntersectionObserver`, `matchMedia`, `HTMLMediaElement.prototype.play/pause`):
  - intersecting ≥ 0.5 → `play` called; leaving → `pause`.
  - reduced motion → intersecting does not call `play`; button reads "Play animation".
  - click pause, then re-enter view → `play` not called again.
  - `document.visibilityState = "hidden"` + `visibilitychange` → `pause`.
  - `MediaFigure` with a motion image renders `<video>`; with `still` renders `<picture>`; Selected work with a motion pin renders no `<video>`.
- [ ] **Step 2–4:** run → FAIL, implement, `npx vitest run tests/ui` → PASS.
- [ ] **Step 5: Commit** "Play clips in product pages and the viewer".

### Task 7: End-to-end, docs, visual check

**Files:**
- Create: `e2e-admin/fixtures/clip.gif` (960×600, ~1 s, generated once with ffmpeg and committed, < 200 KB)
- Modify: `e2e-admin/editor.spec.ts`, `CLAUDE.md` (media section: motion path, limits, ffmpeg-static tracing note)

- [ ] **Step 1:** e2e test: upload `clip.gif` into an images block, see the "Motion" tag, publish, open the product page, expect a `video[poster]` with an `.mp4` source; Selected work unaffected.
- [ ] **Step 2:** `npm run e2e:admin` → PASS; full `npm test`, `npm run e2e`, `npm run typecheck`, `npm run lint` → PASS.
- [ ] **Step 3: Controller visual check:** dev server, upload a real GIF and an iPhone screen recording (MOV) locally; screenshot product page (light/dark), viewer, reduced-motion emulation, phone width; confirm pause button and poster.
- [ ] **Step 4: Commit** "Cover clip uploads end to end and document the motion path".
- [ ] **Step 5:** run `npm run db:migrate` against production (Onur's env file flow), open PR into `v2`.
