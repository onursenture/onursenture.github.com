# Product-page images of any ratio — design

Date: 2026-11-18 · Branch `claude/image-ratio` from `v2` (a3cc58b) · Mockup: `2026-11-18-image-ratio-mockups/mockup.html` (open next to `countdo-appstore.jpg`)

## Why

Product-page images must be 16:10 within ±1% and at least 1280px wide (`lib/media/rules.ts`, `checkDimensions`). Preparing every image to that shape slows Onur down, and some material cannot meet it at all: a 2013 iPhone screenshot of count.do in the App Store is 640×960. Onur wants to upload any ratio and choose, with a preview, whether the image sits inside the familiar 16:10 slot or shows at its own shape.

## Goals

- Product-page images take any ratio from 1:3 to 3:1.
- Each non-16:10 image has a display setting: **Frame** or **Natural**, chosen in the admin from two live previews.
- Small images are accepted with a warning, never enlarged past their own size.

## Non-goals

- No cropping or focal point. Nothing is cut off.
- No change for images that are already 16:10 (within ±1%): they fill the slot as today, and the admin shows no choice for them.
- No change to Notes, Photos or Life images.

## Anti-goals

- Baking the mat into the file. The original is stored as uploaded; the mode is a setting.
- A filled slot that reads as broken or empty.

## Approaches considered

1. **Display setting on the image (chosen).** The file is stored and rendered at its own ratio; `display` decides how the page draws it. It can be changed any time without re-uploading; the viewer and og:image use the real image.
2. **Bake the frame at upload.** Produce a 16:10 file with the wash in its pixels. Changing the mode means re-uploading, and the dither texture blurs when renditions scale it. Rejected.
3. **Crop to 16:10.** Fast, but it cuts UI out of screenshots, which is the content that matters here. Rejected.

## Decisions (Onur, 2026-11-18)

- **Modes.** `Frame`: the image contained in the 16:10 slot, centred, inset 7% from every edge, on the **dither wash** (the same `PlaceholderWash` as the empty placeholder). `Natural`: the image at its own ratio, as wide as its cell allows, height capped (about 70dvh), left-aligned like today's figures.
- **Default.** A newly uploaded non-16:10 image starts as Frame. Natural is one click away.
- **Multi-column blocks.** Natural is allowed in 2- and 3-column blocks; cells align to the top and rows may differ in height.
- **Resolution.** Any width from 320px is accepted. Under 1280px the admin shows a warning line; on the page the image is never drawn larger than its own pixel size, so a small image sits smaller in the slot and stays sharp.
- **Storage.** `WorkImage.display?: "natural"`. Absent means Frame; 16:10 images ignore it.
- **Selected work.** Pins are always Frame, whatever the image's setting, so the home's three-across grid stays 16:10.
- **Admin preview.** When a non-16:10 image is picked, the image card shows two radio cards, Frame and Natural, each drawing the actual image the way the page will (the mockup's section 1). A line under them gives size and ratio (`640×960 · 2:3`) and, under 1280px, the warning. The cards draw from the picked file at once, so the choice can be made while the upload runs; it is part of the draft like any other field.

## What changes

- `lib/media/rules.ts`: product-page check takes 1:3–3:1 and ≥320px (the Notes limits); a separate soft check returns the under-1280 warning. The server (`processUploadAction`) and the browser pre-check (`components/admin/page-editor/upload.ts`) use the new rule.
- `content/work/types.ts` + `lib/content/schemas.ts`: optional `display: "natural"` on `WorkImage`.
- `components/work/media-figure.tsx`: three drawings for a real image — 16:10 (fill, as today), Frame (contained on the wash, inset, capped at intrinsic size) and Natural (own ratio, height cap). `fit` (the viewer) is unchanged. Selected work forces Frame.
- `components/work/blocks.tsx`: Natural figures in multi-column grids align to the top.
- Admin: `upload-slot.tsx` copy no longer asks for 16:10 ("Drop a PNG, JPEG or HEIC, or pick one" · "Any shape; 2560px wide looks sharpest"); `image-card.tsx` gains the Frame/Natural cards and the size line; thumbnails in the image card and the pins editor show the image contained in 16:10 instead of cropped.
- Docs: the 16:10 lines in `CLAUDE.md` (Work images, Media).
- Tests: `tests/media/rules.test.ts` and `process.test.ts` (4:3 now accepted; 4:1 and 200px still refused); MediaFigure markup for the three drawings and the pin override; e2e-admin: the 4:3 fixture uploads, the cards appear, Natural is saved and published, and the page shows it.

## Left to the builder

- The exact Natural height cap and how the intrinsic-size cap is expressed in CSS.
- Viewer thumbnails (`aspect-[4/3]`, cover) may stay as they are.
- Whether the local preview is an object URL or a canvas.
