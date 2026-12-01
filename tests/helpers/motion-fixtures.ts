import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { ffmpegPath } from "@/lib/media/ffmpeg";

const run = promisify(execFile);

export interface ClipOptions {
  size: string;
  seconds: number;
  format: "mp4" | "gif" | "mov" | "webm";
  audio?: boolean;
  hlg?: boolean;
  rotate90?: boolean;
}

let counter = 0;

/** Builds a synthetic clip with the bundled ffmpeg and returns its path. */
export async function makeClip(dir: string, opts: ClipOptions): Promise<string> {
  const { size, seconds, format, audio = false, hlg = false, rotate90 = false } = opts;
  const out = join(dir, `clip-${counter++}.${format}`);
  const args = ["-hide_banner", "-v", "error", "-y", "-f", "lavfi", "-i", `testsrc2=size=${size}:rate=25:duration=${seconds}`];
  if (audio) args.push("-f", "lavfi", "-i", `sine=frequency=440:duration=${seconds}`);

  if (format === "gif") {
    // testsrc2 rounds odd sizes to even; scale afterwards so odd GIFs stay odd.
    args.push("-vf", `scale=${size.replace("x", ":")}:flags=neighbor`, out);
  } else if (format === "webm") {
    args.push("-c:v", "libvpx-vp9", "-b:v", "1M", "-pix_fmt", "yuv420p", out);
  } else {
    args.push("-c:v", "libx264", "-preset", "ultrafast");
    if (hlg) {
      args.push("-pix_fmt", "yuv420p10le", "-profile:v", "high10", "-color_trc", "arib-std-b67", "-color_primaries", "bt2020", "-colorspace", "bt2020nc");
    } else {
      args.push("-pix_fmt", "yuv420p");
    }
    if (audio) args.push("-c:a", "aac", "-shortest");
    args.push(out);
  }
  await run(ffmpegPath(), args);

  if (!rotate90) return out;
  // Rotation lives in the container's display matrix: remux with the input option.
  const rotated = join(dir, `clip-${counter++}-rot.${format}`);
  await run(ffmpegPath(), ["-hide_banner", "-v", "error", "-y", "-display_rotation", "90", "-i", out, "-c", "copy", rotated]);
  return rotated;
}
