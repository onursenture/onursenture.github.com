"use client";

import { useEffect, useRef, useState } from "react";
import type { MediaPreview } from "./display-choice";

// The files picked this session, by image id, drawn in each image's
// Frame/Natural cards. This owns their object URLs: a replaced or dropped one
// is revoked here, the rest when the owner unmounts, and one that arrives
// after that is revoked at once. An image id follows its caption, so a rename
// moves the preview along instead of revoking it.
export function usePreviews() {
  const [previews, setPreviews] = useState<Record<string, MediaPreview>>({});
  const ref = useRef(previews);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      for (const preview of Object.values(ref.current)) URL.revokeObjectURL(preview.url);
    };
  }, []);

  function commit(next: Record<string, MediaPreview>) {
    ref.current = next;
    setPreviews(next);
  }

  return {
    previews,
    set(imageId: string, preview: MediaPreview | null) {
      const old = ref.current[imageId];
      if (old && old.url !== preview?.url) URL.revokeObjectURL(old.url);
      if (preview && !mounted.current) {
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
