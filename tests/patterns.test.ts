import { verifyResult } from '../backend/src/patterns/verify.js';
import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { buildGrid, colorGrid } from '../backend/src/patterns/grid.js';
import { colorDistance, MAX_INTARSIA_COLORS, reducePalette } from '../backend/src/patterns/palette.js';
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
  it('для фотографии без доминирующего цвета выбирает исходный оттенок около средней яркости', () => {
    const input = raster(20, 20, (x, y) => {
      const cell = Math.floor(y / 2) * 10 + Math.floor(x / 2);
      if (cell === 0) return [0, 0x505050, 0xa0a0a0, 0xf0f0f0][(y % 2) * 2 + x % 2];
      return x % 2 === 0 && y % 2 === 0 ? 0x123400 + cell : 0x888888;
    });
    const result = colorGrid(input, buildGrid(input, params), 'intarsia');
    expect(pixel(result.pixels, 10, 0, 0)).toBe(0x505050);
    expect(result.colors).toEqual([0x505050, 0x888888]);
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

describe('Филейное вязание — контуры, освещение и повторяемость', () => {
  const gray = (value: number) => value * 0x010101;
  const white = 0xffffff;
  function filet(input: DecodedImage, width = input.width, height = input.height) {
    const grid = buildGrid(input, { res_width: width, res_height: height, method_knitting: 'filet' });
    return colorGrid(input, grid, 'filet');
  }

  it.each([[204, 227], [20, 43]])('разделяет уровни %i и %i по всей ширине изображения', (a, b) => {
    const input = raster(20, 20, (x) => gray(x < 10 ? a : b));
    const { colors, pixels } = filet(input, 10, 10);
    expect(colors).toEqual([0, white]);
    expect(pixels).toEqual(raster(10, 10, (x) => x < 5 ? 0 : white).pixels);
  });

  it('различает красный и зелёный с почти одинаковой яркостью', () => {
    const input = raster(30, 20, (x) => x < 15 ? 0xff0000 : 0x008200);
    const { colors, pixels } = filet(input);
    expect(colors).toEqual([0, white]);
    expect(pixel(pixels, 30, 14, 8)).not.toBe(pixel(pixels, 30, 15, 8));
    expect(pixel(pixels, 30, 0, 8)).toBe(pixel(pixels, 30, 14, 8));
  });

  it('сохраняет светлые штрихи в тени и тёмные штрихи на светлом фоне', () => {
    const input = raster(48, 36, (x, y) => {
      const stroke = y >= 5 && y < 31 && (x === 10 || x === 35);
      if (x < 24) return gray(stroke ? 64 : 26);
      return gray(stroke ? 196 : 234);
    });
    const { pixels } = filet(input);
    for (let y = 5; y < 31; y++) {
      expect(pixel(pixels, 48, 10, y)).toBe(white);
      expect(pixel(pixels, 48, 11, y)).toBe(0);
      expect(pixel(pixels, 48, 35, y)).toBe(0);
      expect(pixel(pixels, 48, 36, y)).toBe(white);
    }
  });

  it('не теряет диагональ тоньше клетки при уменьшении в восемь раз', () => {
    const input = raster(192, 192, (x, y) => x === y || x < 24 ? 0 : white);
    const { pixels } = filet(input, 24, 24);
    for (let i = 5; i < 22; i++) {
      expect(pixel(pixels, 24, i, i)).toBe(0);
      expect(pixel(pixels, 24, i + 1, i)).toBe(white);
    }
  });

  it('сохраняет точный двоичный рисунок, одиночные клетки и просветы', () => {
    const input = raster(32, 32, (x, y) => {
      if (y < 12) return (x + y) % 2 === 0 ? white : 0;
      if (x < 16) return x === 7 && y === 20 ? white : 0;
      return x === 21 && y === 20 ? 0 : white;
    });
    expect(filet(input).pixels).toEqual(input.pixels);
  });

  it.each([[0, 0], [45, 0], [185, white], [255, white]])(
    'не превращает равномерный фон %i и слабые колебания в рябь', (base, expected) => {
      const solid = raster(32, 32, () => gray(base));
      const noise = raster(32, 32, (x, y) => gray(Math.min(255, base + (x * 3 + y) % 5)));
      expect(filet(solid).colors).toEqual([expected]);
      expect(filet(noise).colors).toEqual([expected]);
    },
  );

  it('белые поля не подавляют детали тёмного кадра', () => {
    const input = raster(40, 20, (x) => gray(x < 20 ? 20 : 52));
    const base = filet(input, 20, 10);
    const padded = filet(input, 20, 40);
    expect(base.colors).toEqual([0, white]);
    expect(padded.pixels.subarray(15 * 20 * 3, 25 * 20 * 3)).toEqual(base.pixels);
    expect(padded.pixels.subarray(0, 15 * 20 * 3).every((byte) => byte === 255)).toBe(true);
    expect(padded.pixels.subarray(25 * 20 * 3).every((byte) => byte === 255)).toBe(true);
  });

  it('учитывает доли исходного изображения и белого поля на границе', () => {
    const input = raster(40, 20, () => 0);
    const result = filet(input, 10, 10);
    expect(pixel(result.pixels, 10, 0, 1)).toBe(white);
    expect(pixel(result.pixels, 10, 0, 2)).toBe(0); // Половина клетки, Y = 127,5.
    expect(pixel(result.pixels, 10, 0, 7)).toBe(0);
    expect(pixel(result.pixels, 10, 0, 8)).toBe(white);
    expect(filet(raster(2500, 10, () => 0), 10, 10).colors).toEqual([0, white]);
  });

  it.each(['intarsia', 'filet'] as const)('не теряет тонкое изображение и не закрашивает поля (%s)', (method) => {
    for (const vertical of [true, false]) {
      for (const size of [10, 11]) {
        const source = raster(vertical ? 10 : 1000, vertical ? 1000 : 10,
          (x, y) => (vertical ? y : x) < 500 ? 0 : white);
        const g = buildGrid(source, { res_width: size, res_height: size, method_knitting: method });
        const result = colorGrid(source, g, method);
        expect(g.hasInterior).toBe(false);
        expect(result.colors).toEqual([0, white]);
        const center = Math.floor(size / 2);
        expect(pixel(result.pixels, size, vertical ? center : 0, vertical ? 0 : center)).toBe(0);
        expect(pixel(result.pixels, size, vertical ? center : size - 1, vertical ? size - 1 : center)).toBe(white);
        expect(pixel(result.pixels, size, 0, 0)).toBe(white);
        expect(pixel(result.pixels, size, size - 1, size - 1)).toBe(white);
      }
    }
  });

  it('выделяет полупрозрачный штрих, полностью прозрачные области остаются белыми', async () => {
    const rgba = Buffer.alloc(16 * 16 * 4);
    for (let y = 0; y < 16; y++) rgba[(y * 16 + 8) * 4 + 3] = 36;
    const bytes = await sharp(rgba, { raw: { width: 16, height: 16, channels: 4 } }).png().toBuffer();
    const result = await generatePattern(bytes, 'alpha.png', {
      method_knitting: 'filet', res_width: 16, res_height: 16,
    });
    const pixels = await sharp(result.preview).raw().toBuffer();
    expect(pixels).toEqual(raster(16, 16, (x) => x === 8 ? 0 : white).pixels);
  });

  it('возвращает одинаковые ЧБ-клетки в предпросмотре и PNG при повторном построении', async () => {
    const input = raster(160, 100, (x, y) => gray(143 + (x * y + 3 * x + y) % 108));
    const bytes = await png(input);
    const parameters = { method_knitting: 'filet', res_width: 63, res_height: 51 } as const;
    const a = await generatePattern(bytes, 'tones.png', parameters);
    const b = await generatePattern(bytes, 'tones.png', parameters);
    expect(a).toMatchObject({
      algorithmVersion: '5', width: 63, height: 91, legendHeight: 40,
      legend: ['#000000', '#FFFFFF'],
    });
    const cells = await sharp(a.preview).raw().toBuffer();
    const download = await sharp(a.png).raw().toBuffer();
    expect(cells.length).toBe(63 * 51 * 3);
    for (let i = 0; i < cells.length; i += 3) expect([0, white]).toContain(cells.readUIntBE(i, 3));
    expect(download.subarray(0, cells.length).equals(cells)).toBe(true);
    expect(a.png.equals(b.png)).toBe(true);
    expect(a.preview.equals(b.preview)).toBe(true);
  });

  it('строит двухцветную схему максимального размера с легендой', async () => {
    const bytes = await png(raster(10, 10, (x) => x < 5 ? 0x282828 : 0x555555));
    const result = await generatePattern(bytes, 'max.png', {
      method_knitting: 'filet', res_width: 2500, res_height: 2500,
    });
    expect(result).toMatchObject({ width: 2500, height: 2540, legend: ['#000000', '#FFFFFF'] });
    expect(result.size).toBeLessThan(35_000_000);
  }, 30_000);
});

describe('Адаптивная палитра интарсии', () => {
  it('оставляет без изменений растр с 32 исходными цветами', () => {
    const input = raster(32, 10, (x) => x * 0x080101);
    const before = Buffer.from(input.pixels);
    const result = reducePalette(input.pixels);
    expect(result.pixels.equals(before)).toBe(true);
    expect(result.colors).toHaveLength(MAX_INTARSIA_COLORS);
  });
  it('сокращает множество оттенков, сохраняет чёрный, белый и использует только исходные цвета', () => {
    const input = raster(128, 128, (x, y) => {
      if (x === 0) return 0;
      if (x === 127) return 0xffffff;
      return (x * 2 << 16) | (y * 2 << 8) | ((x * 19 + y * 7) % 256);
    });
    const a = reducePalette(Buffer.from(input.pixels));
    const b = reducePalette(Buffer.from(input.pixels));
    expect(a.colors.length).toBeLessThanOrEqual(MAX_INTARSIA_COLORS);
    expect(a.colors.length).toBeGreaterThan(20);
    expect(a.colors).toEqual(b.colors);
    expect(a.pixels.equals(b.pixels)).toBe(true);
    expect(pixel(a.pixels, 128, 0, 64)).toBe(0);
    expect(pixel(a.pixels, 128, 127, 64)).toBe(0xffffff);
    const original = new Set<number>();
    const used = new Set<number>();
    for (let i = 0; i < input.pixels.length; i += 3) {
      original.add(input.pixels.readUIntBE(i, 3));
      used.add(a.pixels.readUIntBE(i, 3));
    }
    expect(a.colors.every((color) => original.has(color))).toBe(true);
    expect(a.colors).toEqual([...used].sort((a, b) => a - b));
  });
  it('сопоставляет точный цвет клетки с ближайшим цветом итоговой палитры', () => {
    const source = raster(64, 32, (x, y) => ((x * 4) << 16) | ((y * 8) << 8) | ((x + 2 * y) % 256));
    const result = reducePalette(Buffer.from(source.pixels));
    let mismatches = 0;
    for (let i = 0; i < source.pixels.length; i += 3) {
      const rgb = source.pixels.readUIntBE(i, 3);
      const distance = colorDistance(rgb, result.pixels.readUIntBE(i, 3));
      if (result.colors.some((candidate) => colorDistance(rgb, candidate) < distance)) mismatches++;
    }
    expect(mismatches).toBe(0);
  });
  it('не теряет поворот JPEG из EXIF при расчёте пропорций и цветных областей', async () => {
    const image = raster(40, 20, (x) => x < 20 ? 0xef1010 : 0x1020eb);
    const jpeg = await sharp(image.pixels, { raw: { width: 40, height: 20, channels: 3 } })
      .jpeg({ quality: 98 }).withMetadata({ orientation: 6 }).toBuffer();
    const result = await generatePattern(jpeg, 'turned.jpg', { ...params, res_height: 20 });
    const pixels = await sharp(result.preview).raw().toBuffer();
    expect(pixels[0]).toBeGreaterThan(220);
    expect(pixels[2]).toBeLessThan(45);
    expect(pixels.at(-1)).toBeGreaterThan(215);
    expect(pixels.at(-3)).toBeLessThan(45);
    expect(result.legend).not.toContain('#FFFFFF');
  });
  it('сохраняет белые поля при сокращении палитры', () => {
    const input = raster(20, 100, (x, y) => (x * 12 << 16) | (y * 2 << 8) | ((x + y) % 256));
    const grid = buildGrid(input, { ...params, res_width: 100, res_height: 100 });
    const result = colorGrid(input, grid, 'intarsia');
    expect(result.colors.length).toBeLessThanOrEqual(MAX_INTARSIA_COLORS);
    expect(pixel(result.pixels, 100, 0, 50)).toBe(0xffffff);
    expect(pixel(result.pixels, 100, 99, 50)).toBe(0xffffff);
    expect(pixel(result.pixels, 100, 50, 50)).not.toBe(0xffffff);
  });
  it('формирует PNG с полной легендой при минимальной ширине и множестве оттенков', async () => {
    const input = raster(10, 100, (x, y) => (x * 25 << 16) | (y * 2 << 8) | ((x * 17 + y * 3) % 256));
    const bytes = await png(input);
    const result = await generatePattern(bytes, 'tones.png', { ...params, res_height: 100 });
    expect(result.algorithmVersion).toBe('5');
    expect(result.legend.length).toBeLessThanOrEqual(MAX_INTARSIA_COLORS);
    expect(result.legend.length).toBeGreaterThan(2);
    expect(result.legendHeight).toBeGreaterThanOrEqual(40);
    expect(result.legendHeight).toBeLessThanOrEqual(600);
    expect(result.height).toBe(100 + result.legendHeight);
    const rasterBytes = await sharp(result.preview).raw().toBuffer();
    const colors = new Set<string>();
    for (let i = 0; i < rasterBytes.length; i += 3) {
      colors.add('#' + rasterBytes.subarray(i, i + 3).toString('hex').toUpperCase());
    }
    expect([...colors].sort()).toEqual(result.legend);
    expect(await sharp(result.png).metadata()).toMatchObject({ width: 10, height: result.height });
  });
  it('умеет обрабатывать JPEG со множеством оттенков при обычном размере схемы', async () => {
    const input = raster(160, 160, (x, y) => (Math.floor(x * 1.5) << 16) | (Math.floor(y * 1.5) << 8) | ((x + y) % 256));
    const jpeg = await sharp(input.pixels, { raw: { width: 160, height: 160, channels: 3 } }).jpeg().toBuffer();
    const result = await generatePattern(jpeg, 'photo.jpg', { ...params, res_width: 36, res_height: 40 });
    expect(result.legend.length).toBeLessThanOrEqual(MAX_INTARSIA_COLORS);
    expect(result.legend.length).toBeGreaterThan(8);
    expect(await sharp(result.preview).metadata()).toMatchObject({ width: 36, height: 40 });
    expect((await generatePattern(jpeg, 'photo.jpg', { ...params, res_width: 36, res_height: 40 })).png.equals(result.png)).toBe(true);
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

describe('IMGF_016 — проверка готового PNG и предпросмотра', () => {
  it('обнаруживает неверное имя, палитру, геометрию, подмену легенды и предпросмотра', async () => {
    const input = raster(10, 10, (x) => x < 5 ? 0xfa135e : 0);
    const result = await generatePattern(await png(input), 'Нить.png', params);
    const grid = buildGrid(input, params);
    const check = (change: Partial<typeof result>) =>
      verifyResult({ ...result, ...change }, 'Нить.png', input, params, grid, input.pixels);
    const damaged = await sharp(result.png).raw().toBuffer();
    damaged[damaged.length - 1] ^= 1;
    const fake = await png({ width: result.width, height: result.height, pixels: damaged });
    for (const change of [
      { filename: 'abc.png' }, { legend: ['#000000'] }, { width: 11 }, { preview: result.png },
      { png: result.png.subarray(0, -12), size: result.png.length - 12 },
      { png: fake, size: fake.length }, { preview: Buffer.from('broken') },
    ]) await expect(check(change)).rejects.toMatchObject({ code: 'OUTIMAGE_004' });
    await expect(check({ png: Buffer.alloc(0) })).rejects.toMatchObject({ code: 'OUTIMAGE_002' });
    await expect(check({ png: Buffer.alloc(35_000_000) })).rejects.toMatchObject({
      code: 'OUTIMAGE_002', message: expect.stringContaining('Уменьшите размеры схемы'),
    });
    const mono = { ...params, method_knitting: 'filet' } as const;
    await expect(verifyResult(result, 'Нить.png', input, mono, grid, input.pixels))
      .rejects.toMatchObject({ code: 'OUTIMAGE_004' });
    const other = raster(10, 10, () => 0x123456);
    await expect(verifyResult(result, 'Нить.png', other, params, grid, input.pixels))
      .rejects.toMatchObject({ code: 'OUTIMAGE_004' });
  });
});
