// Tileable caustic-light texture for the water panels.
//
// A small procedural tile (seamless because every harmonic is an integer
// multiple of the period) is generated once and exposed as a CSS custom
// property; the stylesheet repeats it as a slowly drifting ::before layer
// inside the glass panels.

const TAU = Math.PI * 2;

/** Brightness 0..1 of the caustic network at periodic coords (u, v in 0..1). */
export function causticValue(u: number, v: number): number {
  const x = u * TAU;
  const y = v * TAU;
  const a = Math.sin(2 * x + 1.3 * Math.sin(2 * y + 0.6));
  const b = Math.sin(2 * y + 1.1 * Math.sin(3 * x + 1.7));
  const c = Math.sin(3 * x - 2 * y + 0.9 * Math.sin(4 * x + 2 * y));
  const ridgeA = Math.pow(1 - Math.abs(a * 0.6 + b * 0.4), 2.6);
  const ridgeB = Math.pow(1 - Math.abs(c), 3.6);
  return Math.min(1, ridgeA * 0.7 + ridgeB * 0.5);
}

/** Wraps a 3×3 box blur around the tile edges so the repeat stays seamless. */
function soften(values: Float32Array, size: number): Float32Array {
  const out = new Float32Array(values.length);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let sum = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        const yy = (y + dy + size) % size;
        for (let dx = -1; dx <= 1; dx += 1) {
          const xx = (x + dx + size) % size;
          sum += values[yy * size + xx] ?? 0;
        }
      }
      out[y * size + x] = sum / 9;
    }
  }
  return out;
}

/** PNG data URL of the tileable caustic texture (white light, alpha = ridge). */
export function buildWaterTexture(size = 256): string {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx === null) {
    return "";
  }
  let values: Float32Array = new Float32Array(size * size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      values[y * size + x] = causticValue(x / size, y / size);
    }
  }
  // Three softening passes turn thin ridges into gentle light patches.
  values = soften(soften(soften(values, size), size), size);
  const image = ctx.createImageData(size, size);
  for (let i = 0; i < values.length; i += 1) {
    const at = i * 4;
    image.data[at] = 255;
    image.data[at + 1] = 255;
    image.data[at + 2] = 255;
    image.data[at + 3] = Math.round(255 * (values[i] ?? 0));
  }
  ctx.putImageData(image, 0, 0);
  return canvas.toDataURL("image/png");
}

/** Writes the generated texture onto <html> as `--fx-water-texture`. */
export function installWaterTexture(): void {
  const url = buildWaterTexture();
  if (url !== "") {
    document.documentElement.style.setProperty("--fx-water-texture", `url(${url})`);
  }
}
