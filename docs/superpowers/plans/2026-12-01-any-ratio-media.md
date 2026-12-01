# Any-Ratio Product-Page Media Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Product-page images and clips of any ratio from 1:3 to 3:1 and any width from 320px are accepted, shown either Frame (contained in the 16:10 slot on the dither wash) or Natural (own ratio), chosen in the admin with live previews.

**Architecture:** One shared dimension rule replaces the 16:10 rules for stills and clips. The file keeps its own shape; a `WorkImage.display?: "natural"` setting decides the drawing in `MediaFigure` (fill for 16:10, Frame by default, Natural on request). The admin image card shows a size line, a soft warning and two preview cards.

**Tech Stack:** Next.js 16, React, Tailwind, Vitest (jsdom per file), Playwright.

**Spec:** `docs/superpowers/specs/2026-11-18-image-ratio-design.md` (with its 2026-12-01 Clips section). Mockup: `docs/superpowers/specs/2026-11-18-image-ratio-mockups/mockup.html`.

## Global Constraints

- Accepted shape for product-page stills AND clips: ratio 1:3 to 3:1, width ≥ 320px. Clips keep 60 s / 100 MB; stills keep 25 MB.
- 16:10 means within ±1% (existing `RATIO`/`TOLERANCE`); such media fill the slot as today and get no choice in the admin.
- Under 1280px wide: a warning in the admin, never a refusal. Nothing is ever drawn larger than its own pixel size.
- Frame: contained, centred, inset 7% from every edge of the 16:10 slot, on `PlaceholderWash`. Natural: own ratio, as wide as the cell allows, height capped at 70dvh, left-aligned. Default for non-16:10 is Frame.
- Storage: `WorkImage.display?: "natural"`; absent = Frame; ignored for 16:10 media.
- Selected work pins always draw Frame (and clips show their poster, as today).
- Clip transcode: the longer side is capped at 1920 (was: width), never upscaled, even dimensions.
- The pause button sits on the clip's own corner.
- No cropping, no focal point; Notes/Photos/Life unchanged; the viewer (`fit`) unchanged.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; no "Task N" in subjects.

## Review Focus

1. **Portrait phone recording 886×1920** → accepted, MP4 stays 886×1920, Frame draws it centred at full slot height minus inset. Test in Task 1 and Task 3.
2. **Already-published 16:10 images with no `display`** → render exactly as before (fill, `object-cover`, figure capped at own width). Test in Task 3.
3. **A slot that held a portrait clip set to Natural, replaced by a 16:10 image** → fills the slot; stale `display` ignored. Test in Task 3.
4. **A 640×960 still in a 3-column block, Natural** → cells align top, the image never exceeds 640px wide. Test in Task 3.
5. **Admin choice while the upload is still processing** → cards draw the picked file immediately; choosing Natural before processing finishes survives the upload result. Test in Task 4.

---

### Task 1: One shape rule for stills and clips

**Files:**
- Modify: `lib/media/rules.ts`, `lib/media/process.ts`, `lib/media/process-motion.ts`, `lib/media/ffmpeg.ts` (`outputSize`), `components/admin/page-editor/upload.ts`
- Test: `tests/media/rules.test.ts`, `tests/media/motion-rules.test.ts`, `tests/media/process.test.ts`, `tests/media/process-motion.test.ts`, `tests/media/ffmpeg.test.ts`, `tests/admin/upload.test.ts`

**Interfaces:**
- Produces (rules.ts): `WORK_MIN_WIDTH = 320`, `WORK_SHARP_WIDTH = 1280`, `checkWorkDimensions(width: number, height: number, kind: "image" | "clip"): string | null`, `workSizeWarning(width: number): string | null`, `isSixteenTen(width: number, height: number): boolean`, `ratioLabel(width: number, height: number): string`.
- Removes: `checkDimensions`, `MIN_WIDTH`, `checkMotionDimensions`, `MOTION_MIN_WIDTH` (update every importer; Notes/Photos rules untouched).

- [ ] **Step 1: Failing tests**
  - `checkWorkDimensions(640, 960, "image")` → `null`; `(886, 1920, "clip")` → `null`; `(2560, 1600, "image")` → `null`.
  - `(1600, 400, "image")` → `"The image is 1600×400; product-page images take ratios from 1:3 to 3:1."`; same for `"clip"` → `"The clip is 1600×400; product-page clips take ratios from 1:3 to 3:1."`
  - `(300, 200, "image")` → `"The image is 300px wide; it needs at least 320px."` (`"clip"` → `"The clip is …"`).
  - `workSizeWarning(640)` → `"Under 1280px wide: it shows at its own size, never enlarged."`; `(1280)` → `null`.
  - `isSixteenTen(2560, 1600)` true, `(1281, 800)` true (within 1%), `(1600, 1200)` false.
  - `ratioLabel(640, 960)` → `"2:3"`; `(2560, 1600)` → `"16:10"`; `(886, 1920)` → `"0.46:1"` (reduced terms > 32 fall back to `x.xx:1`, two decimals).
  - process.test: a 1600×1200 PNG now succeeds; 1600×400 and 300×200 are refused with the messages above.
  - process-motion.test: an 886×1920 mp4 succeeds and `record.video` is `{ width: 886, height: 1920, … }`; a 1600×400 clip is refused.
  - ffmpeg.test: 1200×1920 source → output 1200×1920; 2400×3840 → 1200×1920; 2560×1600 → 1920×1200.
  - upload.test: the client refuses 1600×400 with the same message and accepts a 640×960 still and a 480×854 clip.
- [ ] **Step 2:** `npx vitest run tests/media tests/admin` → FAIL.
- [ ] **Step 3:** Implement. `outputSize` scales so `max(w, h) ≤ 1920`.
- [ ] **Step 4:** same command + `npm run typecheck` → PASS.
- [ ] **Step 5: Commit** "Accept product-page media of any ratio from 1:3 to 3:1".

### Task 2: The display setting in content

**Files:**
- Modify: `content/work/types.ts` (`WorkImage.display?: "natural"`, with a comment), `lib/content/schemas.ts` (`display: z.literal("natural").optional()` on `workImageSchema`), `lib/work/derive.ts` only if `ImageView` doesn't already carry it.
- Test: the existing schema/validation test for work docs, `tests/work/*` for `ImageView.display`.

**Interfaces:** Produces `WorkImage.display?: "natural"` and `ImageView.display?: "natural"`.

- [ ] **Step 1:** tests: a work doc with `display: "natural"` validates; `display: "frame"` is rejected; `buildProductPage` keeps `display` on the image view.
- [ ] **Step 2–4:** FAIL → implement → `npx vitest run tests/content tests/work` PASS.
- [ ] **Step 5: Commit** "Store a Natural display setting on work images".

### Task 3: Frame and Natural on the site

**Files:**
- Modify: `components/work/media-figure.tsx`, `components/work/motion-view.tsx` (wrapper class prop so the button follows the clip's own box), `components/work/blocks.tsx`, `components/home/selected-work.tsx`, `app/(work)/system/page.tsx` (specimens for Frame and Natural)
- Test: `tests/ui/work.test.tsx`, `tests/ui/motion-view.test.tsx`, `tests/ui/home.test.tsx`

**Interfaces:**
- Consumes: `isSixteenTen` (Task 1), `ImageView.display` (Task 2).
- Produces: `figureDrawing(media: ImageView, forceFrame?: boolean): "fill" | "frame" | "natural"` exported from media-figure.tsx (placeholder → "fill"); `MediaFigureProps.frame?: boolean` (force Frame); `MotionView` prop `wrapperClassName?: string`.

- [ ] **Step 1: Failing tests** (render to markup like the existing work tests):
  - 16:10 image, no display → `figureDrawing` "fill"; markup unchanged from today (`object-cover`, `aspect-[16/10]`).
  - 640×960 image, no display → "frame": an `aspect-[16/10]` box containing the wash and the image with `object-contain`, inline style capping width ≤ 640px and height ≤ 960px, inset 7%.
  - same with `display: "natural"` → "natural": no wash, image `max-h-[70dvh]`, own ratio.
  - `display: "natural"` on a 16:10 image → "fill".
  - `frame` prop on a natural image (Selected work) → "frame"; Selected work markup for a 640×960 pin contains the wash and no `<video>`.
  - portrait clip 886×1920 in Frame → `<video>` inside the wash box, the pause button's wrapper is the clip's own box (not the slot).
  - blocks: figure `max-width` style only for "fill" and "natural" (frame figures fill the cell); the grid `<ul>` has `items-start`.
- [ ] **Step 2:** `npx vitest run tests/ui` → FAIL.
- [ ] **Step 3:** Implement. Follow the mockup's section 2 for Frame and Natural looks; keep `fit` (viewer) unchanged.
- [ ] **Step 4:** PASS + `npm run lint`.
- [ ] **Step 5: Commit** "Draw off-ratio media framed on the wash or at its own shape".

### Task 4: Admin preview cards and copy

**Files:**
- Modify: `components/admin/page-editor/upload-slot.tsx`, `components/admin/page-editor/image-card.tsx`, `components/admin/page-editor/page-editor.tsx`, `components/admin/pins-editor.tsx`
- Create: `components/admin/page-editor/display-choice.tsx`
- Test: `tests/admin/display-choice.test.tsx` (jsdom), `tests/admin/upload.test.ts` if the slot callback changes there

**Interfaces:**
- Consumes: `isSixteenTen`, `ratioLabel`, `workSizeWarning` (Task 1); `WorkImage.display` (Task 2); `MediaFigure`'s drawing classes or `figureDrawing` (Task 3) so previews match the page.
- Produces: `UploadSlot` prop `onPicked?: (preview: { url: string; width: number; height: number; kind: "image" | "clip" }) => void` (object URL of the picked file; revoked by the owner when replaced/unmounted); `DisplayChoice({ preview, value, onChange })` with `value: "frame" | "natural"`.

- [ ] **Step 1: Failing tests:**
  - `DisplayChoice` for 640×960 renders two radios labelled "Frame" and "Natural", Frame checked by default, and the line `"640×960 · 2:3"` plus the warning text; choosing Natural calls `onChange("natural")`.
  - For a 2560×1600 preview it renders nothing.
  - Image card: picking Natural sets `display: "natural"` on the draft image; picking Frame removes the key; a choice made before `onUploaded` fires is kept after it.
- [ ] **Step 2–4:** FAIL → implement → `npx vitest run tests/admin` PASS.
  - Upload slot copy: `"Drop an image or clip, or pick one"` / `"Any shape · 2560px wide looks sharpest · clips up to 60 s"`.
  - Thumbnails in image-card and pins-editor: `object-contain` inside the 16:10 box instead of `object-cover`.
  - Preview cards draw the picked file (video muted loop autoplay for clips, `<img>` for GIF/stills) and fall back to the uploaded entry's poster when no local file is around (e.g. after reload).
- [ ] **Step 5: Commit** "Choose Frame or Natural in the image card".

### Task 5: End to end, docs

**Files:**
- Modify: `e2e-admin/editor.spec.ts`, `e2e-admin/global-setup.ts` (generate a 480×854 1 s mp4 with `node_modules/ffmpeg-static/ffmpeg` into `.e2e-admin/fixtures/portrait.mp4`), `CLAUDE.md` (every 16:10/1280/960 line for work media), `docs/superpowers/specs/2026-12-01-motion-media-design.md` (one line: size rule superseded by the any-ratio design)

- [ ] **Step 1:** e2e: upload `four-three.png` (1600×1200) → the Frame/Natural cards appear, publish → product page figure contains the wash; upload `portrait.mp4` to another slot, choose Natural, publish → page shows a `<video>` with no wash and the "Motion" tag in admin; existing clip test still passes.
- [ ] **Step 2:** `npx next build` (never `npm run build`) then `npm run e2e:admin`, `npm test`, `npm run typecheck`, `npm run lint` → PASS. Run `npm run e2e` from a fresh `npx next build`.
- [ ] **Step 3: Commit** "Cover any-ratio uploads end to end and update the docs".
