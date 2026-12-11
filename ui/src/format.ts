// Display formatting for list columns. Locale follows the UI language (ru).

export function formatSize(size: number, kind: "dir" | "file" | "symlink"): string {
  if (kind === "dir") {
    return "—";
  }
  const units = ["Б", "КБ", "МБ", "ГБ", "ТБ"];
  let value = size;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const text = value.toFixed(unit === 0 ? 0 : 1).replace(/\.0$/, "");
  return `${text} ${units[unit]}`;
}

export function formatDate(ms: number | null): string {
  if (ms === null) {
    return "—";
  }
  return new Date(ms).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}
