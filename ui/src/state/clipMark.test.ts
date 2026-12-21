import { describe, expect, it } from "vitest";

import { clipboardMark, clipboardPathSet, normalizeClipPath } from "./clipMark";

describe("clipboardMark", () => {
  it("returns null without a buffer or for unrelated paths", () => {
    expect(clipboardMark("C:\\a\\b.txt", null)).toBeNull();
    expect(
      clipboardMark("C:\\other.txt", { mode: "copy", paths: ["C:\\a\\b.txt"] }),
    ).toBeNull();
  });

  it("marks copied and cut entries", () => {
    expect(
      clipboardMark("C:\\a\\b.txt", { mode: "copy", paths: ["C:\\a\\b.txt"] }),
    ).toBe("copy");
    expect(
      clipboardMark("C:\\a\\b.txt", { mode: "cut", paths: ["C:\\a\\b.txt"] }),
    ).toBe("cut");
  });

  it("matches case-insensitively and ignores trailing separators", () => {
    expect(
      clipboardMark("c:\\A\\B.TXT", { mode: "cut", paths: ["C:\\a\\b.txt\\"] }),
    ).toBe("cut");
    expect(
      clipboardMark("D:\\Folder", { mode: "copy", paths: ["d:/folder/"] }),
    ).toBe("copy");
    expect(
      clipboardMark("D:\\Folder", { mode: "copy", paths: ["d:/folder-2"] }),
    ).toBeNull();
  });

  it("builds a normalized lookup set", () => {
    expect(clipboardPathSet(null).size).toBe(0);
    const set = clipboardPathSet({ mode: "copy", paths: ["C:\\A", "d:\\b\\"] });
    expect(set.has("c:\\a")).toBe(true);
    expect(set.has("d:\\b")).toBe(true);
  });
});

describe("normalizeClipPath", () => {
  it("lowercases and strips trailing separators", () => {
    expect(normalizeClipPath("C:\\Users\\Ilya\\")).toBe("c:\\users\\ilya");
    expect(normalizeClipPath("C:\\")).toBe("c:");
    expect(normalizeClipPath("/")).toBe("");
  });
});
