import { useEffect, useState } from "react";

import { fileIcons, sysMetrics, type Drive, type SysMetrics } from "../fs/api";
import { formatSize } from "../format";
import { splitPath } from "../path/breadcrumbs";
import { smoothPath } from "../sparkline/smoothPath";

interface HomeViewProps {
  drives: Drive[];
  homePath: string | null;
  bookmarks: string[];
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

function percentOf(used: number, total: number | null): number {
  if (total === null || total <= 0) {
    return 0;
  }
  return Math.min(100, Math.max(0, (used / total) * 100));
}

function pushSample(list: (number | null)[], value: number | null): (number | null)[] {
  const next = [...list, value];
  return next.length > HISTORY_LEN ? next.slice(next.length - HISTORY_LEN) : next;
}

/**
 * Home dashboard: drive cards with fill bars and icons first, quick links
 * next, and the CPU/RAM/GPU load demoted to a quiet sparkline strip at the
 * bottom. Shown when the active pane has the empty home path.
 */
export function HomeView({ drives, homePath, bookmarks, onOpen }: HomeViewProps) {
  const [metrics, setMetrics] = useState<SysMetrics | null>(null);
  const [history, setHistory] = useState<History>(EMPTY_HISTORY);
  const [diskIcons, setDiskIcons] = useState<Record<string, string | null>>({});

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
    <div className="home">
      <div className="home__inner">
        <section className="home__section">
          <h2 className="home__heading">Диски</h2>
          {drives.length === 0 ? (
            <div className="home__empty">Диски не найдены</div>
          ) : (
            <div className="disk-grid">
              {drives.map((drive) => {
                const ready =
                  drive.freeBytes !== null && drive.totalBytes !== null;
                const usedBytes = ready
                  ? drive.totalBytes! - drive.freeBytes!
                  : 0;
                const used = percentOf(usedBytes, drive.totalBytes);
                const icon = diskIcons[drive.path];
                return (
                  <button
                    key={drive.path}
                    type="button"
                    className="disk"
                    data-tip={`Открыть ${drive.path}`}
                    onClick={() => onOpen(drive.path)}
                  >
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
                          {ready ? `${Math.round(used)}%` : "—"}
                        </span>
                      </span>
                      <span className="disk__bar" aria-hidden="true">
                        <span
                          className={
                            used >= 90 ? "disk__fill disk__fill--full" : "disk__fill"
                          }
                          style={{ width: `${used}%` }}
                        />
                      </span>
                      <span className="disk__info">
                        {ready
                          ? `Свободно ${formatSize(drive.freeBytes!, "file")} из ${formatSize(drive.totalBytes!, "file")}`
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
  );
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
