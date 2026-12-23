import { useEffect, useRef, useState } from 'react';
import type { ChartInfo } from '../types';
import {
  exactLayout, exportLayout, maxExportCellSize, sizeIssue, validExportSize, MAX_SIDE,
  type ExportOptions,
} from '../exportPng';
import { Icon } from './Icon';
import { supportsPicker } from '../savePng';

interface ExportDialogProps {
  chart: ChartInfo;
  legendHeight: number;
  onClose: () => void;
  onConfirm: (options: ExportOptions, chooseLocation: boolean) => void;
}

export function ExportDialog({ chart, legendHeight, onClose, onConfirm }: ExportDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const maximum = maxExportCellSize(chart);
  const [format, setFormat] = useState<ExportOptions['format']>('original');
  const [chooseLocation, setChooseLocation] = useState(supportsPicker);
  const [size, setSize] = useState(String(Math.min(16, maximum)));
  const initial = exportLayout(chart, Math.min(16, maximum));
  const [width, setWidth] = useState(String(initial.width));
  const [height, setHeight] = useState(String(initial.height));
  const options: ExportOptions = format === 'original'
    ? { format }
    : format === 'custom'
      ? { format, width: Number(width), height: Number(height) }
      : { format, cellSize: Number(size) };
  const issue = options.format === 'custom'
    ? sizeIssue(chart, options.width, options.height)
    : options.format === 'grid' && !validExportSize(chart, options.cellSize)
      ? `Укажите целое число от 2 до ${maximum}.` : null;
  const dimensions = options.format === 'original'
    ? { width: chart.res_width, height: chart.res_height + legendHeight, cellSize: 1 }
    : options.format === 'custom'
      ? exactLayout(chart, options.width, options.height)
      : issue ? null : exportLayout(chart, options.cellSize);
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  return (
    <dialog className="auth-dialog export-dialog" ref={dialog} aria-labelledby="export-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <div className="dialog-top">
        <h2 id="export-title">Скачать схему</h2>
        <button type="button" className="icon-button close-dialog" aria-label="Закрыть" onClick={onClose}>
          <Icon name="close" size={24} />
        </button>
      </div>
      <p className="dialog-description">{chart.res_width} × {chart.res_height} клеток. Цвета и число клеток сохранятся.</p>
      <form className="auth-form export-form" noValidate onSubmit={(event) => {
        event.preventDefault();
        if (dimensions && !issue) onConfirm(options, chooseLocation);
      }}>
        <label className="field">
          <span>Вариант PNG</span>
          <select id="export-format" value={format}
            onChange={(event) => setFormat(event.target.value as ExportOptions['format'])}>
            <option value="original">Оригинал без линий сетки</option>
            <option value="grid" disabled={!maximum}>Сетка по размеру клетки</option>
            <option value="custom">Сетка по размеру PNG</option>
          </select>
        </label>
        {format === 'grid' && <>
          <label className="field">
            <span>Размер клетки, пикселей</span>
            <input id="export-cell-size" type="number" min={2} max={maximum} step={1} value={size}
              onChange={(event) => setSize(event.target.value)} required />
          </label>
          <p className="field-hint">От 2 до {maximum} px. В файл войдут сетка, координаты и легенда.</p>
        </>}
        {format === 'custom' && <>
          <div className="dimensions">
            <label className="field">
              <span>Ширина PNG, px</span>
              <input id="export-width" type="number" min={360} max={MAX_SIDE} step={1} value={width}
                onChange={(event) => setWidth(event.target.value)} required />
            </label>
            <label className="field">
              <span>Высота PNG, px</span>
              <input id="export-height" type="number" min={1} max={MAX_SIDE} step={1} value={height}
                onChange={(event) => setHeight(event.target.value)} required />
            </label>
          </div>
          <p className="field-hint">Размер включает поля и легенду. Клетки останутся квадратными.</p>
        </>}
        {format === 'original' && (
          <p className="field-hint">Один пиксель на клетку. Для печати с линиями и крупной легендой выберите вариант с сеткой.</p>
        )}
        <div className="export-size" aria-live="polite">
          {issue || !dimensions ? <p className="error-text" role="alert">{issue}</p> : <>
            <span>Размер итогового PNG</span>
            <strong id="export-dimensions">{dimensions.width} × {dimensions.height} px</strong>
            {format === 'custom' && <span>Размер клетки {dimensions.cellSize} × {dimensions.cellSize} px</span>}
          </>}
        </div>
        {supportsPicker() ? (
          <label className="choose-folder">
            <input id="choose-folder" type="checkbox" checked={chooseLocation}
              onChange={(event) => setChooseLocation(event.target.checked)} />
            Выбрать папку для сохранения
          </label>
        ) : <p className="field-hint">Место сохранения определяется настройками браузера.</p>}
        <button id="confirm-export" className="button button-primary" type="submit" disabled={!!issue || !dimensions}>
          <Icon name="download" /> Скачать PNG
        </button>
      </form>
    </dialog>
  );
}
