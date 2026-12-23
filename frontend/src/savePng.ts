import { api, ApiError } from './api';
import { exportFilename, exportPng, type ExportOptions } from './exportPng';
import type { ChartInfo } from './types';

interface SaveWindow extends Window {
  showSaveFilePicker?: (options: {
    suggestedName: string;
    types: { description: string; accept: Record<string, string[]> }[];
  }) => Promise<FileSystemFileHandle>;
}

export function supportsPicker(): boolean {
  return typeof (window as SaveWindow).showSaveFilePicker === 'function';
}

function browserDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

// The server supplies the protected PNG before the dialog opens. Request the
// destination directly in the click handler, while user activation is available.
export async function savePng(
  original: Blob,
  chart: ChartInfo & { id: string; filename: string },
  options: ExportOptions,
  chooseLocation: boolean,
  signal?: AbortSignal,
): Promise<string> {
  const filename = exportFilename(chart.filename, options);
  let handle: FileSystemFileHandle | undefined;
  const host = window as SaveWindow;
  if (chooseLocation && host.showSaveFilePicker) {
    try {
      handle = await host.showSaveFilePicker({
        suggestedName: filename,
        types: [{ description: 'Схема вязания PNG', accept: { 'image/png': ['.png'] } }],
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return 'Сохранение отменено.';
      throw new ApiError(422, 'FILE_PICKER',
        'Не удалось открыть окно сохранения. Повторите скачивание и снимите флажок выбора папки.');
    }
  }

  // The session or its owner may have changed while the dialog was open.
  signal?.throwIfAborted();
  await api.historyEntry(chart.id, signal);
  const result = await exportPng(original, chart, options);
  signal?.throwIfAborted();
  if (!handle) {
    browserDownload(result, filename);
    return 'Файл передан браузеру для сохранения.';
  }
  let stream: FileSystemWritableFileStream | undefined;
  try {
    stream = await handle.createWritable();
    await stream.write(result);
    signal?.throwIfAborted();
    await stream.close();
    return 'Файл PNG сохранён.';
  } catch {
    await stream?.abort().catch(() => undefined);
    throw new ApiError(422, 'FILE_WRITE',
      'Не удалось записать PNG. Проверьте свободное место и доступ к папке или выберите другую папку.');
  }
}
