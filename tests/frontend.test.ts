import { exactLayout, sizeIssue, exportFilename, exportLayout, maxExportCellSize, validExportSize } from '../frontend/src/exportPng';
import { cleanAddress } from '../frontend/src/address';
import { describe, expect, it } from 'vitest';
import {
  axisTicks,
  colorCount,
  fitZoom,
  historyCount,
  parseParameters,
  photoDimensions,
  schemeDimensions,
  techniqueName,
} from '../frontend/src/utils';

describe('Параметры конструктора', () => {
  it.each([
    ['', '10'],
    ['9', '10'],
    ['10', '2501'],
    ['11.5', '10'],
    ['NaN', '10'],
    ['10', 'Infinity'],
  ])('отклоняет %s × %s', (width, height) => {
    expect(parseParameters(width, height, 'intarsia')).toBeNull();
  });
  it('принимает обе границы и обе техники', () => {
    expect(parseParameters('10', '2500', 'intarsia')).toEqual({
      res_width: 10,
      res_height: 2500,
      method_knitting: 'intarsia',
    });
    expect(parseParameters('2500', '10', 'filet')).toEqual({
      res_width: 2500,
      res_height: 10,
      method_knitting: 'filet',
    });
  });
});
describe('Отображение координат и легенды', () => {
  it('подбирает масштаб для окна без изменения размеров схемы', () => {
    expect(fitZoom(36, 40, 888)).toBe(10);
    expect(fitZoom(36, 40, 300)).toBe(6);
    expect(fitZoom(2500, 2500, 300)).toBeCloseTo(216 / 2500);
    expect(fitZoom(120, 80, 1184, 448)).toBe(5);
  });
  it('подбирает пропорции разных изображений в пределах размера схемы', () => {
    expect(photoDimensions(1920, 1080)).toEqual({ width: 160, height: 90 });
    expect(photoDimensions(900, 1200)).toEqual({ width: 120, height: 160 });
    expect(photoDimensions(10, 2500)).toEqual({ width: 10, height: 2500 });
    expect(photoDimensions(10_000, 100)).toEqual({ width: 1000, height: 10 });
    expect(photoDimensions(10_000, 10)).toEqual({ width: 2500, height: 10 });
    expect(photoDimensions(25, 30)).toEqual({ width: 25, height: 30 });
  });
  it('нумерует координаты в пределах исходной сетки и не перегружает оси', () => {
    expect(axisTicks(36, 10)).toEqual([5, 10, 15, 20, 25, 30, 35]);
    const ticks = axisTicks(2500, 1);
    expect(ticks[0]).toBe(50);
    expect(ticks[ticks.length - 1]).toBe(2500);
    expect(ticks.length).toBe(50);
  });
  it.each([
    [1, '1 цвет'],
    [2, '2 цвета'],
    [5, '5 цветов'],
    [11, '11 цветов'],
    [21, '21 цвет'],
    [24, '24 цвета'],
  ])('выводит число цветов %s', (count, label) => {
    expect(colorCount(count as number)).toBe(label);
  });
  it('выводит число сохранённых схем', () => {
    expect(historyCount(0)).toBe('0 схем');
    expect(historyCount(1)).toBe('1 схема');
    expect(historyCount(14)).toBe('14 схем');
    expect(historyCount(32)).toBe('32 схемы');
  });
  it('выводит технику и размер по-русски', () => {
    expect(techniqueName('filet')).toBe('Филейное вязание');
    expect(schemeDimensions(36, 40)).toBe('36 × 40 клеток');
  });
});


describe('Экспорт PNG с сеткой', () => {
  const chart = { res_width: 36, res_height: 40, method_knitting: 'intarsia' as const,
    legend: ['#000000', '#123456', '#FFFFFF'] };
  it('масштабирует клетки целочисленно и резервирует место для полной легенды', () => {
    const layout = exportLayout(chart, 12);
    expect(layout.gridWidth).toBe(432);
    expect(layout.gridHeight).toBe(480);
    expect(layout.width).toBeGreaterThan(layout.gridWidth);
    expect(layout.height).toBeGreaterThan(layout.gridHeight);
    expect(layout.legendY).toBeGreaterThan(layout.gridY + layout.gridHeight);
  });
  it('поддерживает минимум 10×10 и максимальную схему 2500×2500', () => {
    const largest = { ...chart, res_width: 2500, res_height: 2500 };
    expect(maxExportCellSize(largest)).toBe(2);
    expect(validExportSize(largest, 2)).toBe(true);
    expect(validExportSize(largest, 3)).toBe(false);
    expect(validExportSize({ ...chart, res_width: 10, res_height: 10 }, 16)).toBe(true);
  });
  it.each([0, 1, 1.5, 128.5, 129, NaN])('отклоняет недопустимый размер клетки %s', (size) => {
    expect(validExportSize(chart, size)).toBe(false);
  });
  it.each([[1024, 1024], [1920, 1080], [1080, 1920], [360, 1024], [1401, 1099]])(
    'вписывает все клетки и легенду в точное разрешение %s×%s',
    (width, height) => {
      const full = { ...chart, legend: Array(32).fill('#A0AABB') };
      const layout = exactLayout(full, width, height)!;
      expect(layout.width).toBe(width);
      expect(layout.height).toBe(height);
      expect(Number.isInteger(layout.cellSize)).toBe(true);
      expect(layout.gridWidth).toBe(full.res_width * layout.cellSize);
      expect(layout.gridHeight).toBe(full.res_height * layout.cellSize);
      expect(layout.gridX + layout.gridWidth).toBeLessThan(width);
      expect(layout.gridY + layout.gridHeight).toBeLessThan(layout.legendY);
      expect(layout.legendY + layout.legendHeight).toBe(height);
      expect(layout.legendColumns * layout.tile).toBeLessThanOrEqual(width - 48);
    },
  );
  it.each([[0, 1000], [1000, 20], [10, 10], [8200, 500], [8000, 8000], [500.1, 1024]])(
    'объясняет, почему нельзя скачать PNG в размере %s×%s',
    (width, height) => {
      expect(sizeIssue(chart, width, height)).toBeTruthy();
      expect(exactLayout(chart, width, height)).toBeNull();
    },
  );
  it('не заменяет оригинальный файл версией с сеткой', () => {
    expect(exportFilename('Тюльпан_схема.png', { format: 'original' })).toBe('Тюльпан_схема.png');
    expect(exportFilename('Тюльпан_схема.png', { format: 'grid', cellSize: 16 })).toBe('Тюльпан_схема_сетка.png');
  });
});


describe('Адрес конструктора и истории', () => {
  it.each([
    ['/?utm_source=example.org#constructor', '/#constructor'],
    ['/?utm_source=abc&utm_source=xyz&utm_medium=referral#history', '/#history'],
    ['/?UTM_SOURCE=news&mode=print&utm_campaign=demo#constructor', '/?mode=print#constructor'],
    ['/?ref=42#history?utm_source=news', '/?ref=42#history'],
    ['/#constructor?utm_source=site&theme=green', '/#constructor?theme=green'],
    ['/?filter=utm_source#history', '/?filter=utm_source#history'],
    ['/#constructor', '/#constructor'],
    ['/', '/'],
  ])('очищает служебные метки без перезагрузки %s', (input, expected) => {
    expect(cleanAddress('https://127.0.0.1:3000' + input)).toBe(expected);
  });
});
