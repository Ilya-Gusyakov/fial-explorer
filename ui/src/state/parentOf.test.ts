import { describe, expect, it } from "vitest";

import { parentOf } from "./store";

describe("parentOf", () => {
  it("walks up a drive-rooted path and stops at the root", () => {
    expect(parentOf("C:\\Users\\ilyag\\docs")).toBe("C:\\Users\\ilyag");
    expect(parentOf("C:\\Users")).toBe("C:\\");
    expect(parentOf("C:\\")).toBeNull();
  });

  it("walks up a UNC share path and stops at the share root", () => {
    expect(parentOf("\\\\wsl.localhost\\Ubuntu\\home\\user")).toBe(
      "\\\\wsl.localhost\\Ubuntu\\home",
    );
    expect(parentOf("\\\\wsl.localhost\\Ubuntu\\home")).toBe(
      "\\\\wsl.localhost\\Ubuntu",
    );
    expect(parentOf("\\\\wsl.localhost\\Ubuntu")).toBeNull();
    expect(parentOf("\\\\wsl.localhost\\Ubuntu\\")).toBeNull();
  });

  it("accepts forward slashes in a UNC path", () => {
    expect(parentOf("//wsl.localhost/Ubuntu/home")).toBe(
      "//wsl.localhost/Ubuntu",
    );
    expect(parentOf("//wsl.localhost/Ubuntu")).toBeNull();
  });
});
