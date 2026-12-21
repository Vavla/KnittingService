import { describe, expect, it } from 'vitest';
import {
  axisTicks,
  colorCount,
  fitZoom,
  historyCount,
  parseParameters,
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
    expect(fitZoom(36, 40, 300)).toBe(5);
    expect(fitZoom(2500, 2500, 300)).toBe(1);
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
