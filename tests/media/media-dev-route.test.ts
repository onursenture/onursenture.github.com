import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/media-dev/[...path]/route";

const dir = mkdtempSync(join(tmpdir(), "media-dev-route-"));
const mp4 = Buffer.from("0123456789abcdefghij");

beforeAll(() => {
  vi.stubEnv("MEDIA_DEV_DIR", dir);
  vi.stubEnv("BLOB_READ_WRITE_TOKEN", "");
  vi.stubEnv("VERCEL", "");
  mkdirSync(join(dir, "media/work/x"), { recursive: true });
  writeFileSync(join(dir, "media/work/x/clip.mp4"), mp4);
  writeFileSync(join(dir, "media/work/x/a.jpg"), "jpg");
});
afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

const get = (name: string, range?: string) =>
  GET(new Request(`http://localhost/api/media-dev/media/work/x/${name}`, { headers: range ? { range } : {} }), {
    params: Promise.resolve({ path: ["media", "work", "x", name] }),
  } as never);

describe("media-dev route", () => {
  it("serves an mp4 whole when no Range is sent", async () => {
    const res = await get("clip.mp4");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("video/mp4");
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect((await res.arrayBuffer()).byteLength).toBe(mp4.length);
  });

  it("answers a byte range with 206 and Content-Range", async () => {
    const res = await get("clip.mp4", "bytes=0-9");
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe(`bytes 0-9/${mp4.length}`);
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe("0123456789");
  });

  it("serves open-ended and suffix ranges", async () => {
    const tail = await get("clip.mp4", "bytes=-5");
    expect(tail.status).toBe(206);
    expect(Buffer.from(await tail.arrayBuffer()).toString()).toBe("fghij");
    const open = await get("clip.mp4", "bytes=15-");
    expect(Buffer.from(await open.arrayBuffer()).toString()).toBe("fghij");
  });

  it("rejects a range starting past the end with 416", async () => {
    const res = await get("clip.mp4", `bytes=${mp4.length}-`);
    expect(res.status).toBe(416);
    expect(res.headers.get("content-range")).toBe(`bytes */${mp4.length}`);
  });

  it("still serves images", async () => {
    const res = await get("a.jpg");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
  });
});
