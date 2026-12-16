import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, rmSync } from "node:fs";
import sharp from "sharp";
import { ffmpegPath } from "../lib/media/ffmpeg";

// A fresh store and the upload fixtures per run, starting with a 16:10 PNG, a 4:3 one, a full-page screenshot and a portrait clip.
export default async function globalSetup() {
  rmSync(".e2e-admin", { recursive: true, force: true });
  mkdirSync(".e2e-admin/fixtures", { recursive: true });
  const solid = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: "#2F55F5" } }).png();
  await solid(1280, 800).toFile(".e2e-admin/fixtures/wide.png");
  await solid(1600, 1200).toFile(".e2e-admin/fixtures/four-three.png");
  // A full-page screenshot's shape (about 1:1.9) for Crop: striped, so a scroll shows.
  const stripes = Array.from({ length: 9 }, (_, i) => `<rect y="${i * 305}" width="1440" height="153" fill="#111"/>`).join("");
  await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="2745"><rect width="1440" height="2745" fill="#2F55F5"/>${stripes}</svg>`)).png().toFile(".e2e-admin/fixtures/full-page.png");
  // A portrait clip (480x854, 1 s) for the Natural drawing.
  execFileSync(ffmpegPath(), ["-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=480x854:rate=24:duration=1", "-pix_fmt", "yuv420p", ".e2e-admin/fixtures/portrait.mp4"], { stdio: ["ignore", "ignore", "pipe"] });
  // Photos (Sprint 11): a JPEG with EXIF (camera, date and GPS) and one too small.
  copyFileSync("tests/fixtures/photos/exif-gps.jpg", ".e2e-admin/fixtures/exif-gps.jpg");
  await solid(800, 600).toFile(".e2e-admin/fixtures/small.png");
  // HEIC (sharp can't write it): an iPhone-style rotated photo and a 16:10 one.
  copyFileSync("tests/fixtures/photos/rotated.heic", ".e2e-admin/fixtures/rotated.heic");
  copyFileSync("tests/fixtures/photos/wide.heic", ".e2e-admin/fixtures/wide.heic");
}
