import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { extractPoster, ffmpegPath, MotionTimeout, MotionUnreadable, probeMotion, transcodeMotion } from "@/lib/media/ffmpeg";
import { makeClip } from "../helpers/motion-fixtures";

const run = promisify(execFile);
vi.setConfig({ testTimeout: 60_000 });
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "motion-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function transcode(input: string) {
  const probe = await probeMotion(input);
  const output = join(dir, "out.mp4");
  const size = await transcodeMotion(input, output, probe);
  return { probe, output, size };
}

describe("probeMotion", () => {
  it("reads size, duration and flags of an SDR mp4", async () => {
    const p = await probeMotion(await makeClip(dir, { size: "960x600", seconds: 1, format: "mp4" }));
    expect(p).toMatchObject({ width: 960, height: 600, hdr: false, hasAudio: false });
    expect(Math.abs(p.durationMs - 1000)).toBeLessThanOrEqual(100);
  });

  it("reads the frame rate", async () => {
    const p = await probeMotion(await makeClip(dir, { size: "960x600", seconds: 1, format: "mp4" }));
    expect(p.fps).toBe(25);
  });

  it("detects audio", async () => {
    const p = await probeMotion(await makeClip(dir, { size: "960x600", seconds: 1, format: "mp4", audio: true }));
    expect(p.hasAudio).toBe(true);
  });

  it("detects HLG as hdr", async () => {
    const p = await probeMotion(await makeClip(dir, { size: "960x600", seconds: 1, format: "mov", hlg: true }));
    expect(p.hdr).toBe(true);
  });

  it("reports displayed size with rotation applied", async () => {
    const p = await probeMotion(await makeClip(dir, { size: "1920x1200", seconds: 1, format: "mp4", rotate90: true }));
    expect(p).toMatchObject({ width: 1200, height: 1920 });
  });

  it("throws MotionUnreadable when there is no video stream", async () => {
    const wav = join(dir, "a.wav");
    await run(ffmpegPath(), ["-v", "error", "-f", "lavfi", "-i", "sine=duration=1", wav]);
    await expect(probeMotion(wav)).rejects.toBeInstanceOf(MotionUnreadable);
    await expect(probeMotion(join(dir, "missing.mp4"))).rejects.toBeInstanceOf(MotionUnreadable);
  });
});

describe("transcodeMotion", () => {
  it("rounds an odd gif to even dimensions and keeps the ratio", async () => {
    const { probe, output, size } = await transcode(await makeClip(dir, { size: "961x601", seconds: 1, format: "gif" }));
    expect(probe).toMatchObject({ width: 961, height: 601 });
    expect(size.width % 2).toBe(0);
    expect(size.height % 2).toBe(0);
    expect(Math.abs(size.width / size.height / 1.6 - 1)).toBeLessThan(0.01);
    expect(await probeMotion(output)).toMatchObject(size);
  });

  it("caps the longer side at 1920 and keeps a portrait source's ratio", async () => {
    const { size } = await transcode(await makeClip(dir, { size: "1200x1920", seconds: 1, format: "mp4" }));
    expect(size).toEqual({ width: 1200, height: 1920 });
    const big = await transcode(await makeClip(dir, { size: "2400x3840", seconds: 1, format: "mp4" }));
    expect(big.size).toEqual({ width: 1200, height: 1920 });
  });

  it("caps a landscape source at 1920 wide", async () => {
    const { size, output } = await transcode(await makeClip(dir, { size: "2560x1600", seconds: 1, format: "mp4" }));
    expect(size).toEqual({ width: 1920, height: 1200 });
    expect(await probeMotion(output)).toMatchObject(size);
  });

  it("never upscales", async () => {
    const { size } = await transcode(await makeClip(dir, { size: "960x600", seconds: 1, format: "mp4" }));
    expect(size).toEqual({ width: 960, height: 600 });
  });

  it("drops audio", async () => {
    const { probe, output } = await transcode(await makeClip(dir, { size: "960x600", seconds: 1, format: "mp4", audio: true }));
    expect(probe.hasAudio).toBe(true);
    expect((await probeMotion(output)).hasAudio).toBe(false);
  });

  it("tone-maps HLG to bt709 SDR", async () => {
    const { probe, output } = await transcode(await makeClip(dir, { size: "960x600", seconds: 1, format: "mov", hlg: true }));
    expect(probe.hdr).toBe(true);
    expect((await probeMotion(output)).hdr).toBe(false);
    const info = await run(ffmpegPath(), ["-hide_banner", "-i", output]).catch((e: { stderr: string }) => e);
    expect((info as { stderr: string }).stderr).toContain("bt709");
    expect((info as { stderr: string }).stderr).toContain("yuv420p");
    expect((info as { stderr: string }).stderr).toContain("High");
  });

  it("downsizes a 2560x1600 HLG source to 1920x1200 bt709", async () => {
    const { size, output } = await transcode(await makeClip(dir, { size: "2560x1600", seconds: 1, format: "mov", hlg: true }));
    expect(size).toEqual({ width: 1920, height: 1200 });
    expect(await probeMotion(output)).toMatchObject({ width: 1920, height: 1200, hdr: false });
    const info = await run(ffmpegPath(), ["-hide_banner", "-i", output]).catch((e: { stderr: string }) => e);
    expect((info as { stderr: string }).stderr).toContain("bt709");
  });

  it("leaves a low frame rate alone", async () => {
    const { output } = await transcode(await makeClip(dir, { size: "960x600", seconds: 1, format: "mp4" }));
    expect((await probeMotion(output)).fps).toBe(25);
  });

  it("outputs the displayed orientation of a rotated source", async () => {
    const { size } = await transcode(await makeClip(dir, { size: "1920x1200", seconds: 1, format: "mp4", rotate90: true }));
    expect(size).toEqual({ width: 1200, height: 1920 });
  });

  it("caps frame rate at 30", async () => {
    const src = join(dir, "60.mp4");
    await run(ffmpegPath(), ["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=960x600:rate=60:duration=1", "-pix_fmt", "yuv420p", src]);
    const { output } = await transcode(src);
    expect((await probeMotion(src)).fps).toBe(60);
    const fps = (await probeMotion(output)).fps;
    expect(fps).toBeGreaterThan(0);
    expect(fps).toBeLessThanOrEqual(30);
  });
});

describe("run limit", () => {
  it("kills ffmpeg and throws MotionTimeout when the budget is spent", async () => {
    const src = await makeClip(dir, { size: "960x600", seconds: 1, format: "mp4" });
    await expect(probeMotion(src, { timeoutMs: 1 })).rejects.toBeInstanceOf(MotionTimeout);
  });
});

describe("extractPoster", () => {
  it("returns a PNG as wide as the transcode", async () => {
    const src = await makeClip(dir, { size: "2560x1600", seconds: 1, format: "mp4" });
    const probe = await probeMotion(src);
    const poster = await extractPoster(src, probe);
    const meta = await sharp(poster).metadata();
    expect(meta.format).toBe("png");
    expect(meta.width).toBe(1920);
    expect(meta.height).toBe(1200);
  });
});
