import { describe, expect, it } from "vitest";

import { colorToken, FOLDER_COLORS, isFolderColor } from "./meta";

describe("FOLDER_COLORS", () => {
  it("holds exactly the seven preset values fx-meta accepts", () => {
    expect([...FOLDER_COLORS]).toEqual([
      "red",
      "orange",
      "yellow",
      "green",
      "blue",
      "purple",
      "gray",
    ]);
  });
});

describe("colorToken", () => {
  it("maps a preset color to its CSS custom property", () => {
    expect(colorToken("red")).toBe("var(--fx-color-red)");
    expect(colorToken("gray")).toBe("var(--fx-color-gray)");
  });
});

describe("isFolderColor", () => {
  it("accepts every preset color", () => {
    for (const color of FOLDER_COLORS) {
      expect(isFolderColor(color)).toBe(true);
    }
  });

  it("rejects anything outside the preset", () => {
    expect(isFolderColor("pink")).toBe(false);
    expect(isFolderColor("")).toBe(false);
    expect(isFolderColor("RED")).toBe(false);
  });
});
