// Cleanup page model: category metadata, defaults and pure display helpers.
// The backend only knows category ids and sizes; labels and safety wording
// live here with the rest of the UI copy.

export const CLEANUP_PATH = "@cleanup";

export type CleanupCategoryId =
  | "user-temp"
  | "system-temp"
  | "crash-dumps"
  | "browser-cache"
  | "recycle-bin";

export interface CleanupCategory {
  id: CleanupCategoryId | string;
  bytes: number;
  files: number;
  available: boolean;
}

export interface CleanupProgress {
  bytesDone: number;
  bytesTotal: number;
  filesDone: number;
  filesTotal: number;
  current: string;
}

export interface CleanupResult {
  freedBytes: number;
  removedFiles: number;
  skippedFiles: number;
  cancelled: boolean;
}

export interface CleanupCategoryMeta {
  id: CleanupCategoryId;
  title: string;
  description: string;
  /** Pre-checked when the scan arrives (the safest categories). */
  preselected: boolean;
}

export const CLEANUP_CATEGORIES: CleanupCategoryMeta[] = [
  {
    id: "user-temp",
    title: "Временные файлы пользователя",
    description:
      "Папка Temp: файлы старше суток, оставшиеся от программ и установщиков.",
    preselected: true,
  },
  {
    id: "browser-cache",
    title: "Кэш браузеров",
    description:
      "Кэш Edge, Chrome и Яндекс Браузера. История, пароли и cookies не трогаются.",
    preselected: true,
  },
  {
    id: "crash-dumps",
    title: "Отчёты о падениях",
    description: "Дампы аварийных завершений программ из папки CrashDumps.",
    preselected: true,
  },
  {
    id: "system-temp",
    title: "Системный Temp",
    description:
      "Общая временная папка Windows (файлы старше суток). Занятые системой пропускаются.",
    preselected: false,
  },
  {
    id: "recycle-bin",
    title: "Корзина",
    description: "Полностью очищает корзину штатным способом Windows.",
    preselected: false,
  },
];

export interface CleanupSelectionSummary {
  bytes: number;
  files: number;
}

/** Categories checked on the first scan: safe, available and non-empty. */
export function defaultSelection(categories: CleanupCategory[]): Set<string> {
  const byId = new Map(categories.map((item) => [item.id, item]));
  const selected = new Set<string>();
  for (const meta of CLEANUP_CATEGORIES) {
    const category = byId.get(meta.id);
    if (meta.preselected && category !== undefined && category.available && category.files > 0) {
      selected.add(meta.id);
    }
  }
  return selected;
}

/** Total size/count of the currently checked categories. */
export function selectionSummary(
  categories: CleanupCategory[],
  selected: Iterable<string>,
): CleanupSelectionSummary {
  const wanted = new Set(selected);
  let bytes = 0;
  let files = 0;
  for (const category of categories) {
    if (wanted.has(category.id) && category.available) {
      bytes += category.bytes;
      files += category.files;
    }
  }
  return { bytes, files };
}

/** Russian noun form for a file count: «1 файл», «2 файла», «5 файлов». */
export function fileCountLabel(count: number): string {
  const mod100 = Math.abs(count) % 100;
  const mod10 = mod100 % 10;
  let word = "файлов";
  if (mod100 < 11 || mod100 > 19) {
    if (mod10 === 1) {
      word = "файл";
    } else if (mod10 >= 2 && mod10 <= 4) {
      word = "файла";
    }
  }
  return `${count.toLocaleString("ru-RU")} ${word}`;
}

/** Progress percentage of the cleanup run; null means indeterminate. */
export function cleanupPercent(progress: CleanupProgress | null): number | null {
  if (progress === null) {
    return null;
  }
  if (progress.bytesTotal > 0) {
    return Math.min(100, Math.floor((progress.bytesDone / progress.bytesTotal) * 100));
  }
  if (progress.filesTotal > 0) {
    return Math.min(100, Math.floor((progress.filesDone / progress.filesTotal) * 100));
  }
  return null;
}
