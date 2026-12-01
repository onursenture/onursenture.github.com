import { execFile } from "node:child_process";
import ffmpegStatic from "ffmpeg-static";

/**
 * ffmpeg wrapper for motion uploads. The bundled static binary has no ffprobe,
 * so probing parses the stderr banner of `ffmpeg -i`.
 *
 * Preset timing, one-off local measurement (60 s 1920x1200 testsrc2, CRF 23,
 * bundled ffmpeg 6.0, 18-core Mac): medium 3.7 s, fast 3.4 s; medium pinned to
 * one thread (about what Vercel Hobby gives) 39 s. Medium fits the 90 s budget
 * with 2x+ headroom against the 300 s limit, so it is used.
 *
 * The bundled build has zscale, so HDR uses the zscale/tonemap chain. Every
 * chain drops frames (fps) and scales to the output size before anything else,
 * so the costly work (linearise, tonemap in float) runs on output-sized frames
 * at the capped rate, not on 4K / 60 fps source frames.
 */
const PRESET = "medium";
const MAX_SIDE = 1920;
const MAX_FPS = 30;
const MAX_BUFFER = 64 * 1024 * 1024;

export class MotionTimeout extends Error {
  constructor(message = "ffmpeg ran out of time.") {
    super(message);
    this.name = "MotionTimeout";
  }
}

export class MotionUnreadable extends Error {
  constructor(message = "Could not read a video stream from this file.") {
    super(message);
    this.name = "MotionUnreadable";
  }
}

export interface MotionProbe {
  /** Displayed size, rotation applied. */
  width: number;
  height: number;
  durationMs: number;
  hdr: boolean;
  hasAudio: boolean;
  /** Source frame rate from the stream line, or null when it does not say. */
  fps: number | null;
}

/** Wall-clock limit for one ffmpeg run, in ms. Past it ffmpeg is killed (SIGKILL) and MotionTimeout is thrown. */
export interface RunLimit {
  timeoutMs?: number;
}

export function ffmpegPath(): string {
  if (!ffmpegStatic) throw new Error("ffmpeg binary not found: the ffmpeg-static package did not install its binary for this platform.");
  return ffmpegStatic;
}

interface RunResult {
  stdout: Buffer;
  stderr: string;
  code: number | null;
}

/** Runs ffmpeg with an args array (no shell). Never rejects on a non-zero exit; rejects with MotionTimeout when killed for time. */
function runFfmpeg(args: string[], limit: RunLimit = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const timeout = limit.timeoutMs === undefined ? 0 : Math.max(1, Math.floor(limit.timeoutMs));
    execFile(ffmpegPath(), args, { encoding: "buffer", maxBuffer: MAX_BUFFER, timeout, killSignal: "SIGKILL" }, (error, stdout, stderr) => {
      if (error && (error as { killed?: boolean }).killed) return reject(new MotionTimeout());
      const code = error ? (typeof error.code === "number" ? error.code : null) : 0;
      if (error && code === null) return reject(error);
      resolve({ stdout, stderr: stderr.toString("utf8"), code });
    });
  });
}

export async function probeMotion(file: string, limit?: RunLimit): Promise<MotionProbe> {
  // `-i` with no output always exits 1 after printing the banner; that is expected.
  const { stderr } = await runFfmpeg(["-hide_banner", "-i", file], limit);

  const video = /^\s*Stream #\d+:\d+[^:]*: Video: (.*)$/m.exec(stderr);
  if (!video) throw new MotionUnreadable();
  const line = video[1];

  // Skip hex tags like "0x31637661" and bracketed SAR/DAR; take the first WxH.
  const dims = /(?:^|[\s,])(\d{2,5})x(\d{2,5})(?=[\s,\[]|$)/.exec(line);
  if (!dims) throw new MotionUnreadable();
  let width = Number(dims[1]);
  let height = Number(dims[2]);

  const rotation = /rotation of (-?[\d.]+) degrees/.exec(stderr);
  if (rotation && Math.round(Math.abs(Number(rotation[1]))) % 180 === 90) [width, height] = [height, width];

  const duration = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr);
  const durationMs = duration ? Math.round((Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3])) * 1000) : 0;

  // "29.97 fps" is the stream's average; "tbr" is the guess for variable-rate files.
  const rate = /([\d.]+) fps/.exec(line) ?? /([\d.]+) tbr/.exec(line);
  const fps = rate && Number(rate[1]) > 0 ? Number(rate[1]) : null;

  return {
    width,
    height,
    fps,
    durationMs,
    hdr: /smpte2084|arib-std-b67/.test(line),
    hasAudio: /^\s*Stream #\d+:\d+[^:]*: Audio:/m.test(stderr),
  };
}

const even = (n: number) => Math.max(2, Math.floor(n / 2) * 2);

function outputSize(probe: MotionProbe): { width: number; height: number } {
  // The longer side is capped, whatever the orientation; never upscaled.
  const scale = Math.min(1, MAX_SIDE / Math.max(probe.width, probe.height));
  const width = even(probe.width * scale);
  return { width, height: even(Math.round((width * probe.height) / probe.width)) };
}

/**
 * Filter chain shared by the transcode and the poster so both look identical.
 * Order matters for cost: cap the frame rate (never upsample), scale to the
 * output size, and only then, for HDR, linearise and tonemap.
 */
function videoFilter(probe: MotionProbe, size: { width: number; height: number }): string {
  const capFps = probe.fps !== null && probe.fps > MAX_FPS ? [`fps=${MAX_FPS}`] : [];
  if (!probe.hdr) return [...capFps, `scale=${size.width}:${size.height}:flags=lanczos`, "format=yuv420p"].join(",");
  return [
    ...capFps,
    // Resize in the source's own transfer and primaries; zscale keeps the tags the later steps need.
    `zscale=w=${size.width}:h=${size.height}:f=lanczos`,
    "zscale=t=linear:npl=100",
    "format=gbrpf32le",
    "zscale=p=bt709",
    "tonemap=tonemap=hable:desat=0",
    "zscale=t=bt709:m=bt709:r=tv",
    "format=yuv420p",
  ].join(",");
}

const BT709_TAGS = ["-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709"];

function failure(action: string, r: RunResult): Error {
  const tail = r.stderr.trim().split("\n").slice(-4).join(" | ");
  return new Error(`ffmpeg ${action} failed (exit ${r.code}): ${tail}`);
}

export async function transcodeMotion(input: string, output: string, probe: MotionProbe, limit?: RunLimit): Promise<{ width: number; height: number }> {
  const size = outputSize(probe);
  const args = [
    "-hide_banner", "-v", "error", "-y",
    "-i", input,
    "-map", "0:v:0",
    "-an",
    "-vf", videoFilter(probe, size),
    "-c:v", "libx264", "-preset", PRESET, "-crf", "23",
    "-profile:v", "high", "-pix_fmt", "yuv420p",
    ...BT709_TAGS,
    "-movflags", "+faststart",
    output,
  ];
  const r = await runFfmpeg(args, limit);
  if (r.code !== 0) throw failure("transcode", r);
  return size;
}

export async function extractPoster(input: string, probe: MotionProbe, limit?: RunLimit): Promise<Buffer> {
  const size = outputSize(probe);
  const r = await runFfmpeg([
    "-hide_banner", "-v", "error",
    "-i", input,
    "-map", "0:v:0",
    "-vf", videoFilter(probe, size),
    "-frames:v", "1",
    "-f", "image2pipe", "-c:v", "png",
    "pipe:1",
  ], limit);
  if (r.code !== 0 || r.stdout.length === 0) throw failure("poster", r);
  return r.stdout;
}
