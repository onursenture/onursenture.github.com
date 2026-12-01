"use client";

import { type CSSProperties, useId } from "react";
import { CONTAINED_MEDIA_CLASS, frameStyle, naturalStyle } from "@/components/work/media-figure";
import { PlaceholderWash } from "@/components/ui/dither";
import { cx } from "@/lib/cx";
import { isSixteenTen, ratioLabel, workSizeWarning } from "@/lib/media/rules";

// What the cards draw: the picked file (an object URL), or after a reload the
// uploaded entry's poster. `kind` says whether to draw a looping video.
export interface MediaPreview {
  url: string;
  width: number;
  height: number;
  kind: "image" | "clip";
}

function PreviewMedia({ preview, style }: { preview: MediaPreview; style: CSSProperties }) {
  if (preview.kind === "clip") {
    return <video src={preview.url} muted loop autoPlay playsInline aria-hidden="true" className={CONTAINED_MEDIA_CLASS} style={style} />;
  }
  // The picked file itself; not a page image.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={preview.url} alt="" className={CONTAINED_MEDIA_CLASS} style={style} />;
}

// Natural inside the card's stage: the page's sizing, with the stage's own
// height standing in for the page's 70dvh cap.
function stageNaturalStyle({ width, height }: MediaPreview): CSSProperties {
  return { ...naturalStyle({ width, height }), width: `min(${width}px, 100cqw, calc(100cqh * ${width / height}))` };
}

// Frame or Natural for a picked non-16:10 file, each card drawing the file the
// way the page will. 16:10 media fills the slot, so it gets no choice.
export function DisplayChoice({ preview, value, onChange }: { preview: MediaPreview; value: "frame" | "natural"; onChange: (value: "frame" | "natural") => void }) {
  const id = useId();
  if (isSixteenTen(preview.width, preview.height)) return null;
  const warning = workSizeWarning(preview.width);
  const options = [
    {
      value: "frame" as const,
      title: "Frame",
      hint: "In the 16:10 slot, on the wash",
      stage: (
        <span className="relative block aspect-[16/10] w-full overflow-hidden border border-line">
          <PlaceholderWash />
          <span className="absolute inset-[7%] z-10 flex items-center justify-center [container-type:size]">
            <PreviewMedia preview={preview} style={frameStyle(preview)} />
          </span>
        </span>
      ),
    },
    {
      value: "natural" as const,
      title: "Natural",
      hint: "Its own shape, height capped",
      stage: (
        <span className="flex aspect-[16/10] w-full items-start [container-type:size]">
          <PreviewMedia preview={preview} style={stageNaturalStyle(preview)} />
        </span>
      ),
    },
  ];
  return (
    <div className="flex flex-col gap-1.5">
      <fieldset className="min-w-0">
        <legend className="mb-1 type-label text-fg-muted">Show it</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {options.map((option) => (
            <label
              key={option.value}
              className={cx(
                "flex cursor-pointer flex-col gap-2 border border-line p-2.5 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent",
                value === option.value && "border-accent shadow-[inset_0_0_0_1px_var(--color-accent)]",
              )}
            >
              <input
                type="radio"
                name={`${id}-display`}
                checked={value === option.value}
                aria-labelledby={`${id}-${option.value}-title`}
                aria-describedby={`${id}-${option.value}-hint`}
                className="sr-only"
                onChange={() => onChange(option.value)}
              />
              <span className="flex items-start justify-between gap-2">
                <span className="flex flex-col">
                  <span id={`${id}-${option.value}-title`} className="type-body">
                    {option.title}
                  </span>
                  <span id={`${id}-${option.value}-hint`} className="type-label text-fg-muted">
                    {option.hint}
                  </span>
                </span>
                <span aria-hidden="true" className={cx("mt-1 size-3 shrink-0 rounded-full border", value === option.value ? "border-4 border-accent" : "border-fg-muted")} />
              </span>
              {option.stage}
            </label>
          ))}
        </div>
      </fieldset>
      <p className="type-meta text-fg-muted">
        {preview.width}×{preview.height} · {ratioLabel(preview.width, preview.height)}
      </p>
      {warning ? <p className="type-meta text-fg-muted">{warning}</p> : null}
    </div>
  );
}
