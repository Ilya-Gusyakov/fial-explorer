import { describe, expect, it } from "vitest";

import { normalizePathInput } from "./input";

describe("normalizePathInput", () => {
  it("trims surrounding whitespace", () => {
    expect(normalizePathInput("  D:\\games  ")).toBe("D:\\games");
  });

  it("strips matching surrounding quotes", () => {
    expect(normalizePathInput('"C:\\Program Files"')).toBe("C:\\Program Files");
    expect(normalizePathInput("  'C:\\Temp'  ")).toBe("C:\\Temp");
  });

  it("keeps an unmatched quote as part of the path", () => {
    expect(normalizePathInput('"C:\\Temp')).toBe('"C:\\Temp');
  });

  it("expands a lone tilde to the home folder", () => {
    expect(normalizePathInput("~", "C:\\Users\\ilyag")).toBe("C:\\Users\\ilyag");
  });

  it("expands a tilde prefix with either slash", () => {
    expect(normalizePathInput("~/docs", "C:\\Users\\ilyag")).toBe(
      "C:\\Users\\ilyag\\docs",
    );
    expect(normalizePathInput("~\\docs", "C:\\Users\\ilyag\\")).toBe(
      "C:\\Users\\ilyag\\docs",
    );
  });

  it("leaves a tilde alone when the home folder is unknown", () => {
    expect(normalizePathInput("~/docs", null)).toBe("~/docs");
    expect(normalizePathInput("~", null)).toBe("~");
  });

  it("returns an empty string for blank input", () => {
    expect(normalizePathInput("   ")).toBe("");
    expect(normalizePathInput('""')).toBe("");
  });
});
