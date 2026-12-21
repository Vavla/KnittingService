import sharp from 'sharp';
import { ApiError } from '../errors.js';
import {
  decodeImage,
  MAX_OUTPUT_BYTES,
  validateParameters,
  type Parameters,
} from '../images/validation.js';
import { buildGrid, colorGrid, hex } from './grid.js';
import { renderLegend } from './legend.js';

export const ALGORITHM_VERSION = { intarsia: '3', filet: '4' } as const;
export interface PatternResult {
  png: Buffer;
  preview: Buffer;
  legend: string[];
  legendHeight: number;
  width: number;
  height: number;
  size: number;
  algorithmVersion: string;
}

export async function generatePattern(
  bytes: Buffer,
  filename: string,
  params: Parameters,
): Promise<PatternResult> {
  const { decoded } = await decodeImage(bytes, filename);
  const parameters = validateParameters(params);
  const grid = buildGrid(decoded, parameters);
  const cells = colorGrid(decoded, grid, parameters.method_knitting);
  const legend = renderLegend(grid.columns, cells.colors, parameters.method_knitting);
  const width = grid.columns;
  const height = grid.rows + legend.height;
  // P13, P14, P15: each cell is exactly one RGB pixel; legend starts below it.
  const allPixels = Buffer.concat([cells.pixels, legend.pixels]);
  const png = await sharp(allPixels, { raw: { width, height, channels: 3 } })
    .png()
    .toBuffer();
  if (png.length === 0 || png.length >= MAX_OUTPUT_BYTES) {
    throw new ApiError(
      422,
      'OUTIMAGE_002',
      'Размер PNG должен быть менее 35 000 000 байт. Уменьшите размеры схемы.',
    );
  }
  const result = await sharp(png, { failOn: 'warning' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (
    result.info.width !== width ||
    result.info.height !== height ||
    result.info.channels !== 3 ||
    !result.data.equals(allPixels)
  ) {
    throw new ApiError(
      500,
      'OUTIMAGE_004',
      'Выходное изображение не прошло проверку размера или цветов.',
    );
  }
  // The preview contains only the cell raster; the full PNG with legend is private.
  const preview = await sharp(cells.pixels, { raw: { width, height: grid.rows, channels: 3 } })
    .png()
    .toBuffer();
  return {
    png,
    preview,
    legend: cells.colors.map(hex),
    legendHeight: legend.height,
    width,
    height,
    size: png.length,
    algorithmVersion: ALGORITHM_VERSION[parameters.method_knitting],
  };
}
