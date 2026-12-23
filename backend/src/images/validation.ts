import sharp from 'sharp';
import { crc32 } from 'node:zlib';
import { ApiError, invalid } from '../errors.js';

export const MAX_INPUT_BYTES = 20_000_000;
export const MAX_OUTPUT_BYTES = 35_000_000;
// Bound the uncompressed RGB buffer separately from the input file size.
const DECODE_PIXEL_BUDGET = 320_000_000;
export const MIN_CELLS = 10;
export const MAX_CELLS = 2500;
export type KnittingMethod = 'intarsia' | 'filet';
export interface Parameters {
  res_width: number;
  res_height: number;
  method_knitting: KnittingMethod;
}
export interface ImageInfo {
  filename: string;
  extension: 'png' | 'jpg' | 'jpeg';
  width: number;
  height: number;
  size: number;
}
export interface DecodedImage {
  width: number;
  height: number;
  pixels: Buffer;
}

// Browser multipart filenames arrive in UTF-8; Busboy's default decoding is Latin-1.
export function correctFilename(name: string): string {
  if ([...name].every((char) => char.charCodeAt(0) <= 255)) {
    const bytes = Buffer.from(name, 'latin1');
    const decoded = bytes.toString('utf8');
    if (Buffer.from(decoded, 'utf8').equals(bytes)) return decoded;
  }
  return name;
}

export function validateFilename(filename: string): ImageInfo['extension'] {
  const match = /^(.+)\.(jpeg|jpg|png)$/i.exec(filename);
  if (!match || match[0] !== filename)
    invalid('INIMAGE_001', 'Допускаются только файлы JPEG, JPG и PNG.');
  if (match[1].length > 30 || /[^A-Za-zА-Яа-я0-9_-]/u.test(match[1])) {
    invalid(
      'INIMAGE_004',
      'Имя файла без расширения должно содержать от 1 до 30 символов. Допустимы латинские и русские буквы (кроме Ё и ё), цифры, _ и -.',
    );
  }
  return match[2].toLowerCase() as ImageInfo['extension'];
}

export function validateParameters(body: unknown): Parameters {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    invalid('INPARAM_001', 'Укажите ширину и высоту схемы от 10 до 2500 клеток.');
  }
  const { res_width, res_height, method_knitting } = body as Record<string, unknown>;
  if (
    typeof res_width !== 'number' ||
    typeof res_height !== 'number' ||
    !Number.isInteger(res_width) ||
    !Number.isInteger(res_height) ||
    res_width < MIN_CELLS ||
    res_width > MAX_CELLS ||
    res_height < MIN_CELLS ||
    res_height > MAX_CELLS
  ) {
    invalid(
      'INPARAM_001',
      'Ширина и высота схемы должны быть целыми числами от 10 до 2500 клеток.',
    );
  }
  if (method_knitting !== 'intarsia' && method_knitting !== 'filet') {
    invalid('INPARAM_002', 'Выберите интарсию или филейное вязание.');
  }
  return { res_width, res_height, method_knitting };
}

// Some decoders return the complete raster even if the last chunk was lost.
export function completePng(bytes: Buffer): boolean {
  if (!bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return false;
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(offset);
    const end = offset + 8 + length;
    if (end + 4 > bytes.length ||
        crc32(bytes.subarray(offset + 4, end)) !== bytes.readUInt32BE(end)) return false;
    if (bytes.readUInt32BE(offset + 4) === 0x49454e44) return length === 0 && end + 4 === bytes.length;
    offset = end + 4;
  }
  return false;
}

export async function decodeImage(
  bytes: Buffer,
  filename: string,
): Promise<{ info: ImageInfo; decoded: DecodedImage }> {
  const extension = validateFilename(filename);
  if (bytes.length === 0 || bytes.length >= MAX_INPUT_BYTES) {
    throw new ApiError(
      413,
      'INIMAGE_002',
      'Файл должен быть непустым и иметь размер менее 20 000 000 байт.',
    );
  }
  try {
    const image = sharp(bytes, { failOn: 'warning', limitInputPixels: DECODE_PIXEL_BUDGET });
    const metadata = await image.metadata();
    const format = extension === 'png' ? 'png' : 'jpeg';
    if (metadata.format !== format) {
      invalid('INIMAGE_005', 'Содержимое файла должно соответствовать расширению JPEG или PNG.');
    }
    if (format === 'png' && !completePng(bytes)) {
      invalid('INIMAGE_005', 'Файл PNG повреждён или загружен не полностью.');
    }
    if ((metadata.width ?? 0) < 10 || (metadata.height ?? 0) < 10) {
      invalid(
        'INIMAGE_003',
        'Меньшая сторона исходного изображения должна быть не менее 10 пикселей.',
      );
    }
    // Decode the entire image, orient it using EXIF, and composite alpha over white.
    const { data, info } = await image
      .autoOrient()
      .flatten({ background: '#FFFFFF' })
      .toColourspace('srgb')
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    if (info.channels !== 3) invalid('INIMAGE_005', 'Не удалось преобразовать изображение в RGB.');
    return {
      info: { filename, extension, width: info.width, height: info.height, size: bytes.length },
      decoded: { width: info.width, height: info.height, pixels: data },
    };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error instanceof Error && /pixel limit/i.test(error.message)) {
      throw new ApiError(
        422,
        'IMAGE_RESOURCES',
        'Для обработки доступно до 320 миллионов пикселей. Уменьшите разрешение исходного изображения.',
      );
    }
    invalid(
      'INIMAGE_005',
      'Изображение повреждено или не может быть полностью декодировано как JPEG либо PNG.',
    );
  }
}

export function outputFilename(name: string): string {
  return `${name.slice(0, name.lastIndexOf('.'))}_схема.png`;
}
