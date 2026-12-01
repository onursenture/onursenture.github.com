"use client";

const TIMEOUT_MS = 5000;

// Size and length of a picked clip, read in the browser so a wrong clip is
// never uploaded. A video is probed through a <video> element; a GIF has no
// duration the browser exposes, so it only gets its size. Throws when the
// browser can't read the file (an unsupported codec, or no answer in 5 s).
export async function readClipMetadata(file: File): Promise<{ width: number; height: number; durationMs: number | null }> {
  if (file.type === "image/gif") {
    const bitmap = await createImageBitmap(file);
    const size = { width: bitmap.width, height: bitmap.height, durationMs: null };
    bitmap.close();
    return size;
  }
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("The clip's metadata did not load.")), TIMEOUT_MS);
      video.preload = "metadata";
      video.muted = true;
      video.onloadedmetadata = () => {
        clearTimeout(timer);
        resolve({ width: video.videoWidth, height: video.videoHeight, durationMs: Number.isFinite(video.duration) ? Math.round(video.duration * 1000) : null });
      };
      video.onerror = () => {
        clearTimeout(timer);
        reject(new Error("The clip could not be read."));
      };
      video.src = url;
    });
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}
