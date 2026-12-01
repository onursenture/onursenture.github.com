import type { ActionResult } from "@/lib/admin/results";
import { run } from "@/lib/admin/run";
import { KEBAB, workKey } from "@/lib/content/keys";
import { type MediaEntry, toMediaEntry } from "@/lib/images/lookup";
import { processMotion } from "@/lib/media/process-motion";
import { MOTION_MAX_BYTES } from "@/lib/media/rules";
import { getMediaStorage } from "@/lib/media/storage";

// The motion twin of processUploadAction (app/admin/actions.ts): a server
// action has no per-call time limit, and transcoding a clip needs the full 300 s.
// After the browser uploaded the clip: check it, transcode, render the poster,
// record it. The original is deleted either way. Outcomes map to HTTP like the
// other admin routes: 401 signed out, 503 unavailable, 200 for ok and invalid.
export const maxDuration = 300;

const STATUS = { unauthorized: 401, unavailable: 503 } as const;

export async function POST(request: Request) {
  let input: { source?: unknown; slug?: unknown; imageId?: unknown } = {};
  try {
    const body: unknown = await request.json();
    // `null`, a number or an array has no fields; treat it as empty so auth and validation answer.
    if (typeof body === "object" && body !== null && !Array.isArray(body)) input = body;
  } catch {
    // Not JSON: same as empty.
  }
  const source = typeof input.source === "string" ? input.source : "";
  const slug = typeof input.slug === "string" ? input.slug : "";
  const imageId = typeof input.imageId === "string" ? input.imageId : "";

  const where = { doc: workKey(slug), at: `upload/${imageId}` };
  const invalid = (message: string): ActionResult<never> => ({ status: "invalid", issues: [{ ...where, message }] });

  const result = await run<{ key: string; entry: MediaEntry }>(async (store) => {
    const storage = getMediaStorage();
    try {
      if (!KEBAB.test(slug) || !KEBAB.test(imageId)) return invalid("the image needs a kebab-case id first");
      let bytes: Buffer;
      try {
        bytes = await storage.readSource(source, MOTION_MAX_BYTES);
      } catch {
        return invalid("The upload could not be read. Try again.");
      }
      const processed = await processMotion(bytes, { slug, imageId }, storage, new Date());
      if (!processed.ok) return invalid(processed.reason);
      await store.putMedia(processed.record);
      return { status: "ok", key: processed.record.key, entry: toMediaEntry(processed.record) };
    } finally {
      // Whatever happened (rejected, unreadable, or a transcode or storage error),
      // the original goes.
      await storage.deleteSource(source).catch(() => undefined);
    }
  });
  const status = result.status === "unauthorized" || result.status === "unavailable" ? STATUS[result.status] : 200;
  return Response.json(result, { status });
}
