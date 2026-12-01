import { describe, expect, it } from "vitest";
import { checkType, checkWorkDimensions, isHeic, isSixteenTen, ratioLabel, workSizeWarning } from "@/lib/media/rules";

describe("upload rules", () => {
  it("accept product-page images and clips of any ratio from 1:3 to 3:1, from 320px wide", () => {
    expect(checkWorkDimensions(640, 960, "image")).toBeNull();
    expect(checkWorkDimensions(886, 1920, "clip")).toBeNull();
    expect(checkWorkDimensions(2560, 1600, "image")).toBeNull();
    expect(checkWorkDimensions(320, 960, "image")).toBeNull();
  });
  it("reject other ratios and small media with the reason", () => {
    expect(checkWorkDimensions(1600, 400, "image")).toBe("The image is 1600×400; product-page images take ratios from 1:3 to 3:1.");
    expect(checkWorkDimensions(1600, 400, "clip")).toBe("The clip is 1600×400; product-page clips take ratios from 1:3 to 3:1.");
    expect(checkWorkDimensions(300, 200, "image")).toBe("The image is 300px wide; it needs at least 320px.");
    expect(checkWorkDimensions(300, 200, "clip")).toBe("The clip is 300px wide; it needs at least 320px.");
  });
  it("warns, never refuses, under 1280px wide", () => {
    expect(workSizeWarning(640)).toBe("Under 1280px wide: it shows at its own size, never enlarged.");
    expect(workSizeWarning(1280)).toBeNull();
  });
  it("knows 16:10 within 1%", () => {
    expect(isSixteenTen(2560, 1600)).toBe(true);
    expect(isSixteenTen(1281, 800)).toBe(true);
    expect(isSixteenTen(1600, 1200)).toBe(false);
  });
  it("labels ratios", () => {
    expect(ratioLabel(640, 960)).toBe("2:3");
    expect(ratioLabel(2560, 1600)).toBe("16:10");
    expect(ratioLabel(886, 1920)).toBe("0.46:1");
  });
  it("accept PNG and JPEG only on the server, and name HEIC in the hint", () => {
    expect(checkType("image/png")).toBeNull();
    expect(checkType("image/jpeg")).toBeNull();
    expect(checkType("image/heic")).toBe("Use a PNG, JPEG or HEIC.");
    expect(checkType("image/gif")).toBe("Use a PNG, JPEG or HEIC.");
  });
  it("spot HEIC by type, or by extension when Chrome reports no type", () => {
    expect(isHeic({ name: "IMG_0001.HEIC", type: "image/heic" })).toBe(true);
    expect(isHeic({ name: "photo", type: "image/heif" })).toBe(true);
    expect(isHeic({ name: "IMG_0001.HEIC", type: "" })).toBe(true);
    expect(isHeic({ name: "scan.heif", type: "application/octet-stream" })).toBe(true);
    expect(isHeic({ name: "IMG_0001.jpg", type: "image/jpeg" })).toBe(false);
    expect(isHeic({ name: "heic.png", type: "image/png" })).toBe(false);
  });
});
