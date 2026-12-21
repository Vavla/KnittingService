// A practical yarn palette; 32 entries fit the existing raster legend even at 10px.
export const MAX_INTARSIA_COLORS = 32;
const BIN_COUNT = 32 ** 3;
const WHITE = 0xffffff;

export function colorDistance(a: number, b: number): number {
  const dr = (a >> 16) - (b >> 16);
  const dg = ((a >> 8) & 255) - ((b >> 8) & 255);
  const db = (a & 255) - (b & 255);
  return 2 * dr * dr + 4 * dg * dg + 3 * db * db;
}

function binIndex(color: number): number {
  return ((color >> 19) << 10) | (((color >> 11) & 31) << 5) | ((color >> 3) & 31);
}

function readColor(pixels: Buffer, i: number): number {
  return (pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2];
}

export function hasLargePalette(pixels: Buffer): boolean {
  const colors = new Set<number>();
  for (let i = 0; i < pixels.length; i += 3) {
    colors.add(readColor(pixels, i));
    if (colors.size > MAX_INTARSIA_COLORS) return true;
  }
  return false;
}

interface Bin {
  id: number;
  count: number;
  sums: number[];
  mean: number[];
  representative: number;
  distance: number;
}

interface Cluster {
  bins: Bin[];
  axis: number;
  score: number;
  mean: number[];
  count: number;
}

function cluster(bins: Bin[]): Cluster {
  let count = 0;
  const sums = [0, 0, 0];
  const squares = [0, 0, 0];
  for (const bin of bins) {
    count += bin.count;
    for (let axis = 0; axis < 3; axis++) {
      sums[axis] += bin.sums[axis];
      squares[axis] += bin.count * bin.mean[axis] ** 2;
    }
  }
  const mean = sums.map((sum) => sum / count);
  const weights = [2, 4, 3];
  const variances = squares.map((square, axis) =>
    weights[axis] * Math.max(0, square - count * mean[axis] ** 2),
  );
  let axis = 0;
  for (let i = 1; i < 3; i++) if (variances[i] > variances[axis]) axis = i;
  return { bins, axis, score: bins.length > 1 ? variances[axis] : -1, mean, count };
}

function packed(mean: number[]): number {
  return (Math.round(mean[0]) << 16) | (Math.round(mean[1]) << 8) | Math.round(mean[2]);
}

// Use an actual color nearest the weighted centroid. Never introduce a
// synthetic shade, even when two clusters have very similar averages.
function representative(bins: Bin[]): number {
  const { mean } = cluster(bins);
  let chosen = bins[0].representative;
  let best = Infinity;
  for (const bin of bins) {
    const candidate = bin.representative;
    const dr = (candidate >> 16) - mean[0];
    const dg = ((candidate >> 8) & 255) - mean[1];
    const db = (candidate & 255) - mean[2];
    const distance = 2 * dr * dr + 4 * dg * dg + 3 * db * db;
    if (distance < best || (distance === best && candidate < chosen)) {
      chosen = candidate;
      best = distance;
    }
  }
  return chosen;
}

function nearestIndex(color: number, palette: number[]): number {
  let index = 0;
  let best = Infinity;
  for (let i = 0; i < palette.length; i++) {
    const distance = colorDistance(color, palette[i]);
    if (distance < best) {
      index = i;
      best = distance;
      if (distance === 0) break;
    }
  }
  return index;
}

/**
 * Weighted median-cut over a bounded RGB histogram. Cluster averages guide
 * selection but never enter the palette: each entry is a real cell/source color.
 * Black and white are retained when present (including the white letterbox).
 * Returns only colors actually present in the resulting raster.
 */
export function reducePalette(pixels: Buffer): { pixels: Buffer; colors: number[] } {
  const original = new Set<number>();
  for (let i = 0; i < pixels.length; i += 3) {
    original.add(readColor(pixels, i));
    if (original.size > MAX_INTARSIA_COLORS) break;
  }
  if (original.size <= MAX_INTARSIA_COLORS) {
    return { pixels, colors: [...original].sort((a, b) => a - b) };
  }

  const bins: (Bin | undefined)[] = new Array(BIN_COUNT);
  const reserved = new Set<number>();
  for (let i = 0; i < pixels.length; i += 3) {
    const color = readColor(pixels, i);
    if (color === WHITE || color === 0) {
      reserved.add(color);
      continue;
    }
    const id = binIndex(color);
    const bin = bins[id] ??= {
      id, count: 0, sums: [0, 0, 0], mean: [0, 0, 0],
      representative: color, distance: Infinity,
    };
    bin.count++;
    bin.sums[0] += pixels[i];
    bin.sums[1] += pixels[i + 1];
    bin.sums[2] += pixels[i + 2];
  }
  const populated = bins.filter((bin): bin is Bin => bin !== undefined);
  const centers = new Int32Array(BIN_COUNT);
  for (const bin of populated) {
    bin.mean = bin.sums.map((sum) => sum / bin.count);
    centers[bin.id] = packed(bin.mean);
  }
  // Find the actual raster color nearest each histogram bin's average.
  for (let i = 0; i < pixels.length; i += 3) {
    const color = readColor(pixels, i);
    if (reserved.has(color)) continue;
    const id = binIndex(color);
    const bin = bins[id]!;
    const distance = colorDistance(color, centers[id]);
    if (distance < bin.distance || (distance === bin.distance && color < bin.representative)) {
      bin.representative = color;
      bin.distance = distance;
    }
  }

  const clusters = [cluster(populated)];
  while (clusters.length < MAX_INTARSIA_COLORS - reserved.size) {
    let best = -1;
    for (let i = 0; i < clusters.length; i++) {
      if (clusters[i].score >= 0 && (best < 0 || clusters[i].score > clusters[best].score)) best = i;
    }
    if (best < 0) break;
    const current = clusters[best];
    current.bins.sort((a, b) => a.mean[current.axis] - b.mean[current.axis] || a.id - b.id);
    let cumulative = 0;
    let split = 1;
    let balance = Infinity;
    for (let i = 1; i < current.bins.length; i++) {
      cumulative += current.bins[i - 1].count;
      const difference = Math.abs(current.count - 2 * cumulative);
      if (difference < balance) {
        balance = difference;
        split = i;
      }
    }
    clusters.splice(best, 1, cluster(current.bins.slice(0, split)), cluster(current.bins.slice(split)));
  }

  // Median splits are only a starting point. Reassign bins three times so
  // nearby shades across a split can share the same representative. The
  // number of bins and refinement steps is bounded even on large photos.
  let palette = [...reserved, ...clusters.map((group) => representative(group.bins))];
  for (let pass = 0; pass < 3; pass++) {
    palette.sort((a, b) => a - b);
    const groups = palette.map((): Bin[] => []);
    for (const bin of populated) {
      groups[nearestIndex(centers[bin.id], palette)].push(bin);
    }
    const updated = palette.map((color, index) =>
      reserved.has(color) || groups[index].length === 0 ? color : representative(groups[index]),
    );
    if (updated.every((color, i) => color === palette[i])) break;
    palette = updated;
  }
  palette.sort((a, b) => a - b);

  // The histogram is for palette construction only. Map the exact RGB of
  // each cell, caching only exact matches so adjacent shades do not get
  // merged simply because they happen to share the same 5-bit bin.
  const cachedRgb = new Int32Array(BIN_COUNT).fill(-1);
  const mappedRgb = new Int32Array(BIN_COUNT);
  const used = new Set<number>();
  for (let i = 0; i < pixels.length; i += 3) {
    const originalColor = readColor(pixels, i);
    const bin = binIndex(originalColor);
    if (cachedRgb[bin] !== originalColor) {
      cachedRgb[bin] = originalColor;
      mappedRgb[bin] = palette[nearestIndex(originalColor, palette)];
    }
    const color = mappedRgb[bin];
    pixels[i] = color >> 16;
    pixels[i + 1] = (color >> 8) & 255;
    pixels[i + 2] = color & 255;
    used.add(color);
  }
  return { pixels, colors: [...used].sort((a, b) => a - b) };
}
