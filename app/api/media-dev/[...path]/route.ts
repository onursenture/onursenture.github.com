import { existsSync, readFileSync } from "node:fs";
import { getMediaStorage, uploadMode } from "@/lib/media/storage";

const TYPES: Record<string, string> = { avif: "image/avif", jpg: "image/jpeg", mp4: "video/mp4" };

// First satisfiable byte range of a `bytes=a-b` / `bytes=a-` / `bytes=-n` header, or null.
function parseRange(header: string, size: number): [number, number] | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return null;
  let start: number;
  let end: number;
  if (!match[1]) {
    start = Math.max(size - Number(match[2]), 0);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  }
  return start >= size || start > end ? null : [start, end];
}

// Serves local renditions (next start only serves public/ files that existed
// at build time). 404 on Vercel and whenever Blob is configured. Honors Range,
// which Safari needs before it will play a video.
export async function GET(request: Request, { params }: RouteContext<"/api/media-dev/[...path]">) {
  if (uploadMode() !== "local") return new Response("Not found", { status: 404 });
  const { path } = await params;
  const file = getMediaStorage().resolveLocal(path.join("/"));
  const type = TYPES[path.at(-1)?.split(".").pop() ?? ""];
  if (!file || !type || !existsSync(file)) return new Response("Not found", { status: 404 });

  const body = readFileSync(file);
  const headers = { "content-type": type, "cache-control": "no-store", "accept-ranges": "bytes" };
  const range = request.headers.get("range");
  if (!range) return new Response(body, { headers });
  const bounds = parseRange(range, body.length);
  if (!bounds) return new Response(null, { status: 416, headers: { ...headers, "content-range": `bytes */${body.length}` } });
  const [start, end] = bounds;
  return new Response(body.subarray(start, end + 1), {
    status: 206,
    headers: { ...headers, "content-range": `bytes ${start}-${end}/${body.length}` },
  });
}
