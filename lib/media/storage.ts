import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { del, put } from "@vercel/blob";
import { MAX_BYTES } from "./rules";

const SOURCE_EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/gif": "gif",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
};

export function renditionNames(key: string, widths: number[]): string[] {
  return widths.flatMap((width) => [`${key}-${width}.avif`, `${key}-${width}.jpg`]);
}

// Where uploads and renditions live (spec §3.3): Vercel Blob in production,
// a local folder served by /api/media-dev/ in development and the admin e2e.
export interface MediaStorage {
  mode: "blob" | "local";
  // Local only: keep an uploaded original and return its source reference.
  saveSource(bytes: Buffer, type: string): Promise<string>;
  // maxBytes defaults to the still-image cap; motion reads pass MOTION_MAX_BYTES.
  readSource(source: string, maxBytes?: number): Promise<Buffer>;
  deleteSource(source: string): Promise<void>;
  // Stores a rendition and returns its public URL.
  putFile(pathname: string, body: Buffer, contentType: string): Promise<string>;
  // Removes an uploaded image's renditions (every width, AVIF and JPEG).
  // Repo images (no baseUrl) and keys outside media/ are never touched.
  deleteRenditions(image: { key: string; widths: number[]; baseUrl?: string }): Promise<void>;
  // Local only: the absolute file for a path inside the folder, else null.
  resolveLocal(pathname: string): string | null;
}

export class LocalMediaStorage implements MediaStorage {
  readonly mode = "local" as const;
  constructor(private dir: string) {}

  resolveLocal(pathname: string): string | null {
    const root = resolve(this.dir);
    const file = resolve(root, pathname);
    return file.startsWith(root + sep) ? file : null;
  }

  async saveSource(bytes: Buffer, type: string): Promise<string> {
    const name = `uploads/${randomUUID()}.${SOURCE_EXTENSIONS[type] ?? "jpg"}`;
    const file = this.resolveLocal(name)!;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
    return `local:${name}`;
  }

  private sourceFile(source: string): string {
    const file = source.startsWith("local:uploads/") ? this.resolveLocal(source.slice("local:".length)) : null;
    const uploads = this.resolveLocal("uploads");
    if (!file || !uploads || !file.startsWith(uploads + sep)) throw new Error("not a local upload");
    return file;
  }

  async readSource(source: string, maxBytes = MAX_BYTES): Promise<Buffer> {
    const file = this.sourceFile(source);
    if (statSync(file).size > maxBytes) throw new Error("the upload is too large");
    return readFileSync(file);
  }

  async deleteSource(source: string): Promise<void> {
    const file = this.sourceFile(source);
    if (existsSync(file)) rmSync(file);
  }

  // The content type is only for Blob; the local server infers it from the extension.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async putFile(pathname: string, body: Buffer, _contentType?: string): Promise<string> {
    const file = this.resolveLocal(pathname);
    if (!file) throw new Error(`bad path ${pathname}`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, body);
    return `/api/media-dev/${pathname}`;
  }

  async deleteRenditions(image: { key: string; widths: number[]; baseUrl?: string }): Promise<void> {
    if (!image.baseUrl || !image.key.startsWith("media/")) return;
    for (const name of renditionNames(image.key, image.widths)) {
      const file = this.resolveLocal(name);
      if (file && existsSync(file)) rmSync(file);
    }
  }
}

export class BlobMediaStorage implements MediaStorage {
  readonly mode = "blob" as const;

  async saveSource(): Promise<string> {
    throw new Error("Blob uploads go straight from the browser");
  }

  private url(source: string): URL {
    const url = new URL(source);
    if (url.protocol !== "https:" || !url.hostname.endsWith(".public.blob.vercel-storage.com")) throw new Error("not a Blob URL");
    if (!url.pathname.startsWith("/uploads/")) throw new Error("not an upload");
    return url;
  }

  async readSource(source: string, maxBytes = MAX_BYTES): Promise<Buffer> {
    // No redirects: the URL was checked to be a Blob upload, and a redirect
    // could lead the server somewhere else.
    const response = await fetch(this.url(source), { redirect: "error" });
    if (!response.ok) throw new Error(`reading the upload failed: ${response.status}`);
    if (Number(response.headers.get("content-length") ?? 0) > maxBytes) throw new Error("the upload is too large");
    // Read in chunks so a missing or wrong content-length can't bypass the cap.
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = response.body?.getReader();
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxBytes) {
        await reader.cancel();
        throw new Error("the upload is too large");
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks);
  }

  async deleteSource(source: string): Promise<void> {
    await del(this.url(source).toString());
  }

  async putFile(pathname: string, body: Buffer, contentType: string): Promise<string> {
    const blob = await put(pathname, body, { access: "public", addRandomSuffix: false, allowOverwrite: true, contentType, cacheControlMaxAge: 31_536_000 });
    return blob.url;
  }

  async deleteRenditions(image: { key: string; widths: number[]; baseUrl?: string }): Promise<void> {
    if (!image.baseUrl || !image.key.startsWith("media/")) return;
    const base = new URL(image.baseUrl);
    if (base.protocol !== "https:" || !base.hostname.endsWith(".public.blob.vercel-storage.com")) return;
    await del(image.widths.flatMap((width) => [`${image.baseUrl}-${width}.avif`, `${image.baseUrl}-${width}.jpg`]));
  }

  resolveLocal(): string | null {
    return null;
  }
}

// Blob when its token is set; the local folder off Vercel; on Vercel without
// a token there is no storage and uploads are off.
export function uploadMode(): "blob" | "local" | null {
  if (process.env.BLOB_READ_WRITE_TOKEN) return "blob";
  return process.env.VERCEL ? null : "local";
}

export function getMediaStorage(): MediaStorage {
  const mode = uploadMode();
  if (mode === "blob") return new BlobMediaStorage();
  if (mode === "local") return new LocalMediaStorage(process.env.MEDIA_DEV_DIR ?? ".media-dev");
  throw new Error("BLOB_READ_WRITE_TOKEN is not set");
}
