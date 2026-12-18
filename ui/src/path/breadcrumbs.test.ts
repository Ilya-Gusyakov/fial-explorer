import { describe, expect, it } from "vitest";

import { splitPath } from "./breadcrumbs";

describe("splitPath", () => {
  it("splits a windows path into drive-rooted crumbs", () => {
    expect(splitPath("C:\\Users\\ilyag\\fial-explorer")).toEqual([
      { label: "C:", path: "C:\\" },
      { label: "Users", path: "C:\\Users" },
      { label: "ilyag", path: "C:\\Users\\ilyag" },
      { label: "fial-explorer", path: "C:\\Users\\ilyag\\fial-explorer" },
    ]);
  });

  it("a drive root is a single crumb", () => {
    expect(splitPath("C:\\")).toEqual([{ label: "C:", path: "C:\\" }]);
    expect(splitPath("c:")).toEqual([{ label: "c:", path: "c:\\" }]);
  });

  it("ignores trailing separators and accepts forward slashes", () => {
    expect(splitPath("C:/Users/ilyag/")).toEqual([
      { label: "C:", path: "C:\\" },
      { label: "Users", path: "C:\\Users" },
      { label: "ilyag", path: "C:\\Users\\ilyag" },
    ]);
  });

  it("splits a POSIX path with a root slash crumb", () => {
    expect(splitPath("/home/user/docs")).toEqual([
      { label: "/", path: "/" },
      { label: "home", path: "/home" },
      { label: "user", path: "/home/user" },
      { label: "docs", path: "/home/user/docs" },
    ]);
    expect(splitPath("/")).toEqual([{ label: "/", path: "/" }]);
  });

  it("an empty path has no crumbs", () => {
    expect(splitPath("")).toEqual([]);
  });

  it("splits a UNC share path (WSL) without falling into the POSIX branch", () => {
    expect(splitPath("\\\\wsl.localhost\\Ubuntu\\home\\user")).toEqual([
      { label: "\\\\wsl.localhost\\Ubuntu", path: "\\\\wsl.localhost\\Ubuntu" },
      { label: "home", path: "\\\\wsl.localhost\\Ubuntu\\home" },
      { label: "user", path: "\\\\wsl.localhost\\Ubuntu\\home\\user" },
    ]);
    expect(splitPath("\\\\wsl.localhost\\Ubuntu\\")).toEqual([
      { label: "\\\\wsl.localhost\\Ubuntu", path: "\\\\wsl.localhost\\Ubuntu" },
    ]);
    expect(splitPath("//wsl.localhost/Ubuntu/home")).toEqual([
      { label: "\\\\wsl.localhost\\Ubuntu", path: "\\\\wsl.localhost\\Ubuntu" },
      { label: "home", path: "\\\\wsl.localhost\\Ubuntu\\home" },
    ]);
  });
});
