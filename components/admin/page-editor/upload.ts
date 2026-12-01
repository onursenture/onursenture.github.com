"use client";

import { upload } from "@vercel/blob/client";
import { processUploadAction } from "@/app/admin/actions";
import type { ActionResult } from "@/lib/admin/results";
import type { MediaEntry } from "@/lib/images/lookup";
import { MAX_BYTES, MOTION_MAX_BYTES, checkMotionDuration, checkType, checkWorkDimensions, isMotionType } from "@/lib/media/rules";
import { heicToJpeg } from "../heic";
import { readClipMetadata } from "./clip-metadata";

type UploadResult = ActionResult<{ key: string; entry: MediaEntry }>;

function refused(message: string, slug: string, imageId: string): UploadResult {
  return { status: "invalid", issues: [{ doc: `work/${slug}`, at: `upload/${imageId}`, message }] };
}

async function signedOut(): Promise<boolean> {
  try {
    const response = await fetch("/api/admin/upload/", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    return response.status === 401;
  } catch {
    return false;
  }
}

const CLIP_EXTENSIONS: Record<string, { type: string; extension: string }> = {
  gif: { type: "image/gif", extension: "gif" },
  mp4: { type: "video/mp4", extension: "mp4" },
  mov: { type: "video/quicktime", extension: "mov" },
  webm: { type: "video/webm", extension: "webm" },
};

// The clip's content type and file extension, or null for a still. Some
// browsers hand over a .mov with no type at all, so the extension decides then.
export function clipKind(file: File): { type: string; extension: string } | null {
  if (isMotionType(file.type)) return Object.values(CLIP_EXTENSIONS).find((kind) => kind.type === file.type) ?? null;
  if (file.type !== "") return null;
  return CLIP_EXTENSIONS[file.name.split(".").pop()?.toLowerCase() ?? ""] ?? null;
}

// Sends the original to Blob (or the local route) and returns where it is.
// Clips (up to 100 MB) go up in parts so one dropped connection doesn't lose the lot.
async function sendSource(file: File, type: string, pathname: string, mode: "blob" | "local", target: { slug: string; imageId: string }, multipart = false): Promise<{ source: string } | UploadResult> {
  if (mode === "blob") {
    try {
      const blob = await upload(pathname, file, { access: "public", handleUploadUrl: "/api/admin/upload/", contentType: type, ...(multipart ? { multipart: true } : {}) });
      return { source: blob.url };
    } catch (e) {
      // The Blob client hides the token route's status in a generic error, so
      // ask the route again: 401 means the session is gone.
      if (await signedOut()) return { status: "unauthorized" };
      throw e;
    }
  }
  const response = await fetch("/api/admin/upload-dev/", { method: "POST", headers: { "content-type": type }, body: file });
  if (response.status === 401) return { status: "unauthorized" };
  const data = (await response.json()) as { source?: string; error?: string };
  if (!response.ok || !data.source) return refused(data.error ?? "The upload failed. Try again.", target.slug, target.imageId);
  return { source: data.source };
}

// A clip: checked in the browser (size, ratio, length), uploaded, then the
// video route transcodes it. If the browser can't read the clip, it goes up
// anyway and the server decides.
async function uploadClip(file: File, kind: { type: string; extension: string }, target: { slug: string; imageId: string }, mode: "blob" | "local", onPhase?: (phase: "processing") => void): Promise<UploadResult> {
  if (file.size > MOTION_MAX_BYTES) return refused("The file is larger than 100 MB.", target.slug, target.imageId);
  try {
    const meta = await readClipMetadata(file);
    const problem = checkWorkDimensions(meta.width, meta.height, "clip") ?? (meta.durationMs === null ? null : checkMotionDuration(meta.durationMs));
    if (problem) return refused(problem, target.slug, target.imageId);
  } catch {
    // Let the server decide.
  }
  const sent = await sendSource(file, kind.type, `uploads/${target.slug}/${target.imageId}.${kind.extension}`, mode, target, true);
  if (!("source" in sent)) return sent;
  onPhase?.("processing");
  const response = await fetch("/api/admin/process-video/", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ source: sent.source, ...target }) });
  if (response.status === 401) return { status: "unauthorized" };
  if (response.status === 503) return { status: "unavailable" };
  // A 504 from the platform means the transcode ran out of time; its error page is HTML.
  if (response.status === 504) return refused("Processing took too long. Try a shorter or smaller clip.", target.slug, target.imageId);
  if (!response.ok || !(response.headers.get("content-type") ?? "").includes("application/json")) return { status: "unavailable" };
  try {
    return (await response.json()) as UploadResult;
  } catch {
    return { status: "unavailable" };
  }
}

// Checks the file in the browser first (type, size, ratio), so a wrong file
// is never uploaded; then uploads the original (Blob, or the local route) and
// asks the server to render it. The server checks everything again. A HEIC
// is converted to a JPEG first and goes through the same checks.
export async function uploadImage(picked: File, target: { slug: string; imageId: string }, mode: "blob" | "local", onPhase?: (phase: "processing") => void): Promise<UploadResult> {
  const kind = clipKind(picked);
  if (kind) return uploadClip(picked, kind, target, mode, onPhase);
  if (picked.size > MAX_BYTES) return refused("The file is larger than 25 MB.", target.slug, target.imageId);
  const file = await heicToJpeg(picked);
  if (typeof file === "string") return refused(file, target.slug, target.imageId);
  const typeProblem = checkType(file.type);
  if (typeProblem) return refused(typeProblem, target.slug, target.imageId);
  if (file.size > MAX_BYTES) return refused("The file is larger than 25 MB.", target.slug, target.imageId);
  const bitmap = await createImageBitmap(file);
  const sizeProblem = checkWorkDimensions(bitmap.width, bitmap.height, "image");
  bitmap.close();
  if (sizeProblem) return refused(sizeProblem, target.slug, target.imageId);

  const sent = await sendSource(file, file.type, `uploads/${target.slug}/${target.imageId}.${file.type === "image/png" ? "png" : "jpg"}`, mode, target);
  if (!("source" in sent)) return sent;
  return processUploadAction({ source: sent.source, ...target });
}
