import { beforeEach, describe, expect, it } from "vitest";

import { register, run, search, unregister, type Command } from "./registry";

function command(id: string, title: string, runs: string[] = []): Command {
  return { id, title, run: () => { runs.push(id); } };
}

describe("registry", () => {
  let ran: string[];

  beforeEach(() => {
    ran = [];
    unregister("test.a");
    unregister("test.b");
    unregister("test.theme");
  });

  describe("bookmarks commands", () => {
    it("are registered and safe to run without a bridge", () => {
      expect(run("bookmarks.add")).toBe(true);
      expect(run("bookmarks.remove")).toBe(true);
    });
  });

  describe("register/run", () => {
    it("runs a registered command exactly once", () => {
      register(command("test.a", "First", ran));

      expect(run("test.a")).toBe(true);
      expect(ran).toEqual(["test.a"]);
    });

    it("returns false for an unknown id and for a removed one", () => {
      expect(run("test.missing")).toBe(false);

      register(command("test.a", "First", ran));
      unregister("test.a");

      expect(run("test.a")).toBe(false);
      expect(ran).toEqual([]);
    });
  });

  describe("search", () => {
    beforeEach(() => {
      register(command("test.theme", "Переключить тему"));
      register(command("test.close", "Закрыть вкладку"));
    });

    it("returns all commands for an empty query", () => {
      const ids = search("").map((cmd) => cmd.id);

      expect(ids).toContain("test.theme");
      expect(ids).toContain("test.close");
    });

    it("finds by subsequence of the id", () => {
      expect(search("them").map((cmd) => cmd.id)).toContain("test.theme");
    });

    it("finds by subsequence of the russian title, case-insensitive", () => {
      expect(search("тему").map((cmd) => cmd.id)).toContain("test.theme");
      expect(search("ЗАКР").map((cmd) => cmd.id)).toContain("test.close");
    });

    it("returns nothing when no command matches", () => {
      expect(search("zzzzqqqq")).toEqual([]);
    });
  });
});
