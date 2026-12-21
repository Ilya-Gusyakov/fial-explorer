// Home dashboard helpers: labels/icons meta for the user folders and drive
// usage tone thresholds, kept pure so the card grid stays a thin view.

export type UserDirId =
  | "home"
  | "desktop"
  | "downloads"
  | "documents"
  | "pictures"
  | "videos";

export const USER_DIR_LABELS: Record<string, string> = {
  home: "Домашняя папка",
  desktop: "Рабочий стол",
  downloads: "Загрузки",
  documents: "Документы",
  pictures: "Изображения",
  videos: "Видео",
};

export function userDirLabel(id: string): string {
  return USER_DIR_LABELS[id] ?? id;
}

export type DriveTone = "ok" | "warn" | "full";

export interface DriveUsage {
  ready: boolean;
  percent: number;
  tone: DriveTone;
  freeBytes: number | null;
  totalBytes: number | null;
}

/** Used share of a drive: 0..100 and a warning tone at 75%/90%. */
export function driveUsage(drive: {
  freeBytes: number | null;
  totalBytes: number | null;
}): DriveUsage {
  const { freeBytes, totalBytes } = drive;
  if (freeBytes === null || totalBytes === null || totalBytes <= 0) {
    return { ready: false, percent: 0, tone: "ok", freeBytes, totalBytes };
  }
  const used = Math.min(totalBytes, Math.max(0, totalBytes - freeBytes));
  const percent = Math.min(100, Math.max(0, (used / totalBytes) * 100));
  const tone: DriveTone = percent >= 90 ? "full" : percent >= 75 ? "warn" : "ok";
  return { ready: true, percent, tone, freeBytes, totalBytes };
}
