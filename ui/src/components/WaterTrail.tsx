import { useEffect, useRef } from "react";

import {
  WAKE_LIFE_MS,
  WAKE_MAX_LENGTH,
  trailColor,
  wakeStrokes,
  type WakePoint,
  type WakeSample,
  type WakeStroke,
} from "../glass/waterTrail";

/** Panels that read as water; each gets its own wake layer under its text. */
const WATER_PANELS = ".toolbar, .sidebar, .preview, .preview-drop";

interface PanelWake {
  el: HTMLElement;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  points: WakePoint[];
  frame: number;
  width: number;
  height: number;
  observer: ResizeObserver | null;
}

interface WaterTrailProps {
  /** Hex colour of the wake (personalization). */
  color: string;
  /** Only the glass-clear theme has water panels. */
  enabled: boolean;
}

/**
 * Wake of the cursor "swimming" across a water panel: the recent path is
 * drawn on the panel's own canvas (a layer inside the panel, under its text
 * and clipped to its rounded shape) as two diverging wave arms with crossing
 * ripple crests, fading out after the cursor passes.
 */
export function WaterTrail({ color, enabled }: WaterTrailProps) {
  const colorRef = useRef(color);
  colorRef.current = color;

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const panels = new Map<HTMLElement, PanelWake>();

    const resize = (panel: PanelWake): void => {
      const width = panel.el.clientWidth;
      const height = panel.el.clientHeight;
      if (width === 0 || height === 0) {
        return;
      }
      const dpr = window.devicePixelRatio || 1;
      panel.width = width;
      panel.height = height;
      panel.canvas.width = Math.round(width * dpr);
      panel.canvas.height = Math.round(height * dpr);
      panel.canvas.style.width = `${width}px`;
      panel.canvas.style.height = `${height}px`;
      panel.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const strokePolyline = (
      ctx: CanvasRenderingContext2D,
      hex: string,
      points: WakeSample[],
      width: number,
      halo: boolean,
    ): void => {
      ctx.lineWidth = halo ? width * 2.8 : width;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      for (let i = 1; i < points.length; i += 1) {
        const a = points[i - 1];
        const b = points[i];
        if (a === undefined || b === undefined) {
          continue;
        }
        const alpha = ((a.alpha + b.alpha) / 2) * (halo ? 0.22 : 1);
        if (alpha <= 0.004) {
          continue;
        }
        ctx.strokeStyle = trailColor(hex, alpha);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    };

    const draw = (panel: PanelWake, now: number): void => {
      const { ctx, width, height } = panel;
      ctx.clearRect(0, 0, width, height);
      const hex = colorRef.current;
      const strokes: WakeStroke[] = wakeStrokes(panel.points, now);
      for (const stroke of strokes) {
        strokePolyline(ctx, hex, stroke.points, stroke.width, true);
        strokePolyline(ctx, hex, stroke.points, stroke.width, false);
      }
    };

    const tick = (panel: PanelWake): void => {
      panel.frame = 0;
      const now = performance.now();
      panel.points = panel.points.filter((point) => now - point.t < WAKE_LIFE_MS);
      if (panel.points.length === 0) {
        panel.ctx.clearRect(0, 0, panel.width, panel.height);
        return;
      }
      // A single fresh point is kept until the next sample arrives: clearing
      // it here would drop the start of the path between two frames.
      if (panel.points.length >= 2) {
        draw(panel, now);
      } else {
        panel.ctx.clearRect(0, 0, panel.width, panel.height);
      }
      panel.frame = requestAnimationFrame(() => tick(panel));
    };

    const schedule = (panel: PanelWake): void => {
      if (panel.frame === 0) {
        panel.frame = requestAnimationFrame(() => tick(panel));
      }
    };

    const ensurePanel = (el: HTMLElement): PanelWake | null => {
      const existing = panels.get(el);
      if (existing !== undefined) {
        return existing;
      }
      const canvas = document.createElement("canvas");
      canvas.className = "water-ink";
      canvas.setAttribute("aria-hidden", "true");
      const ctx = canvas.getContext("2d");
      if (ctx === null) {
        return null;
      }
      el.prepend(canvas);
      const panel: PanelWake = {
        el,
        canvas,
        ctx,
        points: [],
        frame: 0,
        width: 0,
        height: 0,
        observer: null,
      };
      resize(panel);
      if (typeof ResizeObserver !== "undefined") {
        const observer = new ResizeObserver(() => {
          resize(panel);
          schedule(panel);
        });
        observer.observe(el);
        panel.observer = observer;
      }
      panels.set(el, panel);
      return panel;
    };

    const trim = (points: WakePoint[], now: number): WakePoint[] => {
      const fresh = points.filter((point) => now - point.t < WAKE_LIFE_MS);
      if (fresh.length < 2) {
        return fresh;
      }
      const limit = WAKE_MAX_LENGTH + 40;
      let total = 0;
      let cut = fresh.length;
      for (let i = fresh.length - 1; i > 0; i -= 1) {
        const a = fresh[i - 1];
        const b = fresh[i];
        if (a === undefined || b === undefined) {
          continue;
        }
        total += Math.hypot(b.x - a.x, b.y - a.y);
        if (total > limit) {
          cut = i;
          break;
        }
      }
      return fresh.slice(Math.max(0, cut - 1));
    };

    const record = (panel: PanelWake, clientX: number, clientY: number): void => {
      const rect = panel.el.getBoundingClientRect();
      const point = { x: clientX - rect.left, y: clientY - rect.top, t: performance.now() };
      const last = panel.points[panel.points.length - 1];
      if (last !== undefined && Math.hypot(point.x - last.x, point.y - last.y) < 2) {
        return;
      }
      panel.points = trim([...panel.points, point], point.t);
      schedule(panel);
    };

    const onPointerMove = (event: PointerEvent): void => {
      const el = event.target instanceof Element ? event.target : null;
      const zone = el?.closest<HTMLElement>(WATER_PANELS) ?? null;
      if (zone === null) {
        return;
      }
      const panel = ensurePanel(zone);
      if (panel !== null) {
        record(panel, event.clientX, event.clientY);
      }
    };

    const onResize = (): void => {
      for (const panel of panels.values()) {
        resize(panel);
        schedule(panel);
      }
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("resize", onResize);
      for (const panel of panels.values()) {
        if (panel.frame !== 0) {
          cancelAnimationFrame(panel.frame);
        }
        panel.observer?.disconnect();
        panel.canvas.remove();
      }
      panels.clear();
    };
  }, [enabled]);

  return null;
}
