// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmProvider } from "@/components/admin/confirm-dialog";
import { BlockCard } from "@/components/admin/page-editor/block-card";
import type { MediaPreview } from "@/components/admin/page-editor/display-choice";
import { UploadSlot, previewOf } from "@/components/admin/page-editor/upload-slot";
import { usePreviews } from "@/components/admin/page-editor/use-previews";
import type { Block } from "@/content/work/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@/components/ui/dither", () => ({ PlaceholderWash: () => <span data-wash /> }));
const readClipMetadata = vi.fn();
vi.mock("@/components/admin/page-editor/clip-metadata", () => ({ readClipMetadata: (file: File) => readClipMetadata(file) }));
const uploadImage = vi.fn();
vi.mock("@/components/admin/page-editor/upload", () => ({
  uploadImage: (...args: unknown[]) => uploadImage(...args),
  clipKind: (file: File) => (file.type.startsWith("video/") || file.type === "image/gif" ? { type: file.type, extension: "x" } : null),
}));

let urls = 0;
const revoked: string[] = [];
beforeEach(() => {
  urls = 0;
  revoked.length = 0;
  readClipMetadata.mockReset();
  uploadImage.mockReset();
  URL.createObjectURL = () => `blob:${++urls}`;
  URL.revokeObjectURL = (url: string) => void revoked.push(url);
  HTMLDialogElement.prototype.close = () => {};
  (globalThis as { createImageBitmap?: unknown }).createImageBitmap = async () => ({ width: 640, height: 960, close() {} });
});

const mounted: Array<() => void> = [];
afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  document.body.innerHTML = "";
});

function render(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(node));
  mounted.push(() => act(() => root.unmount()));
  return { host, unmount: () => act(() => root.unmount()) };
}

const preview = (url: string): MediaPreview => ({ url, width: 640, height: 960, kind: "image" });
const flush = () => act(async () => void (await Promise.resolve()));

describe("previewOf", () => {
  it("draws a GIF as a picture and a video as a clip", async () => {
    readClipMetadata.mockResolvedValue({ width: 800, height: 600, durationMs: 1000 });
    expect((await previewOf(new File(["x"], "a.gif", { type: "image/gif" })))?.kind).toBe("image");
    expect((await previewOf(new File(["x"], "a.mp4", { type: "video/mp4" })))?.kind).toBe("clip");
  });

  it("revokes its URL when the file can't be read", async () => {
    (globalThis as { createImageBitmap?: unknown }).createImageBitmap = async () => {
      throw new Error("no");
    };
    expect(await previewOf(new File(["x"], "a.heic", { type: "image/heic" }))).toBeNull();
    expect(revoked).toEqual(["blob:1"]);
  });
});

function Previews({ onApi, ids }: { onApi: (api: ReturnType<typeof usePreviews>) => void; ids?: string[] }) {
  const api = usePreviews(ids);
  onApi(api);
  return null;
}

describe("usePreviews", () => {
  it("revokes a replaced preview, a dropped one and the rest on unmount", () => {
    let api!: ReturnType<typeof usePreviews>;
    const { unmount } = render(<Previews onApi={(a) => (api = a)} />);
    act(() => api.set("a", preview("blob:a1")));
    act(() => api.set("a", preview("blob:a2")));
    expect(revoked).toEqual(["blob:a1"]);
    act(() => api.set("b", preview("blob:b")));
    act(() => api.set("b", null));
    expect(revoked).toEqual(["blob:a1", "blob:b"]);
    unmount();
    expect(revoked).toEqual(["blob:a1", "blob:b", "blob:a2"]);
  });

  it("keeps a preview through a rename and revokes one that arrives after unmount", () => {
    let api!: ReturnType<typeof usePreviews>;
    const { unmount } = render(<Previews onApi={(a) => (api = a)} />);
    act(() => api.set("a", preview("blob:a")));
    act(() => api.rename("a", "b"));
    expect(api.previews.b.url).toBe("blob:a");
    expect(revoked).toEqual([]);
    unmount();
    api.set("c", preview("blob:late"));
    expect(revoked).toContain("blob:late");
  });
});

describe("usePreviews with the draft's image ids", () => {
  it("drops a preview when its image leaves the draft and revokes a late one for an id that is gone", () => {
    let api!: ReturnType<typeof usePreviews>;
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    act(() => root.render(<Previews ids={["a", "b"]} onApi={(x) => (api = x)} />));
    act(() => api.set("a", preview("blob:a")));
    act(() => api.set("b", preview("blob:b")));
    act(() => root.render(<Previews ids={["a"]} onApi={(x) => (api = x)} />));
    expect(revoked).toEqual(["blob:b"]);
    expect(Object.keys(api.previews)).toEqual(["a"]);
    // The upload of the removed image finishes late.
    act(() => api.set("b", preview("blob:late")));
    expect(revoked).toEqual(["blob:b", "blob:late"]);
    expect(Object.keys(api.previews)).toEqual(["a"]);
    // A new draft image reusing the id starts clean.
    act(() => root.render(<Previews ids={["a", "b"]} onApi={(x) => (api = x)} />));
    expect(api.previews.b).toBeUndefined();
    act(() => root.unmount());
  });
});

describe("UploadSlot", () => {
  it("hands the preview over, and clears it when the upload is refused", async () => {
    uploadImage.mockResolvedValue({ status: "invalid", issues: [{ doc: "d", at: "a", message: "Too wide." }] });
    const picks: Array<MediaPreview | null> = [];
    const { host } = render(<UploadSlot slug="x" imageId="one" mode="local" hasImage={false} onUploaded={() => {}} onPicked={(p) => picks.push(p)} />);
    const input = host.querySelector<HTMLInputElement>("input[type=file]")!;
    Object.defineProperty(input, "files", { value: [new File(["x"], "a.png", { type: "image/png" })] });
    await act(async () => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await flush();
    expect(picks.map((p) => p?.url ?? null)).toEqual(["blob:1", null]);
    expect(host.textContent).toContain("Too wide.");
  });
});

function Editor({ captionOf }: { captionOf: (caption: string | undefined) => void }) {
  const api = usePreviews();
  const [block, setBlock] = useState<Block>({ kind: "images", id: "shots", images: [{ id: "one", image: "media/work/x/one-1234abcd", caption: "one" }] });
  if (block.kind === "images") captionOf(block.images[0].caption);
  return (
    <ConfirmProvider>
      <button data-pick onClick={() => api.set(block.kind === "images" ? block.images[0].id : "", preview("blob:picked"))} />
      <BlockCard
        block={block}
        index={0}
        docKey={"work/x" as never}
        slug="x"
        primetek={false}
        controls={null}
        open
        locked={false}
        takenBlockIds={[]}
        lockedImages={new Set()}
        pageImageIds={["one"]}
        entries={{}}
        issues={[]}
        previews={api.previews}
        onPreviewDiscard={(id) => api.set(id, null)}
        onPreviewRename={api.rename}
        onToggle={() => {}}
        onChange={setBlock}
        onRemove={() => {}}
      />
    </ConfirmProvider>
  );
}

describe("image card previews in a block", () => {
  it("keeps the picked file through a caption rename and revokes it on the placeholder", () => {
    const { host } = render(<Editor captionOf={() => {}} />);
    act(() => host.querySelector<HTMLButtonElement>("[data-pick]")!.click());
    // Open the image card.
    act(() => host.querySelector<HTMLButtonElement>("[data-image] button[aria-expanded]")!.click());
    expect(host.querySelectorAll('input[type="radio"][name$="-display"]').length).toBe(2);
    const caption = [...host.querySelectorAll<HTMLInputElement>("[data-image] input[type=text], [data-image] input:not([type])")].find((input) => input.closest("label")?.textContent?.startsWith("Caption"))!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(caption, "Checkout flow");
      caption.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(host.querySelector("[data-image]")?.getAttribute("data-image")).toBe("checkout-flow");
    expect(host.querySelectorAll('input[type="radio"][name$="-display"]').length).toBe(2);
    expect(revoked).toEqual([]);
    act(() => [...host.querySelectorAll("button")].find((b) => b.textContent === "Use the placeholder")!.click());
    expect(revoked).toEqual(["blob:picked"]);
    expect(host.querySelectorAll('input[type="radio"][name$="-display"]').length).toBe(0);
  });
});
