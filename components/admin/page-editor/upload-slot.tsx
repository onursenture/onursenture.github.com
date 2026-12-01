"use client";

import { useEffect, useRef, useState } from "react";
import type { MediaEntry } from "@/lib/images/lookup";
import { cx } from "@/lib/cx";
import { readClipMetadata } from "./clip-metadata";
import type { MediaPreview } from "./display-choice";
import { clipKind, uploadImage } from "./upload";

// The picked file drawn in the browser at once: an object URL and its size.
// Null when the browser can't read it (a HEIC outside Safari, an odd codec);
// the upload still runs and the server decides.
async function previewOf(file: File): Promise<MediaPreview | null> {
  const kind: MediaPreview["kind"] = clipKind(file) ? "clip" : "image";
  const url = URL.createObjectURL(file);
  try {
    if (kind === "clip") {
      const { width, height } = await readClipMetadata(file);
      return { url, width, height, kind };
    }
    const bitmap = await createImageBitmap(file);
    const size = { url, width: bitmap.width, height: bitmap.height, kind };
    bitmap.close();
    return size;
  } catch {
    URL.revokeObjectURL(url);
    return null;
  }
}

// Drop a file on the 16:10 area or pick one. On success the image points at
// the new upload; the error reason stays under the slot until the next try.
// The upload takes seconds and the author keeps editing, so the result goes
// to the latest `onUploaded` (this slot's props as of the moment it finishes),
// never the one from when the file was picked.
export function UploadSlot({
  slug,
  imageId,
  mode,
  hasImage,
  onUploaded,
  onPicked,
}: {
  slug: string;
  imageId: string;
  mode: "blob" | "local" | null;
  hasImage: boolean;
  onUploaded: (key: string, entry: MediaEntry) => void;
  // The picked file's preview, as soon as its size is read; null when there is
  // none (unreadable, or the upload was refused). The owner revokes the URL
  // when it replaces or drops the preview.
  onPicked?: (preview: MediaPreview | null) => void;
}) {
  const [busy, setBusy] = useState<false | "uploading" | "processing">(false);
  const [over, setOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef({ onUploaded, onPicked });
  useEffect(() => {
    latest.current = { onUploaded, onPicked };
  });
  if (!mode) return <p className="type-meta text-fg-muted">Uploads are off: no media store is configured.</p>;

  async function handle(file: File | undefined) {
    if (!file || !mode) return;
    setBusy("uploading");
    setError(null);
    const preview = latest.current.onPicked ? await previewOf(file) : null;
    latest.current.onPicked?.(preview);
    try {
      const result = await uploadImage(file, { slug, imageId }, mode, () => setBusy("processing"));
      if (result.status === "ok") latest.current.onUploaded(result.key, result.entry);
      else {
        latest.current.onPicked?.(null);
        if (result.status === "invalid") setError(result.issues.map((issue) => issue.message).join(" "));
        else setError(result.status === "unauthorized" ? "Signed out — sign in again." : "The upload failed. Try again.");
      }
    } catch {
      latest.current.onPicked?.(null);
      setError("The upload failed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <label
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          void handle(event.dataTransfer.files[0]);
        }}
        className={cx(
          "flex aspect-[16/10] cursor-pointer flex-col items-center justify-center gap-1 border border-dashed border-line p-3 text-center type-meta text-fg-muted",
          over && "border-accent text-accent",
        )}
      >
        <span>{busy === "processing" ? "Processing…" : busy ? "Uploading…" : hasImage ? "Drop a new image or clip to replace it, or pick one" : "Drop an image or clip, or pick one"}</span>
        <span className="type-label">Any shape · 2560px wide looks sharpest · clips up to 60 s</span>
        <input type="file" accept="image/png,image/jpeg,image/heic,image/heif,.heic,.heif,image/gif,video/mp4,video/quicktime,video/webm,.mov" aria-label="Upload image" disabled={Boolean(busy)} className="sr-only" onChange={(event) => void handle(event.target.files?.[0])} />
      </label>
      {error ? (
        <p role="alert" className="mt-1 type-meta text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
