import type { DecodedImage, Parameters } from '../images/validation.js';
import { filetTone, renderFilet } from './filet.js';
import { colorDistance, hasLargePalette, reducePalette } from './palette.js';

export const WHITE = 0xffffff;

export interface Grid {
  columns: number;
  rows: number;
  preparedWidth: number;
  preparedHeight: number;
  xBounds: Float64Array;
  yBounds: Float64Array;
  imageX: number;
  imageY: number;
  sourcePixelSize: number;
  hasInterior: boolean;
}

function gcd(a: number, b: number): number {
  while (b !== 0) [a, b] = [b, a % b];
  return a;
}

// Virtual integer raster: each source pixel occupies a square of identical size.
// The bounding rectangle is fitted exactly, with integral, symmetric white margins.
// This avoids allocating a potentially enormous raster when aspect ratios differ.
export function buildGrid(source: DecodedImage, params: Parameters): Grid {
  const columns = params.res_width;
  const rows = params.res_height;
  const widthLimited = columns * source.height <= rows * source.width;
  const sourceSide = widthLimited ? source.width : source.height;
  const targetSide = widthLimited ? columns : rows;
  const divisor = gcd(sourceSide, targetSide);
  const cellSize = (2 * sourceSide) / divisor;
  const sourcePixelSize = (2 * targetSide) / divisor;
  const preparedWidth = columns * cellSize;
  const preparedHeight = rows * cellSize;
  const imageX = (preparedWidth - source.width * sourcePixelSize) / 2;
  const imageY = (preparedHeight - source.height * sourcePixelSize) / 2;
  return {
    columns,
    rows,
    preparedWidth,
    preparedHeight,
    sourcePixelSize,
    imageX,
    imageY,
    hasInterior: 2 * Math.ceil(imageX / cellSize) < columns && 2 * Math.ceil(imageY / cellSize) < rows,
    xBounds: Float64Array.from({ length: columns + 1 }, (_, c) =>
      Math.floor((c * preparedWidth) / columns),
    ),
    yBounds: Float64Array.from({ length: rows + 1 }, (_, r) =>
      Math.floor((r * preparedHeight) / rows),
    ),
  };
}

function rgb(pixels: Buffer, offset: number): number {
  return (pixels[offset] << 16) | (pixels[offset + 1] << 8) | pixels[offset + 2];
}
export function hex(color: number): string {
  return `#${color.toString(16).toUpperCase().padStart(6, '0')}`;
}
function setPixel(buffer: Buffer, offset: number, color: number): void {
  buffer[offset] = color >> 16;
  buffer[offset + 1] = (color >> 8) & 255;
  buffer[offset + 2] = color & 255;
}

/** P10: choose the palette strategy using the oriented, opaque source raster. */
export function analyzeSource(source: DecodedImage, method: Parameters['method_knitting']) {
  return method === 'filet'
    ? { brightnessOf: filetTone(source.pixels), continuousTones: false }
    : { brightnessOf: null, continuousTones: hasLargePalette(source.pixels) };
}

/** P12: partition every cell into exact source-pixel overlaps and white margins. */
export function colorGrid(
  source: DecodedImage,
  grid: Grid,
  method: Parameters['method_knitting'],
  analysis = analyzeSource(source, method),
): { pixels: Buffer; colors: number[] } {
  const output = Buffer.allocUnsafe(grid.columns * grid.rows * 3);
  const tones = method === 'filet' ? new Float32Array(grid.columns * grid.rows) : null;
  const { brightnessOf, continuousTones } = analysis;
  const step = grid.sourcePixelSize;
  const imageRight = grid.imageX + source.width * step;
  const imageBottom = grid.imageY + source.height * step;
  for (let row = 0; row < grid.rows; row++) {
    const top = grid.yBounds[row];
    const bottom = grid.yBounds[row + 1];
    const y0 = Math.max(top, grid.imageY);
    const y1 = Math.min(bottom, imageBottom);
    for (let column = 0; column < grid.columns; column++) {
      const left = grid.xBounds[column];
      const right = grid.xBounds[column + 1];
      const x0 = Math.max(left, grid.imageX);
      const x1 = Math.min(right, imageRight);
      let color = WHITE;
      let tone = 255;
      if (x0 < x1 && y0 < y1) {
        const firstX = Math.floor((x0 - grid.imageX) / step);
        const lastX = Math.ceil((x1 - grid.imageX) / step);
        const firstY = Math.floor((y0 - grid.imageY) / step);
        const lastY = Math.ceil((y1 - grid.imageY) / step);
        // When no cell lies wholly inside a thin image, averaging it with
        // the margins can erase the entire motif. Sample the covered part
        // of each intersected cell. Entirely empty cells are always white.
        const covered = (x1 - x0) * (y1 - y0);
        const totalArea = grid.hasInterior ? (right - left) * (bottom - top) : covered;
        const whiteArea = totalArea - covered;
        if (whiteArea === 0 && lastX - firstX === 1 && lastY - firstY === 1) {
          const original = rgb(source.pixels, (firstY * source.width + firstX) * 3);
          if (brightnessOf) tone = brightnessOf(original) / 1000;
          else color = original;
        } else {
          const areas = tones ? undefined : new Map<number, number>();
          if (whiteArea > 0) areas?.set(WHITE, whiteArea);
          let brightness = whiteArea * 255_000;
          for (let y = firstY; y < lastY; y++) {
            const overlapY =
              Math.min(y1, grid.imageY + (y + 1) * step) - Math.max(y0, grid.imageY + y * step);
            for (let x = firstX; x < lastX; x++) {
              const overlapX =
                Math.min(x1, grid.imageX + (x + 1) * step) - Math.max(x0, grid.imageX + x * step);
              const area = overlapX * overlapY;
              const original = rgb(source.pixels, (y * source.width + x) * 3);
              if (areas) areas.set(original, (areas.get(original) ?? 0) + area);
              else if (brightnessOf) brightness += area * brightnessOf(original);
            }
          }
          if (areas) {
            let bestArea = -1;
            let red = 0;
            let green = 0;
            let blue = 0;
            for (const [candidate, area] of areas) {
              if (continuousTones) {
                red += (candidate >> 16) * area;
                green += ((candidate >> 8) & 255) * area;
                blue += (candidate & 255) * area;
              }
              if (area > bestArea || (area === bestArea && candidate < color)) {
                color = candidate;
                bestArea = area;
              }
            }
            // A photograph often has no majority color in a cell; choosing the
            // smallest RGB on ties darkens the result. Use the nearest actual
            // color to the area-weighted average instead. Keep clear majorities
            // and the original rule for low-color drawings to preserve edges.
            if (continuousTones && bestArea * 2 <= totalArea) {
              const mean =
                (Math.round(red / totalArea) << 16) |
                (Math.round(green / totalArea) << 8) |
                Math.round(blue / totalArea);
              let bestDistance = Infinity;
              bestArea = -1;
              for (const [candidate, area] of areas) {
                const distance = colorDistance(mean, candidate);
                if (distance < bestDistance ||
                    (distance === bestDistance &&
                      (area > bestArea || (area === bestArea && candidate < color)))) {
                  color = candidate;
                  bestDistance = distance;
                  bestArea = area;
                }
              }
            }
          } else tone = brightness / (totalArea * 1000);
        }
      }
      const index = row * grid.columns + column;
      if (tones) tones[index] = tone;
      else setPixel(output, index * 3, color);
    }
  }
  return tones ? renderFilet(tones, grid, output) : reducePalette(output);
}
