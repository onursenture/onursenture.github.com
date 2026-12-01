// Upload rules (spec §3.1), shared by the browser pre-check and the server.
export const MIN_WIDTH = 1280;
export const MAX_BYTES = 25 * 1024 * 1024;
export const UPLOAD_TYPES = ["image/png", "image/jpeg"] as const;
// What the admin's pickers take. HEIC never reaches the server: sharp's libvips
// has no HEVC decoder, so the browser turns it into a JPEG first.
export const TYPE_HINT = "Use a PNG, JPEG or HEIC.";
const RATIO = 16 / 10;
const TOLERANCE = 0.01;

export function checkType(type: string): string | null {
  return (UPLOAD_TYPES as readonly string[]).includes(type) ? null : TYPE_HINT;
}

// iPhone and macOS photos. Chrome may report no type at all for a .heic, so
// the extension counts too.
const HEIC_TYPES = ["image/heic", "image/heif", "image/heic-sequence", "image/heif-sequence"];

export function isHeic(file: { name: string; type: string }): boolean {
  return HEIC_TYPES.includes(file.type.toLowerCase()) || /\.hei[cf]$/i.test(file.name);
}

export function checkDimensions(width: number, height: number): string | null {
  if (Math.abs(width / height - RATIO) / RATIO > TOLERANCE) return `The image is ${width}×${height}; it must be 16:10, for example 2560×1600.`;
  if (width < MIN_WIDTH) return `The image is ${width}px wide; it needs at least ${MIN_WIDTH}px.`;
  return null;
}

// Notes (Sprint 9 spec §4.3): any ratio from 1:3 to 3:1 (screenshots, phone
// photos), at least 320px wide. The 16:10 rule above stays for product pages.
export const NOTE_MIN_WIDTH = 320;
const NOTE_MAX_RATIO = 3;

export function checkNoteDimensions(width: number, height: number): string | null {
  const ratio = width / height;
  if (ratio > NOTE_MAX_RATIO || ratio < 1 / NOTE_MAX_RATIO) return `The image is ${width}×${height}; notes take ratios from 1:3 to 3:1.`;
  if (width < NOTE_MIN_WIDTH) return `The image is ${width}px wide; it needs at least ${NOTE_MIN_WIDTH}px.`;
  return null;
}

// Photos (Sprint 11 spec §2): any ratio, at least 1280px on the long side.
export const PHOTO_MIN_LONG_SIDE = 1280;

export function checkPhotoDimensions(width: number, height: number): string | null {
  if (Math.max(width, height) >= PHOTO_MIN_LONG_SIDE) return null;
  return `The image is ${width}×${height}; photos need at least ${PHOTO_MIN_LONG_SIDE}px on the long side.`;
}

// Motion (spec 2026-12-01): short looping clips in product-page image slots.
// Same 16:10 frame as stills, at least 960px wide.
export const MOTION_TYPES = ["image/gif", "video/mp4", "video/quicktime", "video/webm"] as const;
export const MOTION_MAX_BYTES = 100 * 1024 * 1024;
export const MOTION_MIN_WIDTH = 960;
export const MOTION_MAX_MS = 60_000;
export const MOTION_HINT = "Use a GIF, MP4, MOV or WebM.";

export function isMotionType(type: string): boolean {
  return (MOTION_TYPES as readonly string[]).includes(type);
}

export function checkMotionDimensions(width: number, height: number): string | null {
  if (Math.abs(width / height - RATIO) / RATIO > TOLERANCE) return `The clip is ${width}×${height}; it must be 16:10, for example 1920×1200.`;
  if (width < MOTION_MIN_WIDTH) return `The clip is ${width}px wide; it needs at least ${MOTION_MIN_WIDTH}px.`;
  return null;
}

export function checkMotionDuration(ms: number): string | null {
  if (ms <= MOTION_MAX_MS) return null;
  return `The clip is ${Math.round(ms / 1000)} s long; motion items are at most ${MOTION_MAX_MS / 1000} s.`;
}
