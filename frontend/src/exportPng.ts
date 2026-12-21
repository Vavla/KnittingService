import type { ChartInfo } from './types';
import { ApiError } from './api';
import { axisTicks, techniqueName } from './utils';

export type ExportOptions =
  | { format: 'original' }
  | { format: 'grid'; cellSize: number }
  | { format: 'custom'; width: number; height: number };

export const MAX_SIDE = 8192;
export const MAX_PIXELS = 32_000_000;
const MAX_BYTES = 35_000_000;
const CHART_MARGIN = 84;
const MIN_WIDTH = 360;
const TOP = 90;
const GAP = 42;

function legendLayout(chart: ChartInfo, width: number) {
  const tile = chart.method_knitting === 'filet' ? 260 : 150;
  const legendColumns = Math.max(1, Math.floor((width - 48) / tile));
  const legendRows = Math.ceil(chart.legend.length / legendColumns);
  return { tile, legendColumns, legendHeight: 56 + legendRows * 30 };
}

function layout(chart: ChartInfo, cellSize: number, width: number, exactHeight?: number) {
  const gridWidth = chart.res_width * cellSize;
  const gridHeight = chart.res_height * cellSize;
  const legend = legendLayout(chart, width);
  const minimumHeight = TOP + gridHeight + GAP + legend.legendHeight;
  const height = exactHeight ?? minimumHeight;
  const gridX = Math.floor((width - gridWidth) / 2) + 12;
  const gridY = TOP + Math.floor((height - minimumHeight) / 2);
  const legendY = height - legend.legendHeight;
  return { width, height, gridWidth, gridHeight, gridX, gridY, legendY, cellSize, ...legend };
}

function allowedCanvas(width: number, height: number): boolean {
  return Number.isInteger(width) && Number.isInteger(height) && width >= MIN_WIDTH &&
    height > 0 && width <= MAX_SIDE && height <= MAX_SIDE && width * height <= MAX_PIXELS;
}

export function exportLayout(chart: ChartInfo, cellSize: number) {
  return layout(chart, cellSize, Math.max(MIN_WIDTH, chart.res_width * cellSize + CHART_MARGIN));
}

export function sizeIssue(chart: ChartInfo, width: number, height: number): string | null {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    return 'Введите целые значения ширины и высоты в пикселях.';
  }
  if (width > MAX_SIDE || height > MAX_SIDE) return 'Каждая сторона PNG должна быть не больше 8192 px.';
  if (width * height > MAX_PIXELS) return 'Уменьшите разрешение до 32 миллионов пикселей или меньше.';
  const minimumWidth = Math.max(MIN_WIDTH, chart.res_width * 2 + CHART_MARGIN);
  if (width < minimumWidth) return `Для этой схемы нужна ширина от ${minimumWidth} px.`;
  const minimumHeight = TOP + GAP + legendLayout(chart, width).legendHeight + chart.res_height * 2;
  if (height < minimumHeight) {
    return `Для схемы с легендой при этой ширине нужна высота от ${minimumHeight} px.`;
  }
  return null;
}

// Exact canvas sizes never stretch the image. Use the largest whole number
// of pixels per cell that leaves space for all coordinates and legend rows.
export function exactLayout(chart: ChartInfo, width: number, height: number) {
  if (sizeIssue(chart, width, height)) return null;
  const availableHeight = height - TOP - GAP - legendLayout(chart, width).legendHeight;
  const cellSize = Math.floor(Math.min(
    (width - CHART_MARGIN) / chart.res_width,
    availableHeight / chart.res_height,
  ));
  return layout(chart, cellSize, width, height);
}

export function validExportSize(chart: ChartInfo, cellSize: number): boolean {
  if (!Number.isInteger(cellSize) || cellSize < 2 || cellSize > 128) return false;
  const { width, height } = exportLayout(chart, cellSize);
  return allowedCanvas(width, height);
}

export function maxExportCellSize(chart: ChartInfo): number {
  for (let size = 128; size >= 2; size--) if (validExportSize(chart, size)) return size;
  return 0;
}

export function exportFilename(filename: string, options: ExportOptions): string {
  return options.format !== 'original' ? filename.replace(/\.png$/i, '_сетка.png') : filename;
}

const exportError = (message: string) => new ApiError(422, 'PNG_EXPORT', message);

// Only call after obtaining the original PNG through the authorized download API.
// Crop the canonical one-pixel-per-cell raster; never resize/recompute its colors.
export async function exportPng(
  original: Blob, chart: ChartInfo, options: ExportOptions,
): Promise<Blob> {
  if (options.format === 'original') return original;
  const result = options.format === 'custom'
    ? exactLayout(chart, options.width, options.height)
    : validExportSize(chart, options.cellSize) ? exportLayout(chart, options.cellSize) : null;
  if (!result) throw exportError('Проверьте размеры PNG и место для легенды.');
  const { width, height, gridWidth, gridHeight, gridX, gridY, legendY, legendColumns, tile, cellSize: size } = result;
  const bitmap = await createImageBitmap(original).catch(() => {
    throw exportError('Не удалось открыть исходную схему. Попробуйте скачать оригинал.');
  });
  const canvas = document.createElement('canvas');
  try {
    if (bitmap.width !== chart.res_width || bitmap.height < chart.res_height) {
      throw exportError('Размер сохранённой схемы не соответствует её параметрам.');
    }
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw exportError('Браузеру не удалось создать PNG. Попробуйте меньший размер.');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#23362B';
    ctx.font = 'bold 20px Arial, sans-serif';
    ctx.textBaseline = 'top';
    ctx.fillText('Схема вязания', 24, 20);
    ctx.font = '13px Arial, sans-serif';
    ctx.fillStyle = '#56665B';
    ctx.fillText(`${chart.res_width} × ${chart.res_height} клеток · ${techniqueName(chart.method_knitting)}`, 24, 48);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(bitmap, 0, 0, chart.res_width, chart.res_height, gridX, gridY, gridWidth, gridHeight);

    // Draw a single aligned 1px line at each boundary and emphasize every fifth.
    // Gray lines remain visible on both dark and light cells.
    const major = size < 5 ? 'rgba(90,108,98,0.48)' : 'rgba(90,108,98,0.76)';
    const minor = size < 5 ? 'rgba(132,144,137,0.24)' : 'rgba(132,144,137,0.48)';
    for (let col = 0; col <= chart.res_width; col++) {
      ctx.fillStyle = col % 5 === 0 ? major : minor;
      ctx.fillRect(gridX + col * size, gridY, 1, gridHeight + 1);
    }
    for (let row = 0; row <= chart.res_height; row++) {
      ctx.fillStyle = row % 5 === 0 ? major : minor;
      ctx.fillRect(gridX, gridY + row * size, gridWidth + 1, 1);
    }
    ctx.strokeStyle = '#55645A';
    ctx.lineWidth = 1;
    ctx.strokeRect(gridX + 0.5, gridY + 0.5, gridWidth, gridHeight);
    ctx.fillStyle = '#56665B';
    ctx.font = '11px Arial, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    for (const tick of axisTicks(chart.res_width, size)) {
      ctx.fillText(String(tick), gridX + tick * size, gridY - 11);
    }
    ctx.textAlign = 'right';
    for (const tick of axisTicks(chart.res_height, size)) {
      ctx.fillText(String(tick), gridX - 7, gridY + tick * size);
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#23362B';
    ctx.font = 'bold 16px Arial, sans-serif';
    ctx.fillText(`Легенда цветов (${chart.legend.length})`, 24, legendY);
    ctx.font = '13px Arial, sans-serif';
    for (const [index, color] of chart.legend.entries()) {
      const x = 24 + (index % legendColumns) * tile;
      const y = legendY + 29 + Math.floor(index / legendColumns) * 30;
      ctx.fillStyle = color;
      ctx.fillRect(x, y, 22, 22);
      ctx.strokeStyle = '#C1C9C0';
      ctx.strokeRect(x + 0.5, y + 0.5, 21, 21);
      ctx.fillStyle = '#23362B';
      ctx.textBaseline = 'middle';
      const label = chart.method_knitting === 'filet'
        ? color + (color === '#000000' ? ' · заполненная клетка' : ' · пустая клетка')
        : color;
      ctx.fillText(label, x + 30, y + 11, tile - 36);
    }
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob || blob.size === 0 || blob.size >= MAX_BYTES) {
      throw exportError('PNG слишком велик. Уменьшите размер клетки или выберите оригинал.');
    }
    return blob;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw exportError('Браузер не смог подготовить PNG. Выберите меньший размер или оригинал.');
  } finally {
    bitmap.close();
    canvas.width = 0;
    canvas.height = 0;
  }
}
