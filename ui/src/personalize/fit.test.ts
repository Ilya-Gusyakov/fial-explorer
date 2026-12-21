import { describe, expect, it } from "vitest";

import { UPSCALE_LIMIT, wallpaperFitMode } from "./fit";

const viewport = { width: 1296, height: 809 };
const big = { width: 1920, height: 1080 };
const small = { width: 512, height: 288 };
const exact = { width: 1296, height: 809 };

describe("wallpaperFitMode", () => {
  it("auto keeps cover when the picture already covers the window sharply", () => {
    expect(wallpaperFitMode("auto", big, viewport)).toBe("cover");
    expect(wallpaperFitMode("auto", exact, viewport)).toBe("cover");
  });

  it("auto switches to fit when cover would blow small pictures up", () => {
    expect(wallpaperFitMode("auto", small, viewport)).toBe("fit");
    // Cover scale 1296/1024 ≈ 1.27 > 1.25 → fit.
    expect(wallpaperFitMode("auto", { width: 1024, height: 600 }, viewport)).toBe("fit");
    // Cover scale 1296/1100 ≈ 1.18 → still crisp enough for cover.
    expect(wallpaperFitMode("auto", { width: 1100, height: 700 }, viewport)).toBe("cover");
    expect(UPSCALE_LIMIT).toBe(1.25);
  });

  it("explicit modes win over auto", () => {
    expect(wallpaperFitMode("cover", small, viewport)).toBe("cover");
    expect(wallpaperFitMode("fit", big, viewport)).toBe("fit");
  });

  it("videos always cover and unknown sizes wait in cover", () => {
    expect(wallpaperFitMode("auto", small, viewport, "video")).toBe("cover");
    expect(wallpaperFitMode("fit", big, viewport, "video")).toBe("cover");
    expect(wallpaperFitMode("auto", null, viewport)).toBe("cover");
    expect(wallpaperFitMode("auto", { width: 0, height: 0 }, viewport)).toBe("cover");
  });
});
