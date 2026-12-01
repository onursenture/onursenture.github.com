import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { processMotion } from "@/lib/media/process-motion";
import type { MediaStorage } from "@/lib/media/storage";
import { makeClip } from "../helpers/motion-fixtures";

// Real ffmpeg runs: CI runners are several times slower than a dev Mac.
vi.setConfig({ testTimeout: 60_000 });

const now = new Date("2026-12-01T10:00:00.000Z");
const target = { slug: "nebuu", imageId: "cards" };

function memory(): MediaStorage & { files: Map<string, Buffer> } {
  const files = new Map<string, Buffer>();
  return {
    mode: "local",
    files,
    async saveSource() {
      return "local:uploads/x.gif";
    },
    async readSource() {
      return Buffer.alloc(0);
    },
    async deleteSource() {},
    async putFile(pathname, body) {
      files.set(pathname, body);
      return `https://cdn.test/${pathname}`;
    },
    async deleteRenditions() {},
    resolveLocal() {
      return null;
    },
  };
}

describe("processMotion", () => {
  const dir = mkdtempSync(join(tmpdir(), "motion-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const clip = async (opts: Parameters<typeof makeClip>[1]) => readFileSync(await makeClip(dir, opts));

  it("turns a gif into an MP4 plus poster renditions", async () => {
    const storage = memory();
    const result = await processMotion(await clip({ size: "960x600", seconds: 1, format: "gif" }), target, storage, now);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { record } = result;
    expect(record.key).toMatch(/^media\/work\/nebuu\/cards-[0-9a-f]{8}$/);
    expect(record.widths.at(-1)).toBe(record.width);
    expect(record.video).toMatchObject({ url: `https://cdn.test/${record.key}.mp4`, width: 960, height: 600 });
    expect(record.video!.durationMs).toBeGreaterThan(0);
    expect(record.video!.bytes).toBe(storage.files.get(`${record.key}.mp4`)!.length);
    const expected = [`${record.key}.mp4`, ...record.widths.flatMap((w) => [`${record.key}-${w}.avif`, `${record.key}-${w}.jpg`])];
    expect([...storage.files.keys()].sort()).toEqual(expected.sort());
  });

  it("reads the duration from the MP4 when a webm reports none", async () => {
    const storage = memory();
    const result = await processMotion(await clip({ size: "960x600", seconds: 1, format: "webm" }), target, storage, now);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.record.video!.durationMs).toBeGreaterThan(0);
  });

  it("processes an HLG source, tone-mapping the poster", async () => {
    const storage = memory();
    const result = await processMotion(await clip({ size: "1920x1200", seconds: 1, format: "mp4", hlg: true }), target, storage, now);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(storage.files.has(`${result.record.key}-${result.record.width}.jpg`)).toBe(true);
    expect(storage.files.has(`${result.record.key}.mp4`)).toBe(true);
  });

  it("takes a portrait clip as it is", async () => {
    const storage = memory();
    const result = await processMotion(await clip({ size: "886x1920", seconds: 1, format: "mp4" }), target, storage, now);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.record.video).toMatchObject({ width: 886, height: 1920 });
  });

  it("refuses a 4:1 clip and writes nothing", async () => {
    const storage = memory();
    expect(await processMotion(await clip({ size: "1600x400", seconds: 1, format: "mp4" }), target, storage, now)).toEqual({
      ok: false,
      reason: "The clip is 1600×400; product-page clips take ratios from 1:3 to 3:1.",
    });
    expect(storage.files.size).toBe(0);
  });

  it("gives up with a friendly reason when the time budget is spent", async () => {
    const storage = memory();
    const result = await processMotion(await clip({ size: "960x600", seconds: 1, format: "mp4" }), target, storage, now, { timeoutMs: 1 });
    expect(result).toEqual({ ok: false, reason: "The clip took too long to process. Try a shorter or smaller clip." });
    expect(storage.files.size).toBe(0);
  });

  it("refuses bytes that are not a clip", async () => {
    const storage = memory();
    expect(await processMotion(Buffer.from("definitely not a video"), target, storage, now)).toEqual({
      ok: false,
      reason: "The file is not a readable clip.",
    });
    expect(storage.files.size).toBe(0);
  });
});
