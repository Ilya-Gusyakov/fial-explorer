import { describe, expect, it } from "vitest";

import { smoothPath, type Point } from "./smoothPath";

function count(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

describe("smoothPath", () => {
  it("returns an empty string for no points", () => {
    expect(smoothPath([])).toBe("");
  });

  it("a single point is just a move command", () => {
    expect(smoothPath([{ x: 10, y: 5 }])).toBe("M10.0 5.0");
  });

  it("two points give one cubic segment through both points", () => {
    const path = smoothPath([
      { x: 0, y: 10 },
      { x: 10, y: 0 },
    ]);
    expect(path.startsWith("M0.0 10.0")).toBe(true);
    expect(count(path, "C")).toBe(1);
    expect(path.endsWith("10.0 0.0")).toBe(true);
  });

  it("uses one cubic segment per gap and lands on the last point", () => {
    const points: Point[] = [
      { x: 0, y: 10 },
      { x: 10, y: 4 },
      { x: 20, y: 8 },
      { x: 30, y: 0 },
    ];
    const path = smoothPath(points);
    expect(path.startsWith("M0.0 10.0")).toBe(true);
    expect(count(path, "C")).toBe(3);
    expect(count(path, "L")).toBe(0);
    expect(path.endsWith("30.0 0.0")).toBe(true);
  });

  it("a flat line stays flat (control points keep the same y)", () => {
    const path = smoothPath([
      { x: 0, y: 5 },
      { x: 10, y: 5 },
      { x: 20, y: 5 },
    ]);
    // Every number after a C command is a control/end coordinate; all y are 5.
    const numbers = path.replace(/[MC]/g, " ").trim().split(/[ ,]+/).map(Number);
    expect(numbers.length % 2).toBe(0);
    for (let i = 1; i < numbers.length; i += 2) {
      expect(numbers[i]).toBeCloseTo(5, 5);
    }
  });
});
