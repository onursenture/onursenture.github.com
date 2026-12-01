import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const upload = vi.hoisted(() => vi.fn());
const processUploadAction = vi.hoisted(() => vi.fn());
const readClipMetadata = vi.hoisted(() => vi.fn());
vi.mock("@vercel/blob/client", () => ({ upload }));
vi.mock("@/app/admin/actions", () => ({ processUploadAction }));
vi.mock("@/components/admin/page-editor/clip-metadata", () => ({ readClipMetadata }));

import { uploadImage } from "@/components/admin/page-editor/upload";

const target = { slug: "primeng", imageId: "hero" };
const entry = { key: "media/work/primeng/hero-abc", baseUrl: "u", width: 1920, height: 1200, widths: [1920] };
const fetchMock = vi.fn();

function clip(name: string, type: string, bytes = 1024) {
  const file = new File([new Uint8Array(1)], name, { type });
  Object.defineProperty(file, "size", { value: bytes });
  return file;
}

beforeEach(() => {
  upload.mockReset().mockResolvedValue({ url: "https://blob.test/clip" });
  processUploadAction.mockReset().mockResolvedValue({ status: "ok", key: "still", entry });
  readClipMetadata.mockReset().mockResolvedValue({ width: 1920, height: 1200, durationMs: 5000 });
  fetchMock.mockReset().mockResolvedValue(Response.json({ status: "ok", key: entry.key, entry }));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 2560, height: 1600, close() {} })));
});
afterEach(() => vi.unstubAllGlobals());

describe("uploadImage with clips", () => {
  it("refuses a clip over 100 MB", async () => {
    const result = await uploadImage(clip("a.mp4", "video/mp4", 101 * 1024 * 1024), target, "blob");
    expect(result).toMatchObject({ status: "invalid", issues: [{ message: "The file is larger than 100 MB." }] });
    expect(upload).not.toHaveBeenCalled();
  });

  it("sends a gif to the video route, not the still action", async () => {
    const result = await uploadImage(clip("a.gif", "image/gif"), target, "blob");
    expect(upload).toHaveBeenCalledWith("uploads/primeng/hero.gif", expect.any(File), expect.objectContaining({ contentType: "image/gif" }));
    expect(fetchMock).toHaveBeenCalledWith("/api/admin/process-video/", expect.objectContaining({ method: "POST", body: JSON.stringify({ source: "https://blob.test/clip", ...target }) }));
    expect(processUploadAction).not.toHaveBeenCalled();
    expect(result).toMatchObject({ status: "ok", key: entry.key });
  });

  it("treats a .mov with no type as video/quicktime", async () => {
    await uploadImage(clip("a.mov", ""), target, "blob");
    expect(upload).toHaveBeenCalledWith("uploads/primeng/hero.mov", expect.any(File), expect.objectContaining({ contentType: "video/quicktime" }));
  });

  it("refuses a clip outside 1:3 to 3:1 before uploading", async () => {
    readClipMetadata.mockResolvedValue({ width: 1600, height: 400, durationMs: 1000 });
    const result = await uploadImage(clip("a.mp4", "video/mp4"), target, "blob");
    expect(result).toMatchObject({ status: "invalid" });
    expect(JSON.stringify(result)).toContain("The clip is 1600×400; product-page clips take ratios from 1:3 to 3:1.");
    expect(upload).not.toHaveBeenCalled();
  });

  it("accepts a 480x854 portrait clip", async () => {
    readClipMetadata.mockResolvedValue({ width: 480, height: 854, durationMs: 1000 });
    expect((await uploadImage(clip("a.mp4", "video/mp4"), target, "blob")).status).toBe("ok");
  });

  it("refuses a clip over 60 s but skips the duration check for a gif", async () => {
    readClipMetadata.mockResolvedValue({ width: 1920, height: 1200, durationMs: 61_000 });
    expect((await uploadImage(clip("a.mp4", "video/mp4"), target, "blob")).status).toBe("invalid");
    readClipMetadata.mockResolvedValue({ width: 1920, height: 1200, durationMs: null });
    expect((await uploadImage(clip("a.gif", "image/gif"), target, "blob")).status).toBe("ok");
  });

  it("uploads anyway when the browser cannot read the clip", async () => {
    readClipMetadata.mockRejectedValue(new Error("no"));
    expect((await uploadImage(clip("a.mp4", "video/mp4"), target, "blob")).status).toBe("ok");
  });

  it("maps a 401 from the video route to unauthorized", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 401 }));
    expect(await uploadImage(clip("a.mp4", "video/mp4"), target, "blob")).toEqual({ status: "unauthorized" });
  });

  it("maps a 503 to unavailable", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 503 }));
    expect(await uploadImage(clip("a.mp4", "video/mp4"), target, "blob")).toEqual({ status: "unavailable" });
  });

  it("maps a 504 from the video route to a friendly invalid issue", async () => {
    fetchMock.mockResolvedValue(new Response("<html>An error occurred</html>", { status: 504, headers: { "content-type": "text/html" } }));
    expect(await uploadImage(clip("a.mp4", "video/mp4"), target, "blob")).toMatchObject({
      status: "invalid",
      issues: [{ message: "Processing took too long. Try a shorter or smaller clip." }],
    });
  });

  it("maps a non-JSON or non-ok answer to unavailable", async () => {
    fetchMock.mockResolvedValue(new Response("<html>Bad gateway</html>", { status: 502, headers: { "content-type": "text/html" } }));
    expect(await uploadImage(clip("a.mp4", "video/mp4"), target, "blob")).toEqual({ status: "unavailable" });
    fetchMock.mockResolvedValue(new Response("<html>ok?</html>", { status: 200, headers: { "content-type": "text/html" } }));
    expect(await uploadImage(clip("a.mp4", "video/mp4"), target, "blob")).toEqual({ status: "unavailable" });
  });

  it("uploads clips in parts but stills in one piece", async () => {
    await uploadImage(clip("a.mp4", "video/mp4"), target, "blob");
    expect(upload).toHaveBeenLastCalledWith(expect.any(String), expect.any(File), expect.objectContaining({ multipart: true }));
    await uploadImage(new File([new Uint8Array(1)], "a.png", { type: "image/png" }), target, "blob");
    expect(upload.mock.lastCall![2]).not.toHaveProperty("multipart");
  });

  it("posts a clip to the local route in local mode", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ source: "local://x" })).mockResolvedValueOnce(Response.json({ status: "ok", key: entry.key, entry }));
    await uploadImage(clip("a.webm", "video/webm"), target, "local");
    expect(fetchMock).toHaveBeenNthCalledWith(1, "/api/admin/upload-dev/", expect.objectContaining({ headers: { "content-type": "video/webm" } }));
  });

  it("reports progress phases", async () => {
    const phases: string[] = [];
    await uploadImage(clip("a.mp4", "video/mp4"), target, "blob", (phase) => phases.push(phase));
    expect(phases).toEqual(["processing"]);
  });
});

describe("uploadImage with stills", () => {
  it("still goes to the process action", async () => {
    const png = new File([new Uint8Array(1)], "a.png", { type: "image/png" });
    const result = await uploadImage(png, target, "blob");
    expect(processUploadAction).toHaveBeenCalledWith({ source: "https://blob.test/clip", ...target });
    expect(result).toMatchObject({ status: "ok", key: "still" });
  });

  it("refuses a 1600x400 still before uploading", async () => {
    vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 1600, height: 400, close() {} })));
    const png = new File([new Uint8Array(1)], "a.png", { type: "image/png" });
    const result = await uploadImage(png, target, "blob");
    expect(JSON.stringify(result)).toContain("The image is 1600×400; product-page images take ratios from 1:3 to 3:1.");
    expect(processUploadAction).not.toHaveBeenCalled();
  });

  it("accepts a 640x960 still", async () => {
    vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 640, height: 960, close() {} })));
    const png = new File([new Uint8Array(1)], "a.png", { type: "image/png" });
    expect((await uploadImage(png, target, "blob")).status).toBe("ok");
  });
});
