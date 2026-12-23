import type { Grid } from './grid.js';

const MIN_SEPARATION = 6;
const BLACK = 1;
const WEAK = 2;

function luminance(color: number) {
  return 299 * (color >> 16) + 587 * ((color >> 8) & 255) + 114 * (color & 255);
}

// Return values scaled by 1000 so even fractional pixel overlaps can be
// accumulated as integers. Most images exit this check after a few pixels.
export function filetTone(pixels: Buffer): (color: number) => number {
  let low = 255_000;
  let high = 0;
  const min = [255, 255, 255];
  const max = [0, 0, 0];
  for (let i = 0; i < pixels.length; i += 3) {
    const y = luminance(pixels.readUIntBE(i, 3));
    low = Math.min(low, y);
    high = Math.max(high, y);
    if (high - low >= MIN_SEPARATION * 1000) return luminance;
    for (let c = 0; c < 3; c++) {
      min[c] = Math.min(min[c], pixels[i + c]);
      max[c] = Math.max(max[c], pixels[i + c]);
    }
  }
  // Two different inks can have the same luminance. Use a channel only
  // when it carries a clear contrast that luminance would discard.
  const ranges = max.map((v, c) => v - min[c]);
  const strongest = Math.max(...ranges);
  if (strongest < 24) return luminance;
  const shift = (2 - ranges.indexOf(strongest)) * 8;
  return (color) => 1000 * ((color >> shift) & 255);
}

interface Bounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

// Padding and partially covered border cells must not determine the exposure.
function measure(tones: Float32Array, width: number, box: Bounds) {
  const histogram = new Uint32Array(256);
  let count = 0;
  let sum = 0;
  let rawSum = 0;
  for (let y = box.top; y < box.bottom; y++) {
    for (let x = box.left; x < box.right; x++) {
      const tone = tones[y * width + x];
      rawSum += tone;
      const value = Math.round(tone);
      histogram[value]++;
      sum += value;
      count++;
    }
  }

  // Otsu's split. Place the threshold between the two class means to avoid
  // bias towards the dark end of an empty interval between two solid tones.
  let darkCount = 0;
  let darkSum = 0;
  let best = 0;
  let threshold = 128;
  let separation = 0;
  for (let i = 0; i < histogram.length; i++) {
    if (!histogram[i]) continue;
    darkCount += histogram[i];
    darkSum += histogram[i] * i;
    if (darkCount === count) break;
    const dark = darkSum / darkCount;
    const light = (sum - darkSum) / (count - darkCount);
    const variance = darkCount * (count - darkCount) * (light - dark) ** 2;
    if (variance > best) {
      best = variance;
      threshold = (dark + light) / 2;
      separation = light - dark;
    }
  }
  return { threshold, separation, mean: count ? rawSum / count : 255 };
}

// Store the decisions separately from the luminances so the order in which
// cells are visited cannot affect edges, thin lines or neighbouring cells.
function classify(
  tones: Float32Array, width: number, box: Bounds, threshold: number, separation: number,
) {
  const { left, top, right, bottom } = box;
  const radius = Math.max(2, Math.min(24, Math.round(Math.min(right - left, bottom - top) / 12)));
  const sums = new Float64Array(width);
  const mask = new Uint8Array(tones.length);
  const noise = Math.max(1, separation * 0.04);
  const minContrast = Math.max(6, 0.115 * separation);
  // A sliding window uses one column sum per grid column, even at 2500×2500.
  const addRow = (y: number, sign: number) => {
    const start = y * width;
    for (let x = left; x < right; x++) sums[x] += sign * tones[start + x];
  };
  for (let y = top; y < Math.min(top + radius, bottom); y++) addRow(y, 1);
  for (let y = top; y < bottom; y++) {
    if (y + radius < bottom) addRow(y + radius, 1);
    if (y - radius > top) addRow(y - radius - 1, -1);
    const rows = Math.min(bottom, y + radius + 1) - Math.max(top, y - radius);
    let sum = 0;
    for (let x = left; x < Math.min(left + radius, right); x++) sum += sums[x];
    for (let x = left; x < right; x++) {
      if (x + radius < right) sum += sums[x + radius];
      if (x - radius > left) sum -= sums[x - radius - 1];
      const columns = Math.min(right, x + radius + 1) - Math.max(left, x - radius);
      const local = sum / (columns * rows);
      const i = y * width + x;
      const value = tones[i];
      const above = y > top ? i - width : i;
      const below = y + 1 < bottom ? i + width : i;
      const before = x > left ? 1 : 0;
      const after = x + 1 < right ? 1 : 0;
      const near = (tones[i - before] + tones[i + after] + tones[above] + tones[below]) / 4;
      const detail = near - value;
      const accent = Math.sign(detail) * Math.max(0, Math.abs(detail) - noise);
      // Keep a global bias on flat areas. Only sharpen changes above the noise floor.
      const cut = 0.18 * threshold + 0.82 * local;
      let score = cut - value + 0.7 * accent;
      // Recover a narrow ridge even when both the stroke and its background
      // are on the same side of the image-wide threshold.
      const west = tones[x - 2 >= left ? i - 2 : i - before];
      const east = tones[x + 2 < right ? i + 2 : i + after];
      const north = tones[y - 2 >= top ? i - 2 * width : above];
      const south = tones[y + 2 < bottom ? i + 2 * width : below];
      const valley = Math.max(Math.min(west, east), Math.min(north, south)) - value;
      const peak = value - Math.min(Math.max(west, east), Math.max(north, south));
      if (valley > minContrast && valley > peak) score = Math.max(score, valley - minContrast);
      if (peak > minContrast && peak > valley) score = Math.min(score, minContrast - peak);
      mask[i] = (score > 0 ? BLACK : 0) | (Math.abs(score) < separation * 0.15 ? WEAK : 0);
    }
  }
  return mask;
}

// A weak isolated speck can be suppressed. Two supporting neighbours are
// sufficient to keep a one-cell stroke, including a diagonal.
function connectedBlack(mask: Uint8Array, i: number, width: number) {
  const neighbours =
    (mask[i - width - 1] & BLACK) + (mask[i - width] & BLACK) + (mask[i - width + 1] & BLACK) +
    (mask[i - 1] & BLACK) + (mask[i + 1] & BLACK) +
    (mask[i + width - 1] & BLACK) + (mask[i + width] & BLACK) + (mask[i + width + 1] & BLACK);
  if (neighbours <= 1 || neighbours >= 7) return neighbours >= 7;
  return (mask[i] & BLACK) !== 0;
}

export function renderFilet(tones: Float32Array, grid: Grid, pixels: Buffer) {
  const { columns: width, rows: height } = grid;
  const bound = grid.hasInterior ? Math.ceil : Math.floor;
  const left = bound(grid.imageX / grid.xBounds[1]);
  const top = bound(grid.imageY / grid.yBounds[1]);
  const box = { left, top, right: width - left, bottom: height - top };
  const { threshold, separation, mean } = measure(tones, width, box);
  // Do not turn compression noise on a flat background into a pattern.
  const mask = separation >= MIN_SEPARATION ? classify(tones, width, box, threshold, separation) : null;
  let blackCount = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      let black = tones[i] < (mask ? threshold : 128);
      if (x >= left && x < box.right && y >= top && y < box.bottom) {
        black = mask ? (mask[i] & BLACK) !== 0 : mean < 128;
        if (mask && (mask[i] & WEAK) && x > left && x + 1 < box.right && y > top && y + 1 < box.bottom) {
          black = connectedBlack(mask, i, width);
        }
      }
      if (black) blackCount++;
      pixels[i * 3] = pixels[i * 3 + 1] = pixels[i * 3 + 2] = black ? 0 : 255;
    }
  }
  const colors = blackCount === 0 ? [0xffffff] : blackCount === tones.length ? [0] : [0, 0xffffff];
  return { pixels, colors };
}
