import { createHash } from "node:crypto";
import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MediaRecord } from "@/lib/content/store";
import { MotionTimeout, MotionUnreadable, extractPoster, probeMotion, transcodeMotion } from "./ffmpeg";
import { processImageWith, type UploadTarget } from "./process";
import { checkMotionDuration, checkWorkDimensions } from "./rules";
import type { MediaStorage } from "./storage";

const UNREADABLE = "The file is not a readable clip.";
const TOO_SLOW = "The clip took too long to process. Try a shorter or smaller clip.";

// One wall-clock budget for probe + transcode + poster together, shorter than
// the route's 300 s maxDuration. If Vercel killed the function instead, the
// route's finally would never run and the original would stay in Blob.
export const PROCESS_BUDGET_MS = 240_000;

// Turns an uploaded clip (GIF, MP4, MOV, WebM) into one MP4 plus the poster's
// AVIF/JPEG renditions under the same key. Every check runs before the first
// write, so a refused clip leaves storage untouched.
export async function processMotion(
  input: Buffer,
  target: UploadTarget,
  storage: MediaStorage,
  now: Date,
  options: { timeoutMs?: number } = {},
): Promise<{ ok: true; record: MediaRecord } | { ok: false; reason: string }> {
  const deadline = Date.now() + (options.timeoutMs ?? PROCESS_BUDGET_MS);
  const left = () => ({ timeoutMs: deadline - Date.now() });
  const dir = await mkdtemp(join(tmpdir(), "motion-"));
  try {
    const source = join(dir, "source");
    const output = join(dir, "out.mp4");
    await writeFile(source, input);

    let probe;
    try {
      probe = await probeMotion(source, left());
    } catch (error) {
      if (error instanceof MotionUnreadable) return { ok: false, reason: UNREADABLE };
      throw error;
    }
    // A duration of 0 means the container did not say (some WebM); the MP4 is checked below.
    const tooLong = probe.durationMs > 0 ? checkMotionDuration(probe.durationMs) : null;
    if (tooLong) return { ok: false, reason: tooLong };
    const badSize = checkWorkDimensions(probe.width, probe.height, "clip");
    if (badSize) return { ok: false, reason: badSize };

    const size = await transcodeMotion(source, output, probe, left());
    let mp4Probe;
    try {
      mp4Probe = await probeMotion(output, left());
    } catch (error) {
      if (error instanceof MotionUnreadable) return { ok: false, reason: UNREADABLE };
      throw error;
    }
    const mp4TooLong = checkMotionDuration(mp4Probe.durationMs);
    if (mp4TooLong) return { ok: false, reason: mp4TooLong };

    const poster = await extractPoster(source, probe, left());
    const key = `media/work/${target.slug}/${target.imageId}-${createHash("sha256").update(input).digest("hex").slice(0, 8)}`;
    // Dimensions were checked on the probe; the poster has the same frame.
    const image = await processImageWith(poster, { key: () => key, check: () => null }, storage, now);
    if (!image.ok) return image;

    const mp4 = await readFile(output);
    const url = await storage.putFile(`${key}.mp4`, mp4, "video/mp4");
    return {
      ok: true,
      record: { ...image.record, video: { url, width: size.width, height: size.height, durationMs: mp4Probe.durationMs, bytes: mp4.length } },
    };
  } catch (error) {
    if (error instanceof MotionTimeout) return { ok: false, reason: TOO_SLOW };
    throw error;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
