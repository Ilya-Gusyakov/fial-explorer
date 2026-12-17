import { describe, expect, it } from "vitest";

import { fileIconKind } from "./fileIcon";

describe("fileIconKind", () => {
  it("classifies executables and scripts", () => {
    for (const name of ["app.exe", "run.BAT", "setup.cmd", "tool.ps1", "screen.scr", "old.com"]) {
      expect(fileIconKind(name)).toBe("executable");
    }
  });

  it("classifies system libraries and drivers", () => {
    for (const name of ["kernel32.dll", "lib.ocx", "driver.sys", "control.drv"]) {
      expect(fileIconKind(name)).toBe("library");
    }
  });

  it("classifies installers and shortcuts", () => {
    expect(fileIconKind("setup.msi")).toBe("installer");
    expect(fileIconKind("app.msix")).toBe("installer");
    expect(fileIconKind("game.lnk")).toBe("shortcut");
    expect(fileIconKind("site.url")).toBe("shortcut");
  });

  it("leaves ordinary files to the shell application icon", () => {
    for (const name of ["notes.txt", "photo.png", "archive.zip", "movie.mkv", "README", "a.b.c.pdf"]) {
      expect(fileIconKind(name)).toBe("generic");
    }
  });

  it("ignores the extension case and dotfiles without an extension", () => {
    expect(fileIconKind("TOOL.EXE")).toBe("executable");
    expect(fileIconKind(".gitignore")).toBe("generic");
    expect(fileIconKind("file.")).toBe("generic");
  });
});
