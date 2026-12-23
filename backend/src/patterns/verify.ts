import sharp from 'sharp';
import { ApiError } from '../errors.js';
import { MAX_OUTPUT_BYTES, outputFilename, type DecodedImage, type Parameters } from '../images/validation.js';
import type { PatternResult } from './generate.js';
import { hex, WHITE, type Grid } from './grid.js';
import { renderLegend } from './legend.js';

function rejectOutput(): never {
  throw new ApiError(500, 'OUTIMAGE_004', 'Готовая схема не прошла проверку. Повторите построение.');
}

async function readRaster(bytes: Buffer, width: number, height: number): Promise<Buffer> {
  if (!bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) rejectOutput();
  const { data, info } = await sharp(bytes, { failOn: 'warning', limitInputPixels: width * height })
    .raw()
    .toBuffer({ resolveWithObject: true })
    .catch(rejectOutput);
  if (info.width !== width || info.height !== height || info.channels !== 3) rejectOutput();
  return data;
}

// IMGF_016. Inspect the encoded files and derive the legend from the actual cells.
export async function verifyResult(
  result: PatternResult,
  filename: string,
  source: DecodedImage,
  params: Parameters,
  grid: Grid,
  cells: Buffer,
): Promise<void> {
  if (!result.png.length || result.png.length >= MAX_OUTPUT_BYTES) {
    throw new ApiError(422, 'OUTIMAGE_002',
      'Размер PNG должен быть менее 35 000 000 байт. Уменьшите размеры схемы.');
  }
  const { res_width: width, res_height: rows, method_knitting: method } = params;
  const { imageX, imageY, sourcePixelSize: step, preparedWidth, preparedHeight } = grid;
  if (
    result.size !== result.png.length || result.filename !== outputFilename(filename) ||
    result.width !== width || result.height !== rows + result.legendHeight ||
    !Number.isInteger(result.legendHeight) || result.legendHeight < 40 ||
    result.legendHeight > (method === 'filet' ? 40 : 600) ||
    grid.rows !== rows || grid.columns !== width || step <= 0 ||
    preparedWidth * rows !== preparedHeight * width || Math.min(imageX, imageY) !== 0 ||
    imageX * 2 + source.width * step !== preparedWidth ||
    imageY * 2 + source.height * step !== preparedHeight
  ) rejectOutput();

  const png = await readRaster(result.png, width, result.height);
  const chart = png.subarray(0, width * rows * 3);
  const preview = await readRaster(result.preview, width, rows);
  if (!chart.equals(cells) || !chart.equals(preview)) rejectOutput();
  const used = new Set<number>();
  for (let row = 0, offset = 0; row < rows; row++) {
    const margin = grid.yBounds[row + 1] <= imageY || grid.yBounds[row] >= preparedHeight - imageY;
    for (let col = 0; col < width; col++, offset += 3) {
      const color = chart.readUIntBE(offset, 3);
      if (method === 'filet' && color !== 0 && color !== WHITE) rejectOutput();
      if (color !== WHITE && (margin || grid.xBounds[col + 1] <= imageX ||
          grid.xBounds[col] >= preparedWidth - imageX)) rejectOutput();
      used.add(color);
    }
  }

  if (method === 'intarsia') {
    const missing = new Set(used);
    if (imageX || imageY) missing.delete(WHITE);
    for (let i = 0; missing.size && i < source.pixels.length; i += 3) {
      missing.delete(source.pixels.readUIntBE(i, 3));
    }
    if (missing.size) rejectOutput();
  }
  const colors = [...used].sort((a, b) => a - b);
  if (result.legend.length !== colors.length ||
      colors.some((color, index) => hex(color) !== result.legend[index])) rejectOutput();
  const legend = renderLegend(width, colors, method);
  if (legend.height !== result.legendHeight || !png.subarray(chart.length).equals(legend.pixels))
    rejectOutput();
}
