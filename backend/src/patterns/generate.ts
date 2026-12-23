import sharp from 'sharp';
import { verifyResult } from './verify.js';
import {
  decodeImage,
  outputFilename,
  validateParameters,
  type Parameters,
} from '../images/validation.js';
import { analyzeSource, buildGrid, colorGrid, hex } from './grid.js';
import { renderLegend } from './legend.js';

export const ALGORITHM_VERSION = { intarsia: '5', filet: '5' } as const;
export interface PatternResult {
  filename: string;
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
  const analysis = analyzeSource(decoded, parameters.method_knitting);
  const grid = buildGrid(decoded, parameters);
  const cells = colorGrid(decoded, grid, parameters.method_knitting, analysis);
  const legend = renderLegend(grid.columns, cells.colors, parameters.method_knitting);
  const width = grid.columns;
  const height = grid.rows + legend.height;
  // P13, P14, P15: each cell is exactly one RGB pixel; legend starts below it.
  const allPixels = Buffer.concat([cells.pixels, legend.pixels]);
  const png = await sharp(allPixels, { raw: { width, height, channels: 3 } })
    .png()
    .toBuffer();
  // The preview contains only the cell raster; the full PNG with legend is private.
  const preview = await sharp(cells.pixels, { raw: { width, height: grid.rows, channels: 3 } })
    .png()
    .toBuffer();
  const result = {
    filename: outputFilename(filename),
    png,
    preview,
    legend: cells.colors.map(hex),
    legendHeight: legend.height,
    width,
    height,
    size: png.length,
    algorithmVersion: ALGORITHM_VERSION[parameters.method_knitting],
  };
  await verifyResult(result, filename, decoded, parameters, grid, cells.pixels);
  return result;
}
