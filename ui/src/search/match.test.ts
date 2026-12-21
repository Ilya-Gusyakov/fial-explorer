import { describe, expect, it } from "vitest";

import { compileMatcher, fuzzyMatch, globToRegexSource } from "./match";

const file = (name: string, path = `C:\\dir\\${name}`) => ({ name, path });

describe("fuzzyMatch", () => {
  it("matches subsequences case-insensitively", () => {
    expect(fuzzyMatch("AnnualReport.pdf", "arp")).toBe(true);
    expect(fuzzyMatch("AnnualReport.pdf", "rip")).toBe(false);
    expect(fuzzyMatch("abc", "")).toBe(true);
  });
});

describe("globToRegexSource", () => {
  it("keeps single star inside a path segment and lets ** cross slashes", () => {
    const single = new RegExp(globToRegexSource("*.png"), "i");
    expect(single.test("photo.png")).toBe(true);
    expect(single.test("photo.jpg")).toBe(false);

    const deep = new RegExp(globToRegexSource("src/**/*.rs"), "i");
    expect(deep.test("src/main.rs")).toBe(true);
    expect(deep.test("src/app/mod.rs")).toBe(true);
    expect(deep.test("src/app/mod.ts")).toBe(false);
  });

  it("supports ?, classes and braces", () => {
    const q = new RegExp(globToRegexSource("report?.pdf"), "i");
    expect(q.test("report1.pdf")).toBe(true);
    expect(q.test("report10.pdf")).toBe(false);

    const cls = new RegExp(globToRegexSource("img[!0-9].png"), "i");
    expect(cls.test("imga.png")).toBe(true);
    expect(cls.test("img5.png")).toBe(false);

    const braces = new RegExp(globToRegexSource("*.{ts,tsx}"), "i");
    expect(braces.test("app.ts")).toBe(true);
    expect(braces.test("app.tsx")).toBe(true);
    expect(braces.test("app.js")).toBe(false);
  });

  it("escapes regex specials", () => {
    const re = new RegExp(globToRegexSource("a+b(1).txt"));
    expect(re.test("a+b(1).txt")).toBe(true);
    expect(re.test("aab1.txt")).toBe(false);
  });
});

describe("compileMatcher", () => {
  it("matches substr exact and glob on names", () => {
    expect(compileMatcher("port", "substr").test(file("Report.pdf"))).toBe(true);
    expect(compileMatcher("report.pdf", "exact").test(file("Report.pdf"))).toBe(true);
    expect(compileMatcher("report.pdf", "exact").test(file("Report.pdf.bak"))).toBe(false);
    expect(compileMatcher("*.pdf", "glob").test(file("report.pdf"))).toBe(true);
    expect(compileMatcher("*.pdf", "glob").test(file("report.txt"))).toBe(false);
  });

  it("matches regex case-insensitively and reports broken patterns", () => {
    const ok = compileMatcher("^rep\\d+\\.pdf$", "regex");
    expect(ok.error).toBeNull();
    expect(ok.test(file("REP12.pdf"))).toBe(true);
    expect(ok.test(file("rep.pdf"))).toBe(false);

    const broken = compileMatcher("(", "regex");
    expect(broken.error).toMatch(/^regex:/);
    expect(broken.test(file("anything"))).toBe(false);
  });

  it("uses the full path with forward slashes for the path scope", () => {
    const glob = compileMatcher("dir/**/*.rs", "glob", "path");
    expect(glob.test(file("main.rs", "C:\\dir\\src\\main.rs"))).toBe(true);
    expect(glob.test(file("main.rs", "C:\\other\\main.rs"))).toBe(false);

    const fuzzy = compileMatcher("docs", "fuzzy", "path");
    expect(fuzzy.test(file("a.txt", "C:\\docs\\a.txt"))).toBe(true);
  });

  it("an empty pattern matches everything", () => {
    expect(compileMatcher("  ", "regex").test(file("x"))).toBe(true);
  });
});
