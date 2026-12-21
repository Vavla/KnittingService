import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { buildGrid, colorGrid } from '../backend/src/patterns/grid.js';
import { renderLegend } from '../backend/src/patterns/legend.js';
import { generatePattern } from '../backend/src/patterns/generate.js';
import type { DecodedImage, Parameters } from '../backend/src/images/validation.js';

function raster(
  width: number,
  height: number,
  color: (x: number, y: number) => number,
): DecodedImage {
  const pixels = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const rgb = color(x, y);
      const offset = (y * width + x) * 3;
      pixels[offset] = rgb >> 16;
      pixels[offset + 1] = (rgb >> 8) & 255;
      pixels[offset + 2] = rgb & 255;
    }
  return { width, height, pixels };
}
const params: Parameters = { res_width: 10, res_height: 10, method_knitting: 'intarsia' };
async function png(source: DecodedImage) {
  return sharp(source.pixels, { raw: { width: source.width, height: source.height, channels: 3 } })
    .png()
    .toBuffer();
}
function pixel(pixels: Buffer, width: number, x: number, y: number) {
  const i = (y * width + x) * 3;
  return pixels.readUIntBE(i, 3);
}

describe('GRID_001–GRID_005, IMGF_010–IMGF_013', () => {
  it.each([
    [20, 10, 10, 10],
    [10, 20, 2500, 10],
    [33, 17, 17, 11],
    [10, 10, 2500, 2500],
  ])('разбивает всю подготовленную область %s×%s в %s×%s', (w, h, c, r) => {
    const g = buildGrid(
      raster(w, h, () => 0),
      { ...params, res_width: c, res_height: r },
    );
    expect(g.xBounds.length).toBe(c + 1);
    expect(g.yBounds.length).toBe(r + 1);
    expect(g.xBounds[0]).toBe(0);
    expect(g.yBounds[0]).toBe(0);
    expect(g.xBounds[c]).toBe(g.preparedWidth);
    expect(g.yBounds[r]).toBe(g.preparedHeight);
    for (let i = 0; i < c; i++) {
      expect(g.xBounds[i]).toBe(Math.floor((i * g.preparedWidth) / c));
      expect(g.xBounds[i + 1]).toBeGreaterThan(g.xBounds[i]);
    }
    for (let i = 0; i < r; i++) {
      expect(g.yBounds[i]).toBe(Math.floor((i * g.preparedHeight) / r));
      expect(g.yBounds[i + 1]).toBeGreaterThan(g.yBounds[i]);
    }
    expect(g.imageX * 2 + w * g.sourcePixelSize).toBe(g.preparedWidth);
    expect(g.imageY * 2 + h * g.sourcePixelSize).toBe(g.preparedHeight);
  });
  it('учитывает все четыре пикселя области, цвет большинства отличается от одного пикселя', () => {
    const input = raster(20, 20, (x, y) => (x % 2 === 0 && y % 2 === 0 ? 0xff0000 : 0x0000ff));
    const result = colorGrid(input, buildGrid(input, params), 'intarsia');
    expect(result.colors).toEqual([0x0000ff]);
    expect(pixel(result.pixels, 10, 0, 0)).toBe(0x0000ff);
  });
  it('разрешает равенство цветов детерминированно', () => {
    const input = raster(20, 20, (x) => (x % 2 ? 0xff0000 : 0x123456));
    expect(colorGrid(input, buildGrid(input, params), 'intarsia').colors).toEqual([0x123456]);
  });
  it('вписывает исходное изображение целиком с белыми полями', () => {
    const input = raster(20, 10, () => 0x000000);
    const result = colorGrid(input, buildGrid(input, params), 'intarsia');
    expect(pixel(result.pixels, 10, 0, 0)).toBe(0xffffff);
    expect(pixel(result.pixels, 10, 9, 9)).toBe(0xffffff);
    expect(pixel(result.pixels, 10, 0, 4)).toBe(0);
    expect(pixel(result.pixels, 10, 9, 4)).toBe(0);
  });
  it('филейный режим вычисляет среднюю яркость всей области', () => {
    const input = raster(20, 20, (x) =>
      x < 10 ? (x % 2 ? 0x303030 : 0xffffff) : x % 2 ? 0x000000 : 0xffffff,
    );
    const result = colorGrid(input, buildGrid(input, params), 'filet');
    expect(result.colors).toEqual([0, 0xffffff]);
    expect(pixel(result.pixels, 10, 0, 0)).toBe(0xffffff);
    expect(pixel(result.pixels, 10, 9, 0)).toBe(0);
  });
});

describe('OUTIMAGE_001–OUTIMAGE_011, NF_007', () => {
  it('размещает обе пары HEX даже при ширине 10 и фиксированной высоте 40', () => {
    const legend = renderLegend(10, [0, 0xffffff], 'filet');
    expect(legend.height).toBe(40);
    expect(legend.pixels.length).toBe(10 * 40 * 3);
    expect(legend.pixels.some((x) => x === 0)).toBe(true);
  });
  it('возвращает понятную ошибку при физически невозможной легенде', () => {
    expect(() =>
      renderLegend(
        10,
        Array.from({ length: 100 }, (_, i) => i),
        'intarsia',
      ),
    ).toThrow(expect.objectContaining({ code: 'OUTIMAGE_003' }));
  });
  it('сохраняет прозрачный PNG на белом фоне, формирует только использованную палитру', async () => {
    const rgba = Buffer.alloc(10 * 10 * 4);
    for (let i = 0; i < rgba.length; i += 4) {
      rgba[i] = 255;
      rgba[i + 3] = i < rgba.length / 2 ? 0 : 255;
    }
    const input = await sharp(rgba, { raw: { width: 10, height: 10, channels: 4 } })
      .png()
      .toBuffer();
    const result = await generatePattern(input, 'alpha.png', params);
    expect(result.legend).toEqual(['#FF0000', '#FFFFFF']);
    const preview = await sharp(result.preview).raw().toBuffer();
    expect(pixel(preview, 10, 0, 0)).toBe(0xffffff);
    expect(pixel(preview, 10, 0, 9)).toBe(0xff0000);
  });
  it('PNG имеет ровно один пиксель на клетку, нижнюю легенду и воспроизводится побайтно', async () => {
    const input = await png(raster(20, 20, (x, y) => (x + y < 20 ? 0xff0000 : 0x00ff00)));
    const p = { ...params, res_width: 20, res_height: 20 };
    const a = await generatePattern(input, 'test.png', p);
    const b = await generatePattern(input, 'test.png', p);
    expect(a.png.equals(b.png)).toBe(true);
    expect(a.legend).toEqual(['#00FF00', '#FF0000']);
    const actual = await sharp(a.png).raw().toBuffer({ resolveWithObject: true });
    const preview = await sharp(a.preview).raw().toBuffer({ resolveWithObject: true });
    expect(actual.info).toMatchObject({ width: 20, height: 20 + a.legendHeight, channels: 3 });
    expect(actual.data.subarray(0, preview.data.length).equals(preview.data)).toBe(true);
    expect(a.size).toBeLessThan(35_000_000);
  });
  it('поддерживает верхнюю границу 2500×2500', async () => {
    const bytes = await png(raster(10, 10, () => 0x123456));
    const result = await generatePattern(bytes, 'max.png', {
      ...params,
      res_width: 2500,
      res_height: 2500,
    });
    expect(result).toMatchObject({ width: 2500, height: 2540, legend: ['#123456'] });
    expect(result.size).toBeLessThan(35_000_000);
  }, 30_000);
});
