import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { api, errorMessage, isUnauthorized } from '../api';
import type { HistoryEntry } from '../types';
import { colorCount, historyCount, schemeDimensions, techniqueName } from '../utils';
import { GridMark, Icon } from './Icon';
import { PatternCanvas } from './PatternCanvas';
import type { ExportOptions } from '../exportPng';
import { savePng } from '../savePng';
import { ExportDialog } from './ExportDialog';
import { Legend } from './Legend';

function HistoryImage(props: ComponentProps<'img'>) {
  const [failed, setFailed] = useState(false);
  if (!failed) return <img {...props} onError={() => setFailed(true)} />;
  return (
    <div className="image-retry">
      <span role="status">Сбой загрузки</span>
      <button type="button" aria-label={`Повторить загрузку: ${props.alt}`}
        onClick={() => setFailed(false)}>
        <Icon name="refresh" size={18} />
        {props.id && 'Повторить'}
      </button>
    </div>
  );
}

interface HistoryProps {
  onUnauthorized: () => void;
  onConstructor: () => void;
}

export function HistoryPage({ onUnauthorized, onConstructor }: HistoryProps) {
  const [items, setItems] = useState<HistoryEntry[]>([]);
  const [selected, setSelected] = useState<HistoryEntry | null>(null);
  const [download, setDownload] = useState<{ entry: HistoryEntry; file: Blob } | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  const action = useRef<AbortController | null>(null);

  async function load() {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setLoading(true);
    setFailed(false);
    setError('');
    try {
      const result = await api.history(controller.signal);
      if (!controller.signal.aborted) setItems(result.items);
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (isUnauthorized(failure)) onUnauthorized();
      else {
        setFailed(true);
        setError(errorMessage(failure));
      }
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    return () => {
      active.current?.abort();
      action.current?.abort();
    };
  }, []);

  async function perform(work: (signal: AbortSignal) => Promise<void>) {
    if (action.current) return;
    const controller = new AbortController();
    action.current = controller;
    setBusy(true);
    setStatus('');
    setError('');
    try {
      await work(controller.signal);
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (isUnauthorized(failure)) onUnauthorized();
      else setError(errorMessage(failure));
    } finally {
      if (action.current === controller) action.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function open(entry: HistoryEntry) {
    void perform(async (signal) => {
      const detail = await api.historyEntry(entry.id, signal);
      if (!signal.aborted) setSelected(detail);
    });
  }

  function prepareDownload(entry: HistoryEntry) {
    void perform(async (signal) => {
      const file = await api.historyDownload(entry.id, signal);
      if (!signal.aborted) setDownload({ entry, file });
    });
  }

  function confirmExport(options: ExportOptions, chooseLocation: boolean) {
    if (!download) return;
    setDownload(null);
    void perform(async (signal) => {
      const message = await savePng(download.file, download.entry, options, chooseLocation, signal);
      if (!signal.aborted) setStatus(message);
    });
  }

  function back() {
    setSelected(null);
    setStatus('');
    setError('');
  }

  return (
    <>
      <div className="page-heading history-heading">
        <h1>История схем</h1>
        <p>Ваши ранее сохранённые изображения и схемы.</p>
      </div>
      {selected ? (
        <section className="panel history-detail" id="history-detail">
          <div className="detail-top">
            <button
              type="button"
              className="button button-secondary"
              disabled={busy}
              onClick={back}
            >
              <Icon name="back" />К истории
            </button>
            <button
              type="button"
              className="button button-primary"
              id="history-download"
              disabled={busy}
              onClick={() => prepareDownload(selected)}
            >
              <Icon name="download" />
              Скачать PNG
            </button>
          </div>
          <div className="detail-heading">
            <h2>{selected.original_filename}</h2>
            <p>
              {schemeDimensions(selected.res_width, selected.res_height)} ·{' '}
              {techniqueName(selected.method_knitting)}
            </p>
          </div>
          <div className="history-detail-layout">
            <div className="detail-original">
              <h3>Исходное изображение</h3>
              <div className="source-box">
                <HistoryImage
                  id="history-original"
                  src={api.historyOriginal(selected.id)}
                  alt="Сохранённое исходное изображение"
                />
              </div>
              <p className="field-hint">
                {selected.original_width} × {selected.original_height} px
              </p>
            </div>
            <div className="detail-preview">
              <h3>Схема</h3>
              <PatternCanvas
                key={selected.id}
                src={api.historyPreview(selected.id)}
                width={selected.res_width}
                height={selected.res_height}
                imageId="history-preview"
              />
              <Legend colors={selected.legend} method={selected.method_knitting} />
            </div>
          </div>
          <p className="status-text" role="status">
            {status}
          </p>
          {error && (
            <p className="error-text" role="alert">
              {error}
            </p>
          )}
        </section>
      ) : (
        <section className="panel history-panel" id="history-panel" aria-busy={loading}>
          <div className="history-list-heading">
            <h2>Сохранённые схемы</h2>
            {!loading && !failed && <span className="muted">{historyCount(items.length)}</span>}
          </div>
          {error && (
            <p className="error-text" role="alert">
              {error}
            </p>
          )}
          {loading ? (
            <p className="history-loading status-text" role="status">
              Загрузка истории…
            </p>
          ) : failed ? (
            <div className="history-empty">
              <button className="button button-secondary" type="button" onClick={() => void load()}>
                <Icon name="refresh" />
                Повторить загрузку
              </button>
            </div>
          ) : items.length === 0 ? (
            <div className="history-empty">
              <GridMark />
              <h3>Сохранённых схем пока нет</h3>
              <p>Постройте схему после входа, чтобы она появилась в истории.</p>
              <button className="button button-primary" type="button" onClick={onConstructor}>
                Перейти в конструктор
              </button>
            </div>
          ) : (
            <ul id="history-list" className="history-list">
              {items.map((entry) => (
                <li className="history-item" key={entry.id}>
                  <div className="history-thumbnails">
                    <div className="history-thumbnail">
                      <HistoryImage
                        src={api.historyOriginal(entry.id)}
                        alt="Исходное изображение"
                        loading="lazy"
                      />
                    </div>
                    <div className="history-thumbnail">
                      <HistoryImage
                        className="pixel-image"
                        src={api.historyPreview(entry.id)}
                        alt="Сохранённая схема"
                        loading="lazy"
                      />
                    </div>
                  </div>
                  <div className="history-item-info">
                    <h3 title={entry.original_filename}>{entry.original_filename}</h3>
                    <p>
                      {schemeDimensions(entry.res_width, entry.res_height)} ·{' '}
                      {techniqueName(entry.method_knitting)}
                    </p>
                    <p className="history-colors">{colorCount(entry.legend.length)}</p>
                  </div>
                  <div className="history-actions">
                    <button
                      className="button button-secondary"
                      type="button"
                      disabled={busy}
                      onClick={() => open(entry)}
                    >
                      Просмотреть
                    </button>
                    <button
                      className="button button-primary"
                      type="button"
                      disabled={busy}
                      onClick={() => prepareDownload(entry)}
                    >
                      <Icon name="download" />
                      Скачать PNG
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <p className="status-text" role="status">
            {status}
          </p>
        </section>
      )}
      {download && <ExportDialog chart={download.entry} legendHeight={download.entry.legend_height}
        onClose={() => setDownload(null)} onConfirm={confirmExport} />}
    </>
  );
}
