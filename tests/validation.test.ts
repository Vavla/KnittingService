import { describe, expect, it } from 'vitest';
import { crc32 } from 'node:zlib';
import sharp from 'sharp';
import { credentials } from '../backend/src/auth/validation.js';
import {
  correctFilename,
  decodeImage,
  MAX_INPUT_BYTES,
  outputFilename,
  validateFilename,
  validateParameters,
} from '../backend/src/images/validation.js';

const valid = { login: 'UserName123@', password: 'ValidPass1@' };

describe('INUSER_001–INUSER_006', () => {
  it('принимает все разрешённые символы, сохраняет регистр', () => {
    expect(credentials({ login: 'Abc123@#_&%$*', password: 'Abc123@#_&%$*' })).toEqual({
      login: 'Abc123@#_&%$*',
      password: 'Abc123@#_&%$*',
    });
  });
  it.each([
    ['login', 'short', 'INUSER_001'],
    ['login', 'Пользователь', 'INUSER_001'],
    ['login', 'UserName123\n', 'INUSER_001'],
    ['login', 'UserName 123', 'INUSER_001'],
    ['password', 'Ab1@', 'INUSER_002'],
    ['password', 'ValidPass1@\n', 'INUSER_002'],
    ['password', 'LongPassword@', 'INUSER_003'],
    ['password', 'LONGPASSWORD1@', 'INUSER_004'],
    ['password', 'longpassword1@', 'INUSER_005'],
    ['password', 'LongPassword1', 'INUSER_006'],
  ])('отклоняет %s со значением %s (%s)', (field, value, code) => {
    expect(() => credentials({ ...valid, [field]: value })).toThrow(
      expect.objectContaining({ code }),
    );
  });
});

describe('INIMAGE_001–INIMAGE_005, OUTIMAGE_010', () => {
  it.each(['файл-1.PNG', 'Image_2.jpg', 'АБВ123.JPEG', `${'a'.repeat(30)}.png`])(
    'принимает %s',
    (filename) => {
      expect(validateFilename(filename)).toMatch(/png|jpg|jpeg/);
    },
  );
  it.each([
    'a.gif',
    'a.webp',
    'a.png.exe',
    'wrong name.png',
    '../a.png',
    'a.png\n',
    'name.with.dot.png',
    'a'.repeat(31) + '.jpg',
    'ё.png',
  ])('отклоняет %s', (filename) => {
    expect(() => validateFilename(filename)).toThrow();
  });
  it('восстанавливает UTF-8 имени multipart и формирует имя результата', () => {
    const name = 'Рисунок-01.PNG';
    expect(correctFilename(Buffer.from(name).toString('latin1'))).toBe(name);
    expect(outputFilename(name)).toBe('Рисунок-01_схема.png');
  });
  it.each(['Ёлка.png', 'мёд.jpg'])('соблюдает явные диапазоны А–Я и а–я для %s', (filename) => {
    expect(() => validateFilename(filename)).toThrow(/кроме Ё и ё/);
  });
  it('проверяет реальные форматы PNG и JPEG независимо от регистра', async () => {
    const img = sharp({ create: { width: 12, height: 10, channels: 3, background: '#245678' } });
    const png = await img.clone().png().toBuffer();
    const jpeg = await img.jpeg().toBuffer();
    expect((await decodeImage(png, 'test.PNG')).info).toMatchObject({
      width: 12,
      height: 10,
      extension: 'png',
    });
    expect((await decodeImage(jpeg, 'test.JPEG')).info.extension).toBe('jpeg');
    await expect(decodeImage(png, 'test.jpg')).rejects.toMatchObject({ code: 'INIMAGE_005' });
    await expect(
      decodeImage(png.subarray(0, Math.floor(png.length / 2)), 'test.png'),
    ).rejects.toMatchObject({ code: 'INIMAGE_005' });
  });
  it('отклоняет PNG без IEND или с нарушенной контрольной суммой даже при целых пикселях', async () => {
    const bytes = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#123' } })
      .png().toBuffer();
    for (const count of [1, 12]) {
      await expect(decodeImage(bytes.subarray(0, -count), 'Кот.png'))
        .rejects.toMatchObject({ code: 'INIMAGE_005' });
    }
    bytes[bytes.length - 1] ^= 1;
    await expect(decodeImage(bytes, 'Кот.png')).rejects.toMatchObject({ code: 'INIMAGE_005' });
  });
  it('принимает корректный PNG на один байт меньше предела', async () => {
    const image = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#456' } })
      .png().toBuffer();
    // Insert valid private ancillary chunks before IEND, without changing the raster.
    let remaining = MAX_INPUT_BYTES - 1 - image.length;
    const chunks = [image.subarray(0, -12)];
    while (remaining > 0) {
      const chunk = Buffer.alloc(Math.min(remaining, 1_000_000));
      chunk.writeUInt32BE(chunk.length - 12, 0);
      chunk.write('paDd', 4, 'ascii');
      chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
      chunks.push(chunk);
      remaining -= chunk.length;
    }
    const bytes = Buffer.concat([...chunks, image.subarray(-12)]);
    expect((await decodeImage(bytes, 'Край.png')).info.size).toBe(19_999_999);
  });
  it('отклоняет пустой файл и файл ровно 20 000 000 байт', async () => {
    for (const bytes of [Buffer.alloc(0), Buffer.alloc(MAX_INPUT_BYTES)])
      await expect(decodeImage(bytes, 'test.png')).rejects.toMatchObject({ code: 'INIMAGE_002' });
  });
  it('отклоняет меньшую сторону 9 пикселей', async () => {
    const bytes = await sharp({
      create: { width: 9, height: 10, channels: 3, background: '#FF0000' },
    })
      .png()
      .toBuffer();
    await expect(decodeImage(bytes, 'test.png')).rejects.toMatchObject({ code: 'INIMAGE_003' });
  });
  it('отклоняет поддельный формат', async () => {
    const bytes = await sharp({
      create: { width: 10, height: 10, channels: 3, background: '#FF0000' },
    })
      .webp()
      .toBuffer();
    await expect(decodeImage(bytes, 'test.png')).rejects.toMatchObject({ code: 'INIMAGE_005' });
  });
});

describe('INPARAM_001–INPARAM_004', () => {
  it('принимает обе допустимые границы и техники', () => {
    expect(
      validateParameters({ res_width: 10, res_height: 2500, method_knitting: 'filet' }),
    ).toEqual({ res_width: 10, res_height: 2500, method_knitting: 'filet' });
    expect(
      validateParameters({ res_width: 2500, res_height: 10, method_knitting: 'intarsia' })
        .res_width,
    ).toBe(2500);
  });
  it.each([9, 2501, 10.5, '10', null, Infinity, NaN])('отклоняет размер %s', (value) => {
    expect(() =>
      validateParameters({ res_width: value, res_height: 10, method_knitting: 'intarsia' }),
    ).toThrow(expect.objectContaining({ code: 'INPARAM_001' }));
  });
  it('отклоняет третью технику', () =>
    expect(() =>
      validateParameters({ res_width: 10, res_height: 10, method_knitting: 'other' }),
    ).toThrow(expect.objectContaining({ code: 'INPARAM_002' })));
});
