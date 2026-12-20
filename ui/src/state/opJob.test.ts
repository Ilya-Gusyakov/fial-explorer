import { describe, expect, it } from "vitest";

import { baseNameOf, opDetail, opPercent, opTitle, type OpJob } from "./opJob";

function job(patch: Partial<OpJob> = {}): OpJob {
  return {
    id: 1,
    kind: "copy",
    permanent: false,
    index: 1,
    count: 1,
    name: "a.txt",
    path: "C:\\src\\a.txt",
    bytesDone: 0,
    bytesTotal: 100,
    opId: 7,
    cancelling: false,
    state: "running",
    ...patch,
  };
}

describe("baseNameOf", () => {
  it("returns the last path segment", () => {
    expect(baseNameOf("C:\\src\\a.txt")).toBe("a.txt");
    expect(baseNameOf("C:\\src\\dir\\")).toBe("dir");
    expect(baseNameOf("a.txt")).toBe("a.txt");
    expect(baseNameOf("")).toBe("");
  });
});

describe("opPercent", () => {
  it("tracks bytes of the current transfer item", () => {
    expect(opPercent(job({ bytesDone: 25 }))).toBe(25);
    expect(opPercent(job({ bytesDone: 100, bytesTotal: 100 }))).toBe(100);
    // Defensive clamp when the backend reports slightly more than measured.
    expect(opPercent(job({ bytesDone: 120, bytesTotal: 100 }))).toBe(100);
  });

  it("is indeterminate until the transfer size is known", () => {
    expect(opPercent(job({ bytesTotal: null }))).toBeNull();
    expect(opPercent(job({ bytesTotal: 0 }))).toBeNull();
  });

  it("advances delete progress by queue position", () => {
    expect(
      opPercent(job({ kind: "delete", count: 4, index: 1, bytesTotal: null })),
    ).toBe(13);
    expect(
      opPercent(job({ kind: "delete", count: 4, index: 2, bytesTotal: null })),
    ).toBe(38);
    // A single folder has no item ticks: the bar stays indeterminate.
    expect(
      opPercent(job({ kind: "delete", count: 1, index: 1, bytesTotal: null })),
    ).toBeNull();
  });

  it("is full once done and unknown for other finished states", () => {
    expect(opPercent(job({ state: "done" }))).toBe(100);
    expect(opPercent(job({ state: "cancelled" }))).toBeNull();
    expect(opPercent(job({ state: "error" }))).toBeNull();
  });
});

describe("opTitle", () => {
  it("names the running operation and its outcome", () => {
    expect(opTitle(job({ kind: "copy" }))).toBe("Копирование");
    expect(opTitle(job({ kind: "move" }))).toBe("Перемещение");
    expect(opTitle(job({ kind: "delete" }))).toBe("Удаление");
    expect(opTitle(job({ state: "done" }))).toBe("Готово");
    expect(opTitle(job({ state: "cancelled" }))).toBe("Отменено");
    expect(opTitle(job({ state: "error" }))).toBe("Ошибка");
  });
});

describe("opDetail", () => {
  const format = (bytes: number) => `${bytes} B`;

  it("shows bytes while a transfer runs, or preparing before the first tick", () => {
    expect(opDetail(job({ bytesDone: 10, bytesTotal: 40 }), format)).toBe(
      "10 B из 40 B",
    );
    expect(opDetail(job({ bytesTotal: null }), format)).toBe("Подготовка…");
  });

  it("names the delete mode while deleting", () => {
    expect(opDetail(job({ kind: "delete" }), format)).toBe("В корзину");
    expect(opDetail(job({ kind: "delete", permanent: true }), format)).toBe(
      "Безвозвратно",
    );
  });

  it("describes finished states", () => {
    expect(opDetail(job({ kind: "copy", state: "done" }), format)).toBe("Скопировано");
    expect(opDetail(job({ kind: "move", state: "done" }), format)).toBe("Перемещено");
    expect(opDetail(job({ kind: "delete", state: "done" }), format)).toBe("Удалено");
    expect(opDetail(job({ state: "cancelled" }), format)).toBe("Операция отменена");
    expect(opDetail(job({ state: "error", error: "disk full" }), format)).toBe(
      "disk full",
    );
    expect(opDetail(job({ state: "error" }), format)).toBe("Операция не выполнена");
  });
});
