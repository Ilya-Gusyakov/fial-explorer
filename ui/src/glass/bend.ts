// DOM glue for the Snell refraction: per-element SVG filter (blur + bend +
// chromatic fringe), displacement maps drawn on a canvas and cached per size,
// and `backdrop-filter: url(#id)` applied to the element.

import { displacementPixels, maxBend, turnPixels, type BendOptions } from "./refraction";

const SVG_NS = "http://www.w3.org/2000/svg";
let nextFilterId = 0;

export interface GlassBendOptions {
  /** Corner radius used for the map; defaults to the element's border-radius. */
  radius?: number;
  /** Width of the sloping bezel, px. */
  bezel?: number;
  /** Glass thickness, px. */
  depth?: number;
  /** Height above the page, px. */
  gap?: number;
  /** Refractive index (1.333 = water). */
  ior?: number;
  /** Capillary ripple strength along the meniscus (0 = still water). */
  ripple?: number;
  /** Chromatic fringe scale, px (0 disables the rainbow). */
  rainbow?: number;
  /** Blur inside the filter, px. */
  blur?: number;
  /** Colour saturation multiplier applied before the bend (1 = unchanged). */
  saturate?: number;
  /**
   * What the filter bends: `backdrop` (default) sets `backdrop-filter` on the
   * element so it refracts what lies behind it; `self` sets `filter` so the
   * element refracts its own pixels (used for the dedicated backdrop layer,
   * where an opaque source keeps the colour channels clean and CSS opacity
   * handles the translucency).
   */
  target?: "backdrop" | "self";
}

function fe(name: string, attrs: Record<string, string>): SVGElement {
  const node = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attrs)) {
    node.setAttribute(key, value);
  }
  return node;
}

function pixelsToDataUrl(pixels: Uint8ClampedArray, width: number, height: number): string {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (ctx === null) {
    return "";
  }
  const image = ctx.createImageData(width, height);
  image.data.set(pixels);
  ctx.putImageData(image, 0, 0);
  return canvas.toDataURL();
}

/**
 * Attaches refraction to `el` and returns a disposer that removes the filter
 * and restores the element's styles. The displacement maps are rebuilt when
 * the element is resized (ResizeObserver).
 */
export function attachGlassBend(el: HTMLElement, options: GlassBendOptions = {}): () => void {
  const id = `fx-bend-${++nextFilterId}`;
  const rainbow = options.rainbow ?? 0.8;
  const blur = options.blur ?? 2;
  const saturate = options.saturate ?? 1;
  const target = options.target ?? "backdrop";
  const filterProp = target === "self" ? "filter" : "backdrop-filter";

  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("width", "0");
  svg.setAttribute("height", "0");
  svg.setAttribute("aria-hidden", "true");
  svg.style.position = "absolute";
  svg.style.left = "0";
  svg.style.top = "0";
  svg.style.pointerEvents = "none";

  const filter = fe("filter", {
    id,
    x: "0",
    y: "0",
    width: "0",
    height: "0",
    filterUnits: "userSpaceOnUse",
    "color-interpolation-filters": "sRGB",
  });
  const mapNode = fe("feImage", {
    x: "0",
    y: "0",
    width: "0",
    height: "0",
    preserveAspectRatio: "none",
    result: "map",
  });
  const turnNode = fe("feImage", {
    x: "0",
    y: "0",
    width: "0",
    height: "0",
    preserveAspectRatio: "none",
    result: "turn",
  });
  const blurNode = fe("feGaussianBlur", {
    in: "SourceGraphic",
    stdDeviation: String(blur),
    result: "page",
  });
  const saturateNode = fe("feColorMatrix", {
    in: "page",
    type: "saturate",
    values: String(saturate),
    result: "tinted",
  });
  const moveNode = fe("feDisplacementMap", {
    in: "tinted",
    in2: "map",
    xChannelSelector: "R",
    yChannelSelector: "G",
    result: "bent",
    scale: "0",
  });
  // Rainbow: red is read a little one way along the rim, blue a little the
  // other way; the untouched `bent` supplies green.
  const redShift = fe("feDisplacementMap", {
    in: "bent",
    in2: "turn",
    xChannelSelector: "R",
    yChannelSelector: "G",
    scale: String(-rainbow),
  });
  const red = fe("feColorMatrix", {
    values: "1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0",
    result: "red",
  });
  const green = fe("feColorMatrix", {
    in: "bent",
    values: "0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0",
    result: "green",
  });
  const blueShift = fe("feDisplacementMap", {
    in: "bent",
    in2: "turn",
    xChannelSelector: "R",
    yChannelSelector: "G",
    scale: String(rainbow),
  });
  const blue = fe("feColorMatrix", {
    values: "0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0",
    result: "blue",
  });
  const mixRedGreen = fe("feComposite", {
    in: "red",
    in2: "green",
    operator: "arithmetic",
    k2: "1",
    k3: "1",
  });
  const mixAll = fe("feComposite", {
    in2: "blue",
    operator: "arithmetic",
    k2: "1",
    k3: "1",
  });

  for (const node of [
    blurNode,
    saturateNode,
    mapNode,
    turnNode,
    moveNode,
    redShift,
    red,
    green,
    blueShift,
    blue,
    mixRedGreen,
    mixAll,
  ]) {
    filter.appendChild(node);
  }
  svg.appendChild(filter);
  document.body.appendChild(svg);

  let lastWidth = 0;
  let lastHeight = 0;
  let timer: number | null = null;

  const update = (): void => {
    // Layout size, not getBoundingClientRect: the element may sit inside an
    // animated transform (the preview dock slides/scales in), and the map must
    // match the element's own coordinate space, not its transformed box.
    const width = el.clientWidth;
    const height = el.clientHeight;
    if (width < 6 || height < 6 || (width === lastWidth && height === lastHeight)) {
      return;
    }
    lastWidth = width;
    lastHeight = height;

    const cssRadius = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 8;
    const maxRadius = Math.floor(Math.min(width, height) / 2);
    const radius = Math.max(1, Math.min(options.radius ?? cssRadius, maxRadius));
    const opts: BendOptions = {
      width,
      height,
      radius,
      // The meniscus lives inside the corner radius: past `radius` the map
      // treats the surface as flat, so a wider bezel would distort the
      // middle of the panel instead of its rim.
      bezel: Math.max(1, Math.min(options.bezel ?? 8, radius)),
      depth: options.depth ?? 14,
      gap: options.gap ?? 4,
      ior: options.ior ?? 1.333,
      ripple: options.ripple ?? 0,
    };
    const most = maxBend(opts);

    filter.setAttribute("width", String(width));
    filter.setAttribute("height", String(height));
    mapNode.setAttribute("width", String(width));
    mapNode.setAttribute("height", String(height));
    mapNode.setAttribute("href", pixelsToDataUrl(displacementPixels(opts), width, height));
    turnNode.setAttribute("width", String(width));
    turnNode.setAttribute("height", String(height));
    turnNode.setAttribute("href", pixelsToDataUrl(turnPixels(opts), width, height));
    moveNode.setAttribute("scale", String(2 * most));

    el.style.setProperty(filterProp, `url(#${id})`);
    el.style.setProperty(`-webkit-${filterProp}`, `url(#${id})`);
  };

  // Resize drags fire many frames in a row; rebuilding big maps is expensive,
  // so coalesce them into one rebuild.
  const schedule = (): void => {
    if (timer !== null) {
      return;
    }
    timer = window.setTimeout(() => {
      timer = null;
      update();
    }, 80);
  };

  const observer = new ResizeObserver(schedule);
  observer.observe(el);
  update();

  return () => {
    if (timer !== null) {
      window.clearTimeout(timer);
    }
    observer.disconnect();
    svg.remove();
    el.style.removeProperty(filterProp);
    el.style.removeProperty(`-webkit-${filterProp}`);
  };
}
