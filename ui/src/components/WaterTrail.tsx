import { useEffect, useRef } from "react";

import {
  MAX_RIPPLES_PER_PANEL,
  RIPPLE_LIFE_MS,
  RIPPLE_SPAWN_DISTANCE,
  rippleRings,
  trailColor,
  type Ripple,
  type TrailPoint,
} from "../glass/waterTrail";

/** Panels that read as water; each gets its own ripple layer under its text. */
const WATER_PANELS = ".toolbar, .sidebar, .preview, .preview-drop";

interface PanelRipples {
  el: HTMLElement;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  ripples: Ripple[];
  frame: number;
  lastSpawn: TrailPoint | null;
  width: number;
  height: number;
  observer: ResizeObserver | null;
}

interface WaterTrailProps {
  /** Hex colour of the ripples (personalization). */
  color: string;
  /** Only the glass-clear theme has water panels. */
  enabled: boolean;
}

/**
 * Water-surface ripples from the cursor: moving over a water panel drops a
 * small disturbance on that panel's own canvas (a layer inside the panel,
 * under its text and clipped to its rounded shape). Rings spread from where
 * the cursor passed and fade on their own.
 */
export function WaterTrail({ color, enabled }: WaterTrailProps) {
  const colorRef = useRef(color);
  colorRef.current = color;

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const panels = new Map<HTMLElement, PanelRipples>();
    let lastPanel: PanelRipples | null = null;

    const resize = (panel: PanelRipples): void => {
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

    const draw = (panel: PanelRipples, now: number): void => {
      const { ctx, width, height } = panel;
      ctx.clearRect(0, 0, width, height);
      const hex = colorRef.current;
      for (const ripple of panel.ripples) {
        for (const ring of rippleRings(ripple, now)) {
          if (ring.alpha <= 0.004) {
            continue;
          }
          // Soft halo under the crisp crest line.
          ctx.strokeStyle = trailColor(hex, ring.alpha * 0.28);
          ctx.lineWidth = ring.width * 3.2;
          ctx.beginPath();
          ctx.arc(ring.x, ring.y, ring.radius, 0, Math.PI * 2);
          ctx.stroke();
          ctx.strokeStyle = trailColor(hex, ring.alpha);
          ctx.lineWidth = ring.width;
          ctx.beginPath();
          ctx.arc(ring.x, ring.y, ring.radius, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    };

    const tick = (panel: PanelRipples): void => {
      panel.frame = 0;
      const now = performance.now();
      panel.ripples = panel.ripples.filter((ripple) => now - ripple.born < RIPPLE_LIFE_MS);
      draw(panel, now);
      if (panel.ripples.length > 0) {
        panel.frame = requestAnimationFrame(() => tick(panel));
      }
    };

    const schedule = (panel: PanelRipples): void => {
      if (panel.frame === 0) {
        panel.frame = requestAnimationFrame(() => tick(panel));
      }
    };

    const ensurePanel = (el: HTMLElement): PanelRipples | null => {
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
      const panel: PanelRipples = {
        el,
        canvas,
        ctx,
        ripples: [],
        frame: 0,
        lastSpawn: null,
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

    const spawn = (
      panel: PanelRipples,
      clientX: number,
      clientY: number,
      force: boolean,
    ): void => {
      const rect = panel.el.getBoundingClientRect();
      const point = { x: clientX - rect.left, y: clientY - rect.top };
      const last = panel.lastSpawn;
      if (
        !force &&
        last !== null &&
        Math.hypot(point.x - last.x, point.y - last.y) < RIPPLE_SPAWN_DISTANCE
      ) {
        return;
      }
      panel.lastSpawn = point;
      panel.ripples.push({ x: point.x, y: point.y, born: performance.now() });
      if (panel.ripples.length > MAX_RIPPLES_PER_PANEL) {
        panel.ripples.splice(0, panel.ripples.length - MAX_RIPPLES_PER_PANEL);
      }
      schedule(panel);
    };

    const panelAt = (target: EventTarget | null): PanelRipples | null => {
      const el = target instanceof Element ? target : null;
      const zone = el?.closest<HTMLElement>(WATER_PANELS) ?? null;
      if (zone === null) {
        if (lastPanel !== null) {
          lastPanel.lastSpawn = null;
        }
        lastPanel = null;
        return null;
      }
      const panel = ensurePanel(zone);
      if (panel !== null && lastPanel !== null && lastPanel !== panel) {
        lastPanel.lastSpawn = null;
      }
      lastPanel = panel;
      return panel;
    };

    const onPointerMove = (event: PointerEvent): void => {
      const panel = panelAt(event.target);
      if (panel !== null) {
        spawn(panel, event.clientX, event.clientY, false);
      }
    };

    const onPointerDown = (event: PointerEvent): void => {
      const panel = panelAt(event.target);
      if (panel !== null) {
        spawn(panel, event.clientX, event.clientY, true);
      }
    };

    const onResize = (): void => {
      for (const panel of panels.values()) {
        resize(panel);
        schedule(panel);
      }
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerdown", onPointerDown, { passive: true });
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerdown", onPointerDown);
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
