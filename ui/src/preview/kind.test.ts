import { describe, expect, it } from "vitest";

import type { Entry } from "../fs/api";
import { previewKind } from "./kind";

function entry(name: string, kind: Entry["kind"] = "file"): Entry {
  return {
    name,
    path: `C:\\tmp\\${name}`,
    kind,
    size: 1,
    modifiedMs: null,
    hidden: false,
  };
}

describe("previewKind", () => {
  it("treats image extensions as images", () => {
    for (const name of ["a.png", "b.webp", "c.svg"]) {
      expect(previewKind(entry(name)), name).toBe("image");
    }
  });

  it("treats text/code extensions as text", () => {
    for (const name of ["a.rs", "b.ts", "c.md", "d.txt", "main.cpp", "lib.h", "app.cs"]) {
      expect(previewKind(entry(name)), name).toBe("text");
    }
  });

  it("treats pdf as a pdf preview", () => {
    expect(previewKind(entry("doc.pdf"))).toBe("pdf");
    expect(previewKind(entry("DOC.PDF"))).toBe("pdf");
  });

  it("treats docx as a paged document preview", () => {
    expect(previewKind(entry("report.docx"))).toBe("docx");
    expect(previewKind(entry("REPORT.DOCX"))).toBe("docx");
  });

  it("is case-insensitive", () => {
    expect(previewKind(entry("photo.PNG"))).toBe("image");
    expect(previewKind(entry("README.MD"))).toBe("text");
  });

  it("rejects executables and extension-less files", () => {
    expect(previewKind(entry("setup.exe"))).toBe("none");
    expect(previewKind(entry("LICENSE"))).toBe("none");
  });

  it("shows nothing for directories and symlinks", () => {
    expect(previewKind(entry("folder", "dir"))).toBe("none");
    expect(previewKind(entry("link", "symlink"))).toBe("none");
  });
});
