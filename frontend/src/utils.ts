import type { KnittingMethod, PatternParameters } from './types';

export const MIN_CELLS = 10;
export const MAX_CELLS = 2500;
export const MAX_ZOOM = 24;
export const SIZE_ERROR = 'Ширина и высота схемы должны быть целыми числами от 10 до 2500 клеток.';

export function parseParameters(
  width: string,
  height: string,
  method: KnittingMethod,
): PatternParameters | null {
  const dimensions = [width, height].map(Number);
  if (
    dimensions.some((value) => !Number.isInteger(value) || value < MIN_CELLS || value > MAX_CELLS)
  ) {
    return null;
  }
  return { res_width: dimensions[0], res_height: dimensions[1], method_knitting: method };
}

export function techniqueName(method: KnittingMethod): string {
  return method === 'intarsia' ? 'Интарсия' : 'Филейное вязание';
}

export function schemeDimensions(width: number, height: number): string {
  return `${width} × ${height} клеток`;
}

function counted(count: number, forms: [string, string, string]): string {
  const remainder = count % 100;
  const unit = count % 10;
  const index =
    remainder >= 11 && remainder <= 14 ? 2 : unit === 1 ? 0 : unit >= 2 && unit <= 4 ? 1 : 2;
  return `${count} ${forms[index]}`;
}

export function colorCount(count: number): string {
  return counted(count, ['цвет', 'цвета', 'цветов']);
}

export function historyCount(count: number): string {
  return counted(count, ['схема', 'схемы', 'схем']);
}

export function fitZoom(width: number, height: number, availableWidth: number, availableHeight = 448): number {
  const ratio = Math.min(
    MAX_ZOOM,
    Math.max(1, availableWidth - 84) / width,
    Math.max(1, availableHeight - 48) / height,
  );
  // An overview fits even a 2500×2500 chart. All larger zooms are integer
  // pixels per stitch, so the grid cannot drift relative to the raster.
  return ratio < 1 ? ratio : Math.floor(ratio);
}

export function photoDimensions(width: number, height: number) {
  const longest = Math.max(width, height);
  const shortest = Math.min(width, height);
  const scale = Math.min(1, MAX_CELLS / longest, Math.max(160 / longest, MIN_CELLS / shortest));
  return {
    width: Math.max(MIN_CELLS, Math.round(width * scale)),
    height: Math.max(MIN_CELLS, Math.round(height * scale)),
  };
}

export function axisTicks(size: number, zoom: number): number[] {
  const steps = [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2500];
  const step = steps.find((value) => value * zoom >= 32) ?? 2500;
  return Array.from({ length: Math.floor(size / step) }, (_, index) => (index + 1) * step);
}
