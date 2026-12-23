import { useRef, type FormEvent } from 'react';
import type { GeneratedPattern, KnittingMethod, SourceImage } from '../types';
import { MAX_CELLS, MIN_CELLS, photoDimensions, schemeDimensions, techniqueName } from '../utils';
import { useObjectUrl } from '../useObjectUrl';
import { GridMark, Icon } from './Icon';
import { Legend } from './Legend';
import { PatternCanvas } from './PatternCanvas';

interface ConstructorProps {
  source: SourceImage | null;
  pattern: GeneratedPattern | null;
  width: string;
  height: string;
  method: KnittingMethod;
  ready: boolean;
  busy: boolean;
  operation: string | null;
  status: string;
  error: string;
  onWidth: (value: string) => void;
  onHeight: (value: string) => void;
  onMethod: (value: KnittingMethod) => void;
  onUpload: (file: File) => void;
  onGenerate: () => void;
  onDownload: () => void;
  onRetryPreview: () => void;
  onRetrySave: () => void;
  onRetry: () => void;
}

export function Constructor({
  source,
  pattern,
  width,
  height,
  method,
  ready,
  busy,
  operation,
  status,
  error,
  onWidth,
  onHeight,
  onMethod,
  onUpload,
  onGenerate,
  onDownload,
  onRetryPreview,
  onRetrySave,
  onRetry,
}: ConstructorProps) {
  const fileInput = useRef<HTMLInputElement>(null);
  const sourceUrl = useObjectUrl(source?.file);
  const chartUrl = useObjectUrl(pattern?.preview);
  const disabled = !ready || busy;
  const parametersDisabled = disabled || !source;
  const suggestion = source && photoDimensions(source.info.width, source.info.height);
  const veryThin = source && Math.min(
    Number(width) * source.info.height / source.info.width,
    Number(height) * source.info.width / source.info.height,
  ) < 1;
  const modified = pattern && (pattern.info.res_width !== Number(width) ||
    pattern.info.res_height !== Number(height) || pattern.info.method_knitting !== method);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onGenerate();
  };

  return (
    <>
      <div className="page-heading">
        <h1>Конструктор схем</h1>
        <p>Загрузите изображение и превратите его в схему для вязания.</p>
      </div>
      <div className="constructor-layout">
        <section className="panel settings-panel" aria-label="Параметры построения">
          <h2>Исходное изображение</h2>
          <input
            ref={fileInput}
            className="sr-only"
            id="file"
            type="file"
            accept=".png,.jpg,.jpeg,image/png,image/jpeg"
            disabled={disabled}
            tabIndex={-1}
            aria-label="Исходное изображение"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) onUpload(file);
            }}
          />
          <div className="source-box">
            {source && sourceUrl ? (
              <div className="source-image-box">
                <img id="source-preview" src={sourceUrl} alt="Исходное изображение" />
              </div>
            ) : (
              <div className="source-empty">
                <Icon name="upload" size={40} />
                <strong>Выберите изображение</strong>
                <button
                  className="button button-secondary"
                  id="choose-file"
                  type="button"
                  disabled={disabled}
                  onClick={() => fileInput.current?.click()}
                >
                  Выбрать файл
                </button>
              </div>
            )}
          </div>
          <div className="file-information">
            {source ? (
              <>
                <div className="file-name">
                  <strong title={source.info.filename}>{source.info.filename}</strong>
                  <span>
                    {source.info.width} × {source.info.height} px
                  </span>
                </div>
                <button
                  className="button button-secondary replace-file"
                  type="button"
                  disabled={disabled}
                  onClick={() => fileInput.current?.click()}
                >
                  <Icon name="upload" />
                  Заменить
                </button>
              </>
            ) : (
              <span className="muted">Файл не выбран</span>
            )}
          </div>
          <p className="field-hint">JPEG или PNG, менее 20 МБ</p>
          <hr />
          <h2>Параметры схемы</h2>
          <form className="parameter-form" onSubmit={submit} noValidate>
            <label className="field">
              <span>Техника вязания</span>
              <select
                id="technique"
                value={method}
                disabled={parametersDisabled}
                onChange={(event) => onMethod(event.target.value as KnittingMethod)}
              >
                <option value="intarsia">Интарсия</option>
                <option value="filet">Филейное вязание</option>
              </select>
            </label>
            {method === 'intarsia' && (
              <p className="field-hint">До 32 цветов. Близкие оттенки объединяются автоматически.</p>
            )}
            <div className="dimensions">
              <label className="field">
                <span>Ширина, клеток</span>
                <input
                  id="width"
                  type="number"
                  min={MIN_CELLS}
                  max={MAX_CELLS}
                  step={1}
                  value={width}
                  disabled={parametersDisabled}
                  onChange={(event) => onWidth(event.target.value)}
                  required
                />
              </label>
              <label className="field">
                <span>Высота, клеток</span>
                <input
                  id="height"
                  type="number"
                  min={MIN_CELLS}
                  max={MAX_CELLS}
                  step={1}
                  value={height}
                  disabled={parametersDisabled}
                  onChange={(event) => onHeight(event.target.value)}
                  required
                />
              </label>
            </div>
            <p className="field-hint">От 10 до 2500 клеток</p>
            {veryThin && Number(width) >= MIN_CELLS && Number(height) >= MIN_CELLS && (
              <p className="stale-preview" role="status">
                После вписывания узкая сторона займёт меньше клетки. Для сохранения деталей
                увеличьте {source.info.width > source.info.height ? 'ширину' : 'высоту'} схемы.
              </p>
            )}
            {suggestion && (
              <button type="button" className="photo-size" id="photo-size"
                disabled={parametersDisabled || (Number(width) === suggestion.width && Number(height) === suggestion.height)}
                onClick={() => {
                  onWidth(String(suggestion.width));
                  onHeight(String(suggestion.height));
                }}>
                <Icon name="fit" size={16} />
                По фото · {suggestion.width} × {suggestion.height}
              </button>
            )}
            <button
              id="generate"
              className="button button-primary build-button"
              type="submit"
              disabled={parametersDisabled}
            >
              <Icon name="spark" />
              {operation === 'generate' ? 'Построение схемы…' : 'Построить схему'}
            </button>
          </form>
          <div className="feedback">
            <p id="status" className="status-text" role="status" aria-live="polite">
              {status}
            </p>
            {error && (
              <p id="error" className="error-text" role="alert">
                {error}
              </p>
            )}
            {pattern?.saveFailed && (
              <button className="button button-secondary retry-button" type="button"
                disabled={disabled} onClick={onRetrySave}>
                <Icon name="refresh" />Повторить сохранение
              </button>
            )}
            {!ready && !busy && (
              <button
                type="button"
                className="button button-secondary retry-button"
                onClick={onRetry}
              >
                <Icon name="refresh" />
                Повторить подключение
              </button>
            )}
          </div>
        </section>

        <section className="panel result-panel" aria-label="Предпросмотр">
          <div className="result-heading">
            <div>
              <h2>Предпросмотр</h2>
              <p className="result-description" id="result-info">
                {pattern
                  ? `${schemeDimensions(pattern.info.res_width, pattern.info.res_height)} · ${techniqueName(pattern.info.method_knitting)}`
                  : 'Загрузите изображение и задайте параметры схемы.'}
              </p>
              {modified && <p className="stale-preview" role="status">
                Параметры изменены. Постройте схему заново, чтобы обновить результат.
              </p>}
            </div>
            <button
              id="download"
              type="button"
              className="button button-secondary download-button"
              disabled={disabled || !pattern}
              onClick={onDownload}
            >
              <Icon name="download" />
              Скачать PNG
            </button>
          </div>
          {pattern && !pattern.preview ? (
            <div className="chart-surface empty-chart">
              {busy ? <p>Подготовка предпросмотра…</p> : <>
                <p role="alert">Не удалось загрузить предпросмотр схемы.</p>
                <button className="button button-secondary retry-button" type="button" onClick={onRetryPreview}>
                  <Icon name="refresh" />Повторить загрузку
                </button>
              </>}
            </div>
          ) : pattern ? (
            <>
              <PatternCanvas
                key={pattern.info.id}
                src={chartUrl}
                width={pattern.info.res_width}
                height={pattern.info.res_height}
              />
              <Legend colors={pattern.info.legend} method={pattern.info.method_knitting} />
            </>
          ) : (
            <div className="chart-surface empty-chart">
              <GridMark />
              <h3>Здесь появится ваша схема</h3>
              <p>Выберите файл и нажмите «Построить схему».</p>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
