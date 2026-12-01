"use client";

import { useEffect, useRef, useState } from "react";
import type { MediaPreview } from "./display-choice";

// The files picked this session, by image id, drawn in each image's
// Frame/Natural cards. This owns their object URLs: a replaced or dropped one
// is revoked here, the rest when the owner unmounts, and one that arrives
// after that is revoked at once. An image id follows its caption, so a rename
// moves the preview along instead of revoking it.
export function usePreviews(imageIds?: readonly string[]) {
  const [previews, setPreviews] = useState<Record<string, MediaPreview>>({});
  const ref = useRef(previews);
  const mounted = useRef(false);
  const present = useRef<ReadonlySet<string> | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      for (const preview of Object.values(ref.current)) URL.revokeObjectURL(preview.url);
    };
  }, []);

  // Previews belong to images in the draft: when an image or its whole block
  // goes, so does its preview, and a file that lands for an id that is no
  // longer there (an upload finishing after its image was removed) is revoked.
  const idKey = imageIds ? imageIds.join("\n") : null;
  useEffect(() => {
    present.current = imageIds ? new Set(imageIds) : null;
    const keep = present.current;
    if (!keep) return;
    const stale = Object.keys(ref.current).filter((id) => !keep.has(id));
    if (stale.length === 0) return;
    const next = { ...ref.current };
    for (const id of stale) {
      URL.revokeObjectURL(next[id].url);
      delete next[id];
    }
    ref.current = next;
    setPreviews(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idKey]);

  function commit(next: Record<string, MediaPreview>) {
    ref.current = next;
    setPreviews(next);
  }

  return {
    previews,
    set(imageId: string, preview: MediaPreview | null) {
      const old = ref.current[imageId];
      if (old && old.url !== preview?.url) URL.revokeObjectURL(old.url);
      if (preview && (!mounted.current || (present.current && !present.current.has(imageId)))) {
        URL.revokeObjectURL(preview.url);
        return;
      }
      const next = { ...ref.current };
      if (preview) next[imageId] = preview;
      else delete next[imageId];
      commit(next);
    },
    rename(from: string, to: string) {
      if (from === to || !ref.current[from]) return;
      const { [from]: moved, ...rest } = ref.current;
      commit({ ...rest, [to]: moved });
    },
  };
}
