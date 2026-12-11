import { describe, expect, it } from "vitest";

import { formatDate, formatSize } from "./format";

describe("formatSize", () => {
  it("formats bytes", () => {
    expect(formatSize(5, "file")).toBe("5 Б");
  });

  it("formats kilo- and megabytes", () => {
    expect(formatSize(2048, "file")).toBe("2 КБ");
    expect(formatSize(1536, "file")).toBe("1.5 КБ");
    expect(formatSize(1048576, "file")).toBe("1 МБ");
  });

  it("leaves directories without a size", () => {
    expect(formatSize(0, "dir")).toBe("—");
  });
});

describe("formatDate", () => {
  it("formats a timestamp in ru locale", () => {
    expect(formatDate(new Date(2024, 0, 2, 3, 4).getTime())).toBe("02.01.24, 03:04");
  });

  it("renders unknown dates as a dash", () => {
    expect(formatDate(null)).toBe("—");
  });
});
