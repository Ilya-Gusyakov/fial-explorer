import { describe, expect, it } from "vitest";

import { driveUsage, userDirLabel } from "./home";

describe("driveUsage", () => {
  it("computes the used percentage and normal tone", () => {
    expect(
      driveUsage({ freeBytes: 50, totalBytes: 100 }),
    ).toEqual({ ready: true, percent: 50, tone: "ok", freeBytes: 50, totalBytes: 100 });
  });

  it("flags warn from 75% and full from 90%", () => {
    expect(driveUsage({ freeBytes: 24, totalBytes: 100 }).tone).toBe("warn");
    expect(driveUsage({ freeBytes: 25, totalBytes: 100 }).tone).toBe("warn");
    expect(driveUsage({ freeBytes: 10, totalBytes: 100 }).tone).toBe("full");
    expect(driveUsage({ freeBytes: 0, totalBytes: 100 }).percent).toBe(100);
  });

  it("clamps odd inputs and reports not-ready drives", () => {
    expect(driveUsage({ freeBytes: -5, totalBytes: 100 }).percent).toBe(100);
    expect(driveUsage({ freeBytes: 150, totalBytes: 100 }).percent).toBe(0);
    expect(
      driveUsage({ freeBytes: null, totalBytes: 100 }),
    ).toMatchObject({ ready: false, percent: 0, tone: "ok" });
    expect(
      driveUsage({ freeBytes: 0, totalBytes: 0 }),
    ).toMatchObject({ ready: false, percent: 0 });
  });
});

describe("userDirLabel", () => {
  it("maps known folder ids to Russian labels and falls back to the id", () => {
    expect(userDirLabel("downloads")).toBe("Загрузки");
    expect(userDirLabel("videos")).toBe("Видео");
    expect(userDirLabel("custom")).toBe("custom");
  });
});
