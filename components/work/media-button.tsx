"use client";

import { createContext, useContext, useSyncExternalStore } from "react";
import { cx } from "@/lib/cx";
import { MediaFigure, type MediaFigureProps, figureDrawing, figureLabel, isMotion } from "./media-figure";

// Opens the viewer at an image. ProductBrowser provides it; outside one (and
// before hydration) the button is inert.
export const OpenFigureContext = createContext<((id: string) => void) | null>(null);

const subscribeNever = () => () => {};

// A figure that opens the viewer (?fig=<id>).
export function MediaButton(figure: MediaFigureProps) {
  const open = useContext(OpenFigureContext);
  const mounted = useSyncExternalStore(subscribeNever, () => true, () => false);
  const { media } = figure;
  const label = `${figureLabel(media)}, open in viewer`;
  if (isMotion(media, figure.still)) {
    // A clip has its own pause/play button, and a button can't hold another
    // one: the opener is a sibling overlay instead (the pause button sits above it at z-10; the wrapper's `group` reveals it on hover). It appears after mount so
    // the native controls stay usable with no JS.
    return (
      <div className={cx("group relative", figureDrawing(media, figure.frame) === "natural" && "w-fit max-w-full")}>
        <MediaFigure {...figure} />
        {mounted ? (
          <button
            type="button"
            data-media={media.id}
            onClick={() => open?.(media.id)}
            aria-label={label}
            className="absolute inset-0 cursor-zoom-in"
          />
        ) : null}
      </div>
    );
  }
  return (
    <button
      type="button"
      data-media={media.id}
      onClick={() => open?.(media.id)}
      aria-label={label}
      className={cx("block cursor-zoom-in text-left", figureDrawing(media, figure.frame) === "natural" ? "w-fit max-w-full" : "w-full")}
    >
      <MediaFigure {...figure} />
    </button>
  );
}
