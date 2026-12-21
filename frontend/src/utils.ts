import type { KnittingMethod, PatternParameters } from './types';

export const MIN_CELLS = 10;
export const MAX_CELLS = 2500;
export const MIN_ZOOM = 1;
export const MAX_ZOOM = 10;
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

export function fitZoom(width: number, height: number, availableWidth: number): number {
  return Math.max(
    MIN_ZOOM,
    Math.min(MAX_ZOOM, Math.floor((availableWidth - 88) / width), Math.floor(400 / height)),
  );
}

export function axisTicks(size: number, zoom: number): number[] {
  const steps = [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2500];
  const step = steps.find((value) => value * zoom >= 32) ?? 2500;
  return Array.from({ length: Math.floor(size / step) }, (_, index) => (index + 1) * step);
}
