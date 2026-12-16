// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DisplayChoice } from "@/components/admin/page-editor/display-choice";
import { ImageCard } from "@/components/admin/page-editor/image-card";
import type { WorkImage } from "@/content/work/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@/components/ui/dither", () => ({ PlaceholderWash: () => <span data-wash /> }));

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
  return host;
}

const tall = { url: "blob:tall", width: 640, height: 960, kind: "image" as const };

describe("DisplayChoice", () => {
  it("offers Frame, Natural and Crop for a tall image, Frame checked, with its size and the warning", () => {
    const host = render(<DisplayChoice preview={tall} value="frame" onChange={() => {}} />);
    const radios = [...host.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    expect(radios.map((radio) => radio.getAttribute("aria-label") ?? host.querySelector(`#${radio.getAttribute("aria-labelledby")}`)?.textContent)).toEqual(["Frame", "Natural", "Crop"]);
    expect(radios.map((radio) => radio.checked)).toEqual([true, false, false]);
    expect(host.textContent).toContain("640×960 · 2:3");
    expect(host.textContent).toContain("Under 1280px wide: it shows at its own size, never enlarged.");
    expect(host.querySelector("fieldset legend")).not.toBeNull();
  });

  it("reports the choice", () => {
    const onChange = vi.fn();
    const host = render(<DisplayChoice preview={tall} value="frame" onChange={onChange} />);
    act(() => host.querySelectorAll<HTMLInputElement>('input[type="radio"]')[1].click());
    expect(onChange).toHaveBeenCalledWith("natural");
    act(() => host.querySelectorAll<HTMLInputElement>('input[type="radio"]')[2].click());
    expect(onChange).toHaveBeenLastCalledWith("crop");
  });

  it("has no Crop for media wider than 16:10, and reads a stale crop as Frame", () => {
    const host = render(<DisplayChoice preview={{ ...tall, width: 2400, height: 1000 }} value="crop" onChange={() => {}} />);
    const radios = [...host.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    expect(radios.map((radio) => radio.checked)).toEqual([true, false]);
  });

  it("draws a clip as a muted looping video", () => {
    const host = render(<DisplayChoice preview={{ ...tall, kind: "clip" }} value="frame" onChange={() => {}} />);
    const video = host.querySelector("video");
    expect(video?.muted).toBe(true);
    expect(video?.loop).toBe(true);
    expect(video?.getAttribute("src")).toBe("blob:tall");
  });

  it("renders nothing for 16:10", () => {
    const host = render(<DisplayChoice preview={{ url: "blob:wide", width: 2560, height: 1600, kind: "image" }} value="frame" onChange={() => {}} />);
    expect(host.innerHTML).toBe("");
  });
});

function Harness({ onDraft }: { onDraft: (image: WorkImage) => void }) {
  const [image, setImage] = useState<WorkImage>({ id: "one", image: "media/work/x/one-1234abcd" });
  onDraft(image);
  return (
    <>
      <button data-uploaded onClick={() => setImage((current) => ({ ...current, image: "media/work/x/one-ffff0000" }))} />
      <ImageCard image={image} imageKey="media/work/x/one" controls={null} locked={false} takenIds={[]} issues={[]} preview={tall} onChange={setImage} onRemove={() => {}} />
    </>
  );
}

describe("ImageCard display choice", () => {
  it("sets display natural, removes it for Frame, and keeps a choice across the upload result", () => {
    let draft: WorkImage = { id: "one" };
    const host = render(<Harness onDraft={(image) => (draft = image)} />);
    act(() => host.querySelector<HTMLButtonElement>("button[aria-expanded]")!.click());
    const radios = () => [...host.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    act(() => radios()[1].click());
    expect(draft.display).toBe("natural");
    act(() => host.querySelector<HTMLButtonElement>("[data-uploaded]")!.click());
    expect(draft.image).toBe("media/work/x/one-ffff0000");
    expect(draft.display).toBe("natural");
    expect(radios()[1].checked).toBe(true);
    act(() => radios()[2].click());
    expect(draft.display).toBe("crop");
    act(() => radios()[0].click());
    expect("display" in draft).toBe(false);
  });
});
