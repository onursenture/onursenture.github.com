// @vitest-environment jsdom
import { type ComponentProps, act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MediaButton } from "@/components/work/media-button";
import { MotionView } from "@/components/work/motion-view";
import type { ImageView } from "@/lib/work/derive";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const image = {
  key: "media/work/primeone/hero-abcd1234",
  width: 1920,
  height: 1200,
  widths: [640, 1280, 1920],
  baseUrl: "https://blob.example/media/work/primeone/hero-abcd1234",
  video: { url: "https://blob.example/media/work/primeone/hero-abcd1234.mp4", width: 1920, height: 1200, durationMs: 4000, bytes: 1000 },
};

let observers: Array<{ cb: IntersectionObserverCallback; el: Element | null }> = [];
let reduced = false;
let mediaListeners: Array<(e: { matches: boolean }) => void> = [];
const play = vi.fn(() => Promise.resolve());
const pause = vi.fn();

beforeEach(() => {
  observers = [];
  mediaListeners = [];
  reduced = false;
  play.mockClear();
  pause.mockClear();
  HTMLMediaElement.prototype.play = play;
  HTMLMediaElement.prototype.pause = pause;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      entry: (typeof observers)[number];
      constructor(cb: IntersectionObserverCallback) {
        this.entry = { cb, el: null };
        observers.push(this.entry);
      }
      observe(el: Element) {
        this.entry.el = el;
      }
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({
    get matches() {
      return reduced;
    },
    addEventListener: (_: string, fn: (e: { matches: boolean }) => void) => mediaListeners.push(fn),
    removeEventListener: () => {},
  }));
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
});

const roots: Array<ReturnType<typeof createRoot>> = [];

afterEach(() => {
  act(() => roots.splice(0).forEach((root) => root.unmount()));
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

function mount(node: React.ReactElement) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  act(() => root.render(node));
  return host;
}

const motion = (props: Partial<ComponentProps<typeof MotionView>> = {}) => mount(<MotionView image={image} alt="Hero" {...props} />);
const see = (ratio: number) => act(() => observers[0].cb([{ isIntersecting: ratio > 0, intersectionRatio: ratio } as IntersectionObserverEntry], {} as IntersectionObserver));
const button = (host: HTMLElement) => host.querySelector("button") as HTMLButtonElement;

describe("MotionView", () => {
  it("server-renders a poster video with native controls", () => {
    const markup = renderToStaticMarkup(<MotionView image={image} alt="Hero" />);
    expect(markup).toContain("<video");
    expect(markup).toContain("controls");
    // Frame's inset span is pointer-events-none and that is inherited, so the controls need it back.
    expect(markup).toMatch(/<video[^>]*class="[^"]*pointer-events-auto/);
    expect(markup).toContain("preload=\"none\"");
    expect(markup).toContain('poster="https://blob.example/media/work/primeone/hero-abcd1234-1280.jpg"');
    expect(markup).not.toContain("<button");
  });

  it("drops the native controls once mounted and plays at half visible, pauses when leaving", () => {
    const host = motion();
    expect(host.querySelector("video")?.hasAttribute("controls")).toBe(false);
    expect(host.querySelector("video")?.className).not.toContain("pointer-events-auto");
    see(0.3);
    expect(play).not.toHaveBeenCalled();
    see(0.6);
    expect(play).toHaveBeenCalledTimes(1);
    expect(button(host).getAttribute("aria-label")).toBe("Pause animation");
    see(0.1);
    expect(pause).toHaveBeenCalled();
    expect(button(host).getAttribute("aria-label")).toBe("Play animation");
  });

  it("puts wrapperClassName on the relative wrapper and style on the video", () => {
    const markup = renderToStaticMarkup(<MotionView image={image} alt="Hero" wrapperClassName="w-fit" style={{ maxWidth: 886 }} />);
    expect(markup).toMatch(/<span class="group relative block w-fit"><video[^>]*style="max-width:886px"/);
  });

  it("goes back to Play animation when the browser refuses to play, and one tap retries", async () => {
    const host = motion();
    play.mockImplementationOnce(() => Promise.reject(new Error("NotAllowedError")));
    await act(async () => {
      see(1);
    });
    expect(button(host).getAttribute("aria-label")).toBe("Play animation");
    act(() => button(host).click());
    expect(play).toHaveBeenCalledTimes(2);
    expect(button(host).getAttribute("aria-label")).toBe("Pause animation");
  });

  it("does not autoplay under reduced motion, and Play still works", () => {
    reduced = true;
    const host = motion();
    see(1);
    expect(play).not.toHaveBeenCalled();
    expect(button(host).getAttribute("aria-label")).toBe("Play animation");
    act(() => button(host).click());
    expect(play).toHaveBeenCalledTimes(1);
  });

  it("reacts to the reduced-motion preference changing", () => {
    const host = motion();
    see(1);
    expect(play).toHaveBeenCalledTimes(1);
    reduced = true;
    act(() => mediaListeners.forEach((fn) => fn({ matches: true })));
    expect(pause).toHaveBeenCalled();
    expect(button(host).getAttribute("aria-label")).toBe("Play animation");
  });

  it("keeps a user pause when the clip scrolls back into view", () => {
    const host = motion();
    see(1);
    act(() => button(host).click());
    expect(pause).toHaveBeenCalled();
    see(0.1);
    play.mockClear();
    see(1);
    expect(play).not.toHaveBeenCalled();
  });

  it("pauses while the tab is hidden and resumes when it returns", () => {
    motion();
    see(1);
    play.mockClear();
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    expect(pause).toHaveBeenCalled();
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    expect(play).toHaveBeenCalledTimes(1);
  });

  it("plays on mount when eager, without waiting to scroll into view", () => {
    motion({ eager: true });
    expect(play).toHaveBeenCalledTimes(1);
    expect(observers).toHaveLength(0);
  });

  it("eager still honours reduced motion", () => {
    reduced = true;
    motion({ eager: true });
    expect(play).not.toHaveBeenCalled();
  });
});

describe("MediaButton with a Frame clip", () => {
  it("lifts the pass-through media layer above the opener while the pause button takes clicks", () => {
    const media: ImageView = {
      id: "hero", caption: "Hero", credits: [], fig: 1, label: "FIG. 01", context: "",
      image: { ...image, width: 886, height: 1920, video: { ...image.video, width: 886, height: 1920 } },
    };
    const host = mount(<MediaButton media={media} sizes="100vw" />);
    const opener = host.querySelector("button[data-media]") as HTMLElement;
    const pauser = Array.from(host.querySelectorAll("button")).find((b) => b !== opener) as HTMLElement;
    const layer = pauser.closest("span.z-10") as HTMLElement;
    expect(layer.className).toContain("pointer-events-none");
    expect(pauser.className).toContain("pointer-events-auto");
    expect(host.querySelectorAll("button button")).toHaveLength(0);
  });
});

describe("MediaButton with a clip", () => {
  const media: ImageView = { id: "hero", caption: "Hero", credits: [], image, fig: 1, label: "FIG. 01", context: "" };

  it("never nests the pause button inside the opener", () => {
    const host = mount(<MediaButton media={media} sizes="100vw" />);
    const buttons = Array.from(host.querySelectorAll("button"));
    expect(buttons.map((b) => b.getAttribute("aria-label")).sort()).toEqual(["FIG. 01 · Hero, open in viewer", "Play animation"]);
    expect(buttons.some((b) => b.querySelector("button"))).toBe(false);
  });

  it("keeps the pause button above the opener overlay and reveals it on hovering the wrapper", () => {
    const host = mount(<MediaButton media={media} sizes="100vw" />);
    const wrapper = host.firstElementChild as HTMLElement;
    const opener = wrapper.querySelector("button[data-media]") as HTMLElement;
    const pauser = Array.from(wrapper.querySelectorAll("button")).find((b) => b !== opener) as HTMLElement;
    expect(opener.className).toContain("inset-0");
    expect(opener.className).not.toContain("z-10");
    expect(pauser.className).toContain("z-10");
    expect(wrapper.className).toContain("group");
    // The pause button is not a descendant of the opener, so a click on it cannot open the viewer.
    const open = vi.fn();
    opener.addEventListener("click", open);
    act(() => pauser.click());
    expect(open).not.toHaveBeenCalled();
  });
});
