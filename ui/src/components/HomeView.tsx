import { convertFileSrc } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";

import { fileIcons, sysMetrics, userDirs, type Drive, type UserDir, type SysMetrics } from "../fs/api";
import { formatSize } from "../format";
import { driveUsage, userDirLabel } from "../home/home";
import { splitPath } from "../path/breadcrumbs";
import type { WallpaperSettings } from "../personalize/personalize";
import { smoothPath } from "../sparkline/smoothPath";

interface HomeViewProps {
  drives: Drive[];
  homePath: string | null;
  bookmarks: string[];
  /** Home background image with its blur/dim tuning; absent or empty path = none. */
  wallpaper?: WallpaperSettings;
  /** Navigate the active pane to a path (drive root, home folder, bookmark). */
  onOpen: (path: string) => void;
}

/** How often the CPU/RAM/GPU meters poll the backend. */
const METRICS_POLL_MS = 200;
/** Samples kept for the sparklines (~1 minute of history at 200 ms). */
const HISTORY_LEN = 300;

interface History {
  cpu: (number | null)[];
  mem: (number | null)[];
  gpu: (number | null)[];
}

const EMPTY_HISTORY: History = { cpu: [], mem: [], gpu: [] };

function pushSample(list: (number | null)[], value: number | null): (number | null)[] {
  const next = [...list, value];
  return next.length > HISTORY_LEN ? next.slice(next.length - HISTORY_LEN) : next;
}

/**
 * Home dashboard: drive cards with fill bars and icons first, quick links
 * next, and the CPU/RAM/GPU load demoted to a quiet sparkline strip at the
 * bottom. Shown when the active pane has the empty home path.
 */
export function HomeView({ drives, homePath, bookmarks, wallpaper, onOpen }: HomeViewProps) {
  const wallpaperPath = wallpaper?.path ?? "";
  const [metrics, setMetrics] = useState<SysMetrics | null>(null);
  const [history, setHistory] = useState<History>(EMPTY_HISTORY);
  const [diskIcons, setDiskIcons] = useState<Record<string, string | null>>({});
  const [folders, setFolders] = useState<UserDir[]>([]);

  useEffect(() => {
    let cancelled = false;
    userDirs()
      .then((list) => {
        if (!cancelled) {
          setFolders(list);
        }
      })
      .catch((err) => {
        console.error("fx_user_dirs failed", err);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const poll = () => {
      sysMetrics()
        .then((next) => {
          if (cancelled) {
            return;
          }
          setMetrics(next);
          setHistory((previous) => ({
            cpu: pushSample(previous.cpu, next.cpuPercent),
            mem: pushSample(previous.mem, next.memPercent),
            gpu: pushSample(previous.gpu, next.gpuPercent),
          }));
        })
        .catch((err) => {
          console.error("fx_sys_metrics failed", err);
        });
    };
    poll();
    const timer = window.setInterval(poll, METRICS_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  // Drive roots get their shell icon (the same one Explorer shows); the
  // vector drive glyph stays as a fallback while loading or when absent.
  // WSL shares are skipped: asking the shell about them would boot a stopped
  // distribution.
  const driveKey = drives
    .filter((drive) => drive.kind !== "wsl")
    .map((drive) => drive.path)
    .join("\u0000");
  useEffect(() => {
    if (driveKey === "") {
      return;
    }
    let cancelled = false;
    fileIcons(driveKey.split("\u0000"))
      .then((map) => {
        if (!cancelled) {
          setDiskIcons(map);
        }
      })
      .catch((err) => {
        console.error("fx_file_icons (drives) failed", err);
      });
    return () => {
      cancelled = true;
    };
  }, [driveKey]);

  return (
    <div className={wallpaperPath !== "" ? "home home--wallpaper" : "home"}>
      {wallpaperPath !== "" && (
        <div className="home__wallpaper" aria-hidden="true">
          <img
            className="home__wallpaper-img"
            src={convertFileSrc(wallpaperPath)}
            alt=""
            draggable={false}
            style={{ filter: `blur(${wallpaper?.blur ?? 0}px)` }}
          />
          <span
            className="home__wallpaper-dim"
            style={{ opacity: wallpaper?.dim ?? 0 }}
          />
        </div>
      )}
      <div className="home__scroll">
      <div className="home__inner">
        <section className="home__hero">
          <span className="home__eyebrow">Fial Explorer</span>
          <h1 className="home__title">Домашняя страница</h1>
          <p className="home__subtitle">
            Папки пользователя, диски и нагрузка системы — всё в одном месте.
          </p>
        </section>

        {folders.length > 0 && (
          <section className="home__section">
            <h2 className="home__heading">Папки пользователя</h2>
            <div className="home-cards">
              {folders.map((dir) => (
                <button
                  key={dir.id}
                  type="button"
                  className="home-card"
                  data-tip={dir.path}
                  onClick={() => onOpen(dir.path)}
                >
                  <span className="home-card__icon" aria-hidden="true">
                    <UserDirGlyph id={dir.id} />
                  </span>
                  <span className="home-card__text">
                    <span className="home-card__name">{userDirLabel(dir.id)}</span>
                    <span className="home-card__path">{dir.path}</span>
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}

        <section className="home__section">
          <h2 className="home__heading">Диски</h2>
          {drives.length === 0 ? (
            <div className="home__empty">Диски не найдены</div>
          ) : (
            <div className="disk-grid">
              {drives.map((drive) => {
                const usage = driveUsage(drive);
                const icon = diskIcons[drive.path];
                return (
                  <button
                    key={drive.path}
                    type="button"
                    className="disk"
                    data-tone={usage.tone}
                    data-ready={usage.ready ? "true" : "false"}
                    data-tip={`Открыть ${drive.path}`}
                    onClick={() => onOpen(drive.path)}
                  >
                    {usage.ready && (
                      <span
                        className="disk__level"
                        aria-hidden="true"
                        style={{ width: `${usage.percent}%` }}
                      />
                    )}
                    <span className="disk__icon" aria-hidden="true">
                      {icon ? (
                        <img
                          className="disk__img"
                          src={icon}
                          alt=""
                          draggable={false}
                        />
                      ) : (
                        <DriveGlyph />
                      )}
                    </span>
                    <span className="disk__main">
                      <span className="disk__top">
                        <span className="disk__name">{drive.label}</span>
                        <span className="disk__percent">
                          {usage.ready ? `${Math.round(usage.percent)}%` : "—"}
                        </span>
                      </span>
                      <span className="disk__info">
                        {usage.ready
                          ? `Свободно ${formatSize(usage.freeBytes!, "file")} из ${formatSize(usage.totalBytes!, "file")}`
                          : drive.kind === "wsl"
                            ? "Дистрибутив WSL"
                            : "Носитель не готов"}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {(homePath !== null || bookmarks.length > 0) && (
          <section className="home__section">
            <h2 className="home__heading">Быстрый переход</h2>
            <div className="home__links">
              {homePath !== null && (
                <button
                  type="button"
                  className="home__link"
                  data-tip={homePath}
                  onClick={() => onOpen(homePath)}
                >
                  Домашняя папка
                </button>
              )}
              {bookmarks.map((path) => (
                <button
                  key={path}
                  type="button"
                  className="home__link"
                  data-tip={path}
                  onClick={() => onOpen(path)}
                >
                  {splitPath(path).at(-1)?.label ?? path}
                </button>
              ))}
            </div>
          </section>
        )}

        <section className="home__section home__section--sys">
          <h2 className="home__heading">Система</h2>
          <div className="sys-row">
            <Sparkline
              label="CPU"
              value={metrics?.cpuPercent ?? null}
              points={history.cpu}
            />
            <Sparkline
              label="RAM"
              value={metrics?.memPercent ?? null}
              points={history.mem}
              detail={
                metrics === null
                  ? undefined
                  : `${formatSize(metrics.memUsedBytes, "file")} из ${formatSize(metrics.memTotalBytes, "file")}`
              }
            />
            <Sparkline
              label="GPU"
              value={metrics?.gpuPercent ?? null}
              points={history.gpu}
            />
          </div>
        </section>
      </div>
      </div>
    </div>
  );
}

/** Vector glyph for a home-dashboard user folder card. */
function UserDirGlyph({ id }: { id: string }) {
  const common = {
    width: 20,
    height: 20,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.6,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };
  switch (id) {
    case "home":
      return (
        <svg {...common}>
          <path d="M3.5 10.5 12 3.5l8.5 7M5.5 9.5V20h4.6v-5.5h3.8V20h4.6V9.5" />
        </svg>
      );
    case "desktop":
      return (
        <svg {...common}>
          <rect x="3" y="4.5" width="18" height="12" rx="2" />
          <path d="M8 20h8M12 16.5V20" />
        </svg>
      );
    case "downloads":
      return (
        <svg {...common}>
          <path d="M12 3.5v11M8 10.5l4 4 4-4M4 19.5h16" />
        </svg>
      );
    case "documents":
      return (
        <svg {...common}>
          <path d="M6 3.5h8l4 4v13H6z" />
          <path d="M14 3.5v4h4M9 12h6M9 15.5h6" />
        </svg>
      );
    case "pictures":
      return (
        <svg {...common}>
          <rect x="3" y="4.5" width="18" height="15" rx="2" />
          <circle cx="8.5" cy="9.5" r="1.5" />
          <path d="m4 17 4.5-4.5 3.5 3.5 3-3L20 17" />
        </svg>
      );
    case "videos":
      return (
        <svg {...common}>
          <rect x="3" y="5.5" width="13" height="13" rx="2" />
          <path d="m16 10 5-3v10l-5-3" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <path d="M3 7.5c0-1.1.9-2 2-2h4l2 2h8c1.1 0 2 .9 2 2V18c0 1.1-.9 2-2 2H5c-1.1 0-2-.9-2-2V7.5Z" />
        </svg>
      );
  }
}

/** Fallback vector drive glyph while the shell icon is loading or absent. */
function DriveGlyph() {
  return (
    <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
      <rect
        x="2.5"
        y="6"
        width="23"
        height="16"
        rx="3"
        fill="none"
        stroke="var(--fx-muted)"
        strokeWidth="1.8"
      />
      <path
        d="M6.5 18h8"
        fill="none"
        stroke="var(--fx-muted)"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <circle cx="20.5" cy="18" r="1.4" fill="var(--fx-muted)" />
    </svg>
  );
}

/**
 * Compact load meter: label, current percent and a 120-sample sparkline.
 * Deliberately quiet — lives under the drives, not competing with them.
 */
function Sparkline({
  label,
  value,
  points,
  detail,
}: {
  label: string;
  value: number | null;
  points: (number | null)[];
  detail?: string;
}) {
  const width = 120;
  const height = 80;
  const values = points.map((point) => (point === null ? null : Math.min(100, Math.max(0, point))));

  // The line fills the whole width with whatever samples exist so far, so the
  // graph is readable from the first seconds instead of hugging the right edge.
  const coords: Array<{ x: number; y: number; value: number }> = [];
  const n = values.length;
  const span = Math.max(1, n - 1);
  for (let i = 0; i < n; i += 1) {
    const v = values[i] ?? null;
    if (v === null) {
      continue;
    }
    const x = n === 1 ? width : (i / span) * width;
    const y = height - 1 - (v / 100) * (height - 2);
    coords.push({ x, y, value: v });
  }

  const line = smoothPath(coords);
  const area =
    coords.length > 1
      ? `${line} L${coords[coords.length - 1]!.x.toFixed(1)} ${height} L${coords[0]!.x.toFixed(1)} ${height} Z`
      : "";

  const level =
    value === null ? "" : value >= 90 ? " sys-meter--high" : value >= 75 ? " sys-meter--warn" : "";

  return (
    <div className={`sys-meter${level}`}>
      <div className="sys-meter__head">
        <span className="sys-meter__label">{label}</span>
        <span className="sys-meter__value">
          {value === null ? "—" : `${Math.round(value)}%`}
        </span>
      </div>
      <svg
        className="spark"
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        {area !== "" && <path className="spark__area" d={area} />}
        {line !== "" && <path className="spark__line" d={line} />}
      </svg>
      {detail !== undefined && <div className="sys-meter__detail">{detail}</div>}
    </div>
  );
}
