import { describe, expect, it } from "vitest";

import {
  canDropInto,
  droppablePaths,
  isInsideOrSame,
  parentDir,
  rootOf,
  transferMode,
} from "./transfer";

describe("rootOf", () => {
  it("normalizes drive letters", () => {
    expect(rootOf("D:\\games\\file.txt")).toBe("d:\\");
    expect(rootOf("d:/games")).toBe("d:\\");
    expect(rootOf("D:")).toBe("d:\\");
  });

  it("keeps the server and share of UNC paths (WSL included)", () => {
    expect(rootOf("\\\\wsl.localhost\\Ubuntu\\home\\me")).toBe(
      "\\\\wsl.localhost\\ubuntu",
    );
    expect(rootOf("\\\\server\\share\\dir")).toBe("\\\\server\\share");
  });
});

describe("parentDir", () => {
  it("walks one level up and stops at roots", () => {
    expect(parentDir("C:\\a\\b.txt")).toBe("C:\\a");
    expect(parentDir("C:\\a")).toBe("C:\\");
    expect(parentDir("C:\\")).toBeNull();
    expect(parentDir("D:/a/b")).toBe("D:\\a");
  });

  it("handles UNC roots", () => {
    expect(parentDir("\\\\srv\\share\\a\\b")).toBe("\\\\srv\\share\\a");
    expect(parentDir("\\\\srv\\share\\a")).toBe("\\\\srv\\share");
    expect(parentDir("\\\\srv\\share")).toBeNull();
  });
});

describe("isInsideOrSame", () => {
  it("detects the folder itself and its subtree, case-insensitively", () => {
    expect(isInsideOrSame("D:\\games", "D:\\games")).toBe(true);
    expect(isInsideOrSame("D:\\games", "d:\\games\\sub")).toBe(true);
    expect(isInsideOrSame("D:\\games", "D:\\games2")).toBe(false);
    expect(isInsideOrSame("D:\\games\\file.txt", "D:\\games\\other")).toBe(false);
  });
});

describe("droppablePaths and canDropInto", () => {
  it("drops sources that already live directly in the destination folder", () => {
    expect(
      droppablePaths(["D:\\games\\a.txt", "D:\\games\\sub\\b.txt"], "D:\\games"),
    ).toEqual(["D:\\games\\sub\\b.txt"]);
  });

  it("refuses a folder dropped into itself or a subfolder", () => {
    expect(canDropInto(["D:\\games"], "D:\\games")).toBe(false);
    expect(canDropInto(["D:\\games"], "D:\\games\\sub")).toBe(false);
  });

  it("allows moving onto another folder and rejects empty destinations", () => {
    expect(canDropInto(["D:\\games\\a.txt"], "D:\\other")).toBe(true);
    expect(canDropInto(["D:\\games\\a.txt"], "D:\\games")).toBe(false);
    expect(canDropInto(["D:\\games\\a.txt"], "")).toBe(false);
    expect(canDropInto([], "D:\\other")).toBe(false);
  });
});

describe("transferMode", () => {
  it("copies with Ctrl and moves with Shift", () => {
    expect(transferMode(["D:\\a\\x"], "D:\\b", true, false)).toBe("copy");
    expect(transferMode(["D:\\a\\x"], "D:\\b", false, true)).toBe("move");
    // Ctrl wins when both are held (Windows copy override).
    expect(transferMode(["D:\\a\\x"], "D:\\b", true, true)).toBe("copy");
  });

  it("moves within a volume and copies across volumes", () => {
    expect(transferMode(["D:\\a\\x"], "D:\\b", false, false)).toBe("move");
    expect(transferMode(["D:\\a\\x"], "C:\\b", false, false)).toBe("copy");
    expect(transferMode(["\\\\wsl.localhost\\Ubuntu\\home\\x"], "D:\\b", false, false)).toBe(
      "copy",
    );
  });
});
