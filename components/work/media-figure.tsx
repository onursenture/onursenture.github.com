import type { CSSProperties, ReactNode } from "react";
import { PictureView } from "@/components/picture-view";
import { PlaceholderWash } from "@/components/ui/dither";
import { cx } from "@/lib/cx";
import { isSixteenTen } from "@/lib/media/rules";
import type { ImageView } from "@/lib/work/derive";
import { MotionView } from "./motion-view";

export interface MediaFigureProps {
  media: ImageView;
  sizes: string;
  // A ratio class that overrides 16:10 (the viewer's thumbnails: 4/3).
  ratio?: string;
  // The placeholder's caption; defaults to "FIG. 01 · Caption".
  label?: string;
  // No FIG label (thumbnails).
  bare?: boolean;
  // Fit inside the viewer stage instead of filling the width.
  fit?: boolean;
  priority?: boolean;
  // Show a motion item's poster instead of playing it (thumbnails, the home grid).
  still?: boolean;
  // Play a motion item on mount instead of when scrolled into view (the viewer stage).
  eager?: boolean;
  // Draw an off-ratio image in Frame whatever its own setting (Selected work).
  frame?: boolean;
  className?: string;
}

// The classes a contained (Frame or Natural) media element wears, shared with
// the admin's preview cards so they draw like the page.
export const CONTAINED_MEDIA_CLASS = "block h-auto border object-contain";

export type FigureDrawing = "fill" | "frame" | "natural";

// The pixels a media item is drawn from: a clip's own size (its poster shares
// the ratio), else the still's. Undefined for a placeholder.
function mediaSize(media: ImageView): { width: number; height: number } | undefined {
  const { image } = media;
  if (!image) return undefined;
  return image.video ?? image;
}

// How a figure is drawn. 16:10 media (and placeholders) fill the slot; any
// other shape is Frame (contained on the wash) unless the image asks for
// Natural. `forceFrame` wins over Natural.
export function figureDrawing(media: ImageView, forceFrame = false): FigureDrawing {
  const size = mediaSize(media);
  if (!size || isSixteenTen(size.width, size.height)) return "fill";
  if (forceFrame) return "frame";
  return media.display === "natural" ? "natural" : "frame";
}

// Frame: the media is contained in the slot's inset box (a size container, so
// cq units are the box's own size), centred, never larger than its own pixels.
export function frameStyle({ width, height }: { width: number; height: number }): CSSProperties {
  return {
    width: `min(100cqw, calc(100cqh * ${width / height}))`,
    maxWidth: width,
    maxHeight: height,
    aspectRatio: `${width} / ${height}`,
  };
}

// Natural: own ratio, a reserved box before load, never wider than its own
// pixels, the cell, or what the 70dvh height cap allows at its ratio.
export function naturalStyle({ width, height }: { width: number; height: number }): CSSProperties {
  return {
    width: `min(${width}px, calc(70dvh * ${width / height}))`,
    maxWidth: "100%",
    height: "auto",
    aspectRatio: `${width} / ${height}`,
  };
}

// Frame's stage: a 16:10 slot on the wash whose inset box (a size container,
// so cq units are the box's own size) holds the contained media. The page and
// the admin's preview cards both draw it.
export function FrameStage({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span data-drawing="frame" className={cx("relative block aspect-[16/10] w-full overflow-hidden border", className)}>
      <PlaceholderWash />
      <span className="pointer-events-none absolute inset-[7%] z-10 flex items-center justify-center [container-type:size]">{children}</span>
    </span>
  );
}

// True when the figure renders a playing clip rather than a picture.
export function isMotion(media: ImageView, still = false): boolean {
  return Boolean(media.image?.video) && !still;
}

export function figureLabel(media: ImageView): string {
  return media.caption ? `${media.label} · ${media.caption}` : media.label;
}

// A work image slot, 16:10 unless the media is another shape (see
// figureDrawing). It renders the image when one exists.
// Otherwise it is the labelled dither wash ("FIG. 01 · Tokens"): it stays live
// until Onur's image lands in images-src/work/<slug>/, so it must look
// intentional. Server- and client-safe: no manifest import.
export function MediaFigure({ media, sizes, ratio, label, bare = false, fit = false, priority = false, still = false, eager = false, frame = false, className }: MediaFigureProps) {
  const size = mediaSize(media);
  // The viewer and its thumbnails keep their own boxes.
  const drawing = fit || ratio ? "fill" : figureDrawing(media, frame);
  const mediaClass =
    drawing !== "fill"
      ? CONTAINED_MEDIA_CLASS
      : fit
        ? "mx-auto max-h-[62dvh] w-auto max-w-full border object-contain"
        : cx("w-full border object-cover object-top", ratio ?? "aspect-[16/10]");
  const style = size ? (drawing === "frame" ? frameStyle(size) : drawing === "natural" ? naturalStyle(size) : undefined) : undefined;

  let content: ReactNode = null;
  if (media.image?.video && !still) {
    content = (
      <MotionView
        image={{ ...media.image, video: media.image.video }}
        alt={media.caption ?? ""}
        eager={eager}
        className={cx(mediaClass, drawing === "fill" && className)}
        style={style}
        wrapperClassName={drawing === "fill" ? undefined : "w-fit max-w-full"}
      />
    );
  } else if (media.image) {
    content = (
      <PictureView
        image={media.image.key}
        entry={media.image}
        alt={media.caption ?? ""}
        sizes={sizes}
        priority={priority}
        className={cx(mediaClass, drawing === "fill" && className)}
        style={style}
      />
    );
  }
  if (content && drawing === "frame") {
    return <FrameStage className={className}>{content}</FrameStage>;
  }
  if (content) return content;
  return (
    <span
      className={cx(
        "relative block overflow-hidden border",
        fit ? "aspect-[16/10] max-h-[62dvh] w-full max-w-5xl" : cx("w-full", ratio ?? "aspect-[16/10]"),
        className,
      )}
    >
      <PlaceholderWash />
      {bare ? null : (
        <span aria-hidden="true" className="absolute bottom-2 left-2 max-w-[calc(100%-1rem)] truncate bg-bg px-1.5 type-label text-fg">
          {label ?? figureLabel(media)}
        </span>
      )}
    </span>
  );
}
