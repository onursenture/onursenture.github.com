import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MediaRecord } from "@/lib/content/store";
import type { MediaStorage } from "@/lib/media/storage";
import { makeClip } from "../helpers/motion-fixtures";

const mocks = vi.hoisted(() => ({ isAdmin: vi.fn(), getContentStore: vi.fn(), getMediaStorage: vi.fn() }));
vi.mock("@/lib/auth/admin", () => ({ isAdmin: mocks.isAdmin }));
vi.mock("@/lib/content/get-store", () => ({ getContentStore: mocks.getContentStore }));
vi.mock("@/lib/media/storage", () => ({ getMediaStorage: mocks.getMediaStorage }));

// Real ffmpeg runs: CI runners are several times slower than a dev Mac.
vi.setConfig({ testTimeout: 60_000 });

import { POST } from "@/app/api/admin/process-video/route";

const dir = mkdtempSync(join(tmpdir(), "process-video-route-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const SOURCE = "local:uploads/clip.gif";

function setup(source: Buffer | Error) {
  const files = new Map<string, Buffer>();
  const putMedia = vi.fn<(record: MediaRecord) => Promise<void>>(async () => {});
  const deleteSource = vi.fn(async () => {});
  const storage: MediaStorage = {
    mode: "local",
    async saveSource() {
      return SOURCE;
    },
    readSource: vi.fn(async () => {
      if (source instanceof Error) throw source;
      return source;
    }),
    deleteSource,
    async putFile(pathname, body) {
      files.set(pathname, body);
      return `https://cdn.test/${pathname}`;
    },
    async deleteRenditions() {},
    resolveLocal() {
      return null;
    },
  };
  mocks.getMediaStorage.mockReturnValue(storage);
  mocks.getContentStore.mockReturnValue({ putMedia });
  return { storage, putMedia, deleteSource, files };
}

function post(body: unknown) {
  return POST(new Request("http://localhost/api/admin/process-video/", { method: "POST", body: JSON.stringify(body) }));
}

const input = { source: SOURCE, slug: "nebuu", imageId: "cards" };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.isAdmin.mockResolvedValue(true);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("POST /api/admin/process-video", () => {
  it("answers 401 when signed out and touches nothing", async () => {
    mocks.isAdmin.mockResolvedValue(false);
    const { storage, putMedia } = setup(Buffer.alloc(0));
    const response = await post(input);
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ status: "unauthorized" });
    expect(storage.readSource).not.toHaveBeenCalled();
    expect(putMedia).not.toHaveBeenCalled();
  });

  it("answers 503 without a content store", async () => {
    mocks.getContentStore.mockReturnValue(null);
    const response = await post(input);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: "unavailable" });
  });

  it("refuses a slug or image id that is not kebab-case, and deletes the source", async () => {
    const { storage, deleteSource } = setup(Buffer.alloc(0));
    const response = await post({ ...input, imageId: "Not Kebab" });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: "invalid", issues: [{ at: "upload/Not Kebab", message: "the image needs a kebab-case id first" }] });
    expect(storage.readSource).not.toHaveBeenCalled();
    expect(deleteSource).toHaveBeenCalledWith(SOURCE);
  });

  it("treats a body that is not JSON as an invalid request", async () => {
    setup(Buffer.alloc(0));
    const response = await POST(new Request("http://localhost/api/admin/process-video/", { method: "POST", body: "nope" }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: "invalid" });
  });

  it("answers 401 to an anonymous JSON null body instead of throwing", async () => {
    mocks.isAdmin.mockResolvedValue(false);
    setup(Buffer.alloc(0));
    const response = await post(null);
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ status: "unauthorized" });
  });

  it("treats a JSON null body from an admin as an invalid request", async () => {
    setup(Buffer.alloc(0));
    const response = await post(null);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: "invalid" });
  });

  it("reads the source with the motion cap", async () => {
    const { storage } = setup(Buffer.alloc(0));
    await post(input);
    expect(storage.readSource).toHaveBeenCalledWith(SOURCE, 100 * 1024 * 1024);
  });

  it("reports an unreadable source as invalid and deletes it", async () => {
    const { deleteSource, putMedia } = setup(new Error("gone"));
    const response = await post(input);
    expect(await response.json()).toMatchObject({ status: "invalid", issues: [{ message: "The upload could not be read. Try again." }] });
    expect(deleteSource).toHaveBeenCalledWith(SOURCE);
    expect(putMedia).not.toHaveBeenCalled();
  });

  it("rejects bytes that are not a clip, writes nothing and deletes the source", async () => {
    const { deleteSource, putMedia, files } = setup(Buffer.from("not a video"));
    const response = await post(input);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: "invalid", issues: [{ doc: "work/nebuu", message: "The file is not a readable clip." }] });
    expect(putMedia).not.toHaveBeenCalled();
    expect(files.size).toBe(0);
    expect(deleteSource).toHaveBeenCalledTimes(1);
  });

  it("processes a gif into a record with video, stores it and deletes the source", async () => {
    const clip = readFileSync(await makeClip(dir, { size: "960x600", seconds: 1, format: "gif" }));
    const { deleteSource, putMedia, files } = setup(clip);
    const response = await post(input);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.status).toBe("ok");
    expect(body.key).toMatch(/^media\/work\/nebuu\/cards-[0-9a-f]{8}$/);
    expect(body.entry.video).toMatchObject({ url: `https://cdn.test/${body.key}.mp4`, width: 960, height: 600 });
    expect(putMedia).toHaveBeenCalledTimes(1);
    expect(putMedia.mock.calls[0][0].key).toBe(body.key);
    expect(files.has(`${body.key}.mp4`)).toBe(true);
    expect(deleteSource).toHaveBeenCalledWith(SOURCE);
  });

  it("answers 503 on an unexpected storage failure and still deletes the source", async () => {
    const clip = readFileSync(await makeClip(dir, { size: "960x600", seconds: 1, format: "gif" }));
    const { storage, deleteSource } = setup(clip);
    storage.putFile = async () => {
      throw new Error("blob down");
    };
    const response = await post(input);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: "unavailable" });
    expect(deleteSource).toHaveBeenCalledWith(SOURCE);
  });
});
