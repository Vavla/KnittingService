import { ApiError } from '../errors.js';
import { hex } from './grid.js';

// 3x5 raster glyphs. A compact, rotated layout also fits the minimum 10px width.
const GLYPHS: Record<string, string[]> = {
  '#': ['101', '111', '101', '111', '101'],
  '0': ['111', '101', '101', '101', '111'],
  '1': ['010', '110', '010', '010', '111'],
  '2': ['111', '001', '111', '100', '111'],
  '3': ['111', '001', '111', '001', '111'],
  '4': ['101', '101', '111', '001', '001'],
  '5': ['111', '100', '111', '001', '111'],
  '6': ['111', '100', '111', '101', '111'],
  '7': ['111', '001', '010', '010', '010'],
  '8': ['111', '101', '111', '101', '111'],
  '9': ['111', '101', '111', '001', '111'],
  A: ['010', '101', '111', '101', '101'],
  B: ['110', '101', '110', '101', '110'],
  C: ['111', '100', '100', '100', '111'],
  D: ['110', '101', '101', '101', '110'],
  E: ['111', '100', '110', '100', '111'],
  F: ['111', '100', '110', '100', '100'],
};

const TILE_WIDTH = 34;
const TILE_HEIGHT = 5;

export function renderLegend(
  width: number,
  colors: number[],
  method: 'intarsia' | 'filet',
): { pixels: Buffer; height: number } {
  const maxHeight = method === 'filet' ? 40 : 600;
  const horizontalColumns = Math.floor(width / TILE_WIDTH);
  const verticalColumns = Math.floor(width / TILE_HEIGHT);
  const horizontalHeight = horizontalColumns
    ? Math.ceil(colors.length / horizontalColumns) * 6
    : Infinity;
  const verticalHeight = verticalColumns
    ? Math.ceil(colors.length / verticalColumns) * TILE_WIDTH
    : Infinity;
  const rotated = verticalHeight < horizontalHeight;
  const needed = Math.min(horizontalHeight, verticalHeight);
  if (needed > maxHeight) {
    throw new ApiError(
      422,
      'OUTIMAGE_003',
      'Все цвета и HEX-коды не помещаются в легенду заданного размера. Измените размеры схемы или выберите изображение с меньшим числом цветов.',
    );
  }
  const height = method === 'filet' ? 40 : Math.max(40, needed);
  const pixels = Buffer.alloc(width * height * 3, 255);
  const columns = rotated ? verticalColumns : horizontalColumns;
  colors.forEach((color, index) => {
    const tileX = (index % columns) * (rotated ? TILE_HEIGHT : TILE_WIDTH);
    const tileY = Math.floor(index / columns) * (rotated ? TILE_WIDTH : 6);
    function paint(x: number, y: number, value: number): void {
      const px = tileX + (rotated ? TILE_HEIGHT - 1 - y : x);
      const py = tileY + (rotated ? x : y);
      const offset = (py * width + px) * 3;
      pixels[offset] = value >> 16;
      pixels[offset + 1] = (value >> 8) & 255;
      pixels[offset + 2] = value & 255;
    }
    // Gray border keeps the white sample identifiable on a white background.
    for (let y = 0; y < 5; y++)
      for (let x = 0; x < 5; x++) {
        paint(x, y, x === 0 || y === 0 || x === 4 || y === 4 ? 0x777777 : color);
      }
    [...hex(color)].forEach((character, i) => {
      GLYPHS[character].forEach((line, y) =>
        [...line].forEach((bit, x) => {
          if (bit === '1') paint(6 + i * 4 + x, y, 0);
        }),
      );
    });
  });
  return { pixels, height };
}
