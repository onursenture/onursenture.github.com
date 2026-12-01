import { describe, expect, it } from "vitest";
import { toMediaEntry } from "@/lib/images/lookup";
import { checkMotionDimensions, checkMotionDuration, isMotionType, MOTION_HINT, MOTION_MAX_BYTES, MOTION_MAX_MS, MOTION_MIN_WIDTH, MOTION_TYPES } from "@/lib/media/rules";

describe("motion rules", () => {
  it("name the accepted types and limits", () => {
    expect(MOTION_TYPES).toEqual(["image/gif", "video/mp4", "video/quicktime", "video/webm"]);
    expect(MOTION_MAX_BYTES).toBe(100 * 1024 * 1024);
    expect(MOTION_MIN_WIDTH).toBe(960);
    expect(MOTION_MAX_MS).toBe(60_000);
    expect(MOTION_HINT).toBe("Use a GIF, MP4, MOV or WebM.");
  });
  it("accept 16:10 from 960px wide", () => {
    expect(checkMotionDimensions(960, 600)).toBeNull();
    expect(checkMotionDimensions(1920, 1200)).toBeNull();
    expect(checkMotionDimensions(961, 601)).toBeNull();
  });
  it("reject small clips and other ratios with the reason", () => {
    expect(checkMotionDimensions(800, 500)).toBe("The clip is 800px wide; it needs at least 960px.");
    expect(checkMotionDimensions(1080, 1920)).toBe("The clip is 1080×1920; it must be 16:10, for example 1920×1200.");
  });
  it("cap the duration at 60 s", () => {
    expect(checkMotionDuration(60_000)).toBeNull();
    expect(checkMotionDuration(75_000)).toBe("The clip is 75 s long; motion items are at most 60 s.");
  });
  it("recognise motion types", () => {
    expect(isMotionType("video/quicktime")).toBe(true);
    expect(isMotionType("image/png")).toBe(false);
  });
});

describe("toMediaEntry", () => {
  const base = { key: "k", baseUrl: "https://x/k", width: 1920, height: 1200, widths: [640] };
  it("keeps a video when set and omits it otherwise", () => {
    const video = { url: "https://x/k.mp4", width: 1920, height: 1200, durationMs: 4000, bytes: 123 };
    expect(toMediaEntry({ ...base, video }).video).toEqual(video);
    expect(toMediaEntry(base)).not.toHaveProperty("video");
    expect(toMediaEntry({ ...base, video: null })).not.toHaveProperty("video");
  });
});
