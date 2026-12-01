"use client";

import { type CSSProperties, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { cx } from "@/lib/cx";
import type { MotionVideo } from "@/lib/content/store";
import { renditionUrl } from "@/lib/images/plan";
import type { ResolvedImage } from "@/lib/work/derive";

const subscribeNever = () => () => {};

// The poster: the first rendition at least 1280px wide, else the largest.
function posterUrl(image: ResolvedImage): string {
  const width = image.widths.find((w) => w >= 1280) ?? image.widths[image.widths.length - 1] ?? image.width;
  return renditionUrl(image.key, width, "jpg", image.baseUrl);
}

// A looping product clip. Server-rendered (and with no JS) it is a poster with
// native controls. Once mounted the controls go and a small pause/play button
// takes over. It plays while at least half visible and the tab is shown, stops
// otherwise, and never autoplays under prefers-reduced-motion. A choice made
// with the button sticks. `eager` (the viewer) plays on mount instead of
// waiting to scroll into view.
//
// The button is a sibling overlay of the video, not part of it, so a parent
// that wraps the figure in a button never ends up with nested buttons: render
// MotionView outside that button (see MediaButton).
export function MotionView({
  image,
  alt,
  className,
  style,
  wrapperClassName,
  eager = false,
}: {
  image: ResolvedImage & { video: MotionVideo };
  alt: string;
  className?: string;
  // Sizes the <video> itself (Frame caps it at its own pixels).
  style?: CSSProperties;
  // Extra classes for the relative wrapper the pause button positions against.
  // Pass `w-fit` when the clip is narrower than its slot, so the button sits on
  // the clip's own corner.
  wrapperClassName?: string;
  eager?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const mounted = useSyncExternalStore(subscribeNever, () => true, () => false);
  const [playing, setPlaying] = useState(false);
  // Held in refs so the observers read the latest values without re-subscribing.
  const sync = useRef<(() => void) | null>(null);
  const manual = useRef<"play" | "pause" | null>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const reducedQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    let inView = eager;
    let hidden = document.visibilityState === "hidden";
    let reduced = reducedQuery.matches;
    let want = false;

    const apply = () => {
      // A manual Play overrides reduced motion; a manual Pause overrides everything.
      const allowed = manual.current === "play" || !reduced;
      const next = manual.current !== "pause" && allowed && inView && !hidden;
      if (next === want) return;
      want = next;
      if (next) {
        // A refused play (iOS Low Power Mode) must not leave the button saying
        // "Pause": undo the wish so one tap plays, and a tap then counts as manual.
        video.play()?.catch(() => {
          if (!want) return;
          want = false;
          setPlaying(false);
        });
      } else video.pause();
      setPlaying(next);
    };
    sync.current = apply;

    const onVisibility = () => {
      hidden = document.visibilityState === "hidden";
      apply();
    };
    const onReduced = (event: MediaQueryListEvent) => {
      reduced = event.matches;
      apply();
    };
    reducedQuery.addEventListener("change", onReduced);
    document.addEventListener("visibilitychange", onVisibility);

    let observer: IntersectionObserver | null = null;
    if (!eager) {
      observer = new IntersectionObserver(
        (entries) => {
          const entry = entries[entries.length - 1];
          inView = entry.isIntersecting && entry.intersectionRatio >= 0.5;
          apply();
        },
        { threshold: [0, 0.5] },
      );
      observer.observe(video);
    }
    apply();

    return () => {
      sync.current = null;
      observer?.disconnect();
      reducedQuery.removeEventListener("change", onReduced);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [eager]);

  function toggle() {
    manual.current = playing ? "pause" : "play";
    sync.current?.();
  }

  return (
    <span className={cx("group relative block", wrapperClassName)}>
      <video
        ref={videoRef}
        src={image.video.url}
        poster={posterUrl(image)}
        width={image.video.width}
        height={image.video.height}
        aria-label={alt || undefined}
        controls={!mounted}
        muted
        loop
        playsInline
        preload="none"
        className={cx(!mounted && "pointer-events-auto", className)}
        style={style}
      />
      {mounted ? (
        <button
          type="button"
          onClick={toggle}
          aria-label={playing ? "Pause animation" : "Play animation"}
          className="pointer-events-auto absolute right-2 bottom-2 z-10 inline-flex min-h-6 min-w-6 items-center justify-center border bg-bg px-1.5 type-label text-fg opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
        >
          {playing ? "Pause" : "Play"}
        </button>
      ) : null}
    </span>
  );
}
