import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { axisTicks, fitZoom, MAX_ZOOM } from '../utils';
import { Icon } from './Icon';

interface PatternCanvasProps {
  src: string | undefined;
  width: number;
  height: number;
  imageId?: string;
}

export function PatternCanvas({
  src,
  width,
  height,
  imageId = 'pattern-preview',
}: PatternCanvasProps) {
  const scroll = useRef<HTMLDivElement>(null);
  const raster = useRef<HTMLDivElement>(null);
  const center = useRef<{ column: number; row: number } | null>(null);
  const [fit, setFit] = useState(1);
  const [manual, setManual] = useState<number | null>(null);
  const [grid, setGrid] = useState(true);
  const [failed, setFailed] = useState<string>();
  const zoom = manual ?? fit;
  const showGrid = grid && zoom >= 4;

  useLayoutEffect(() => {
    const node = scroll.current;
    if (!node) return;
    const resize = () => setFit(fitZoom(width, height, node.clientWidth, node.clientHeight));
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(node);
    return () => observer.disconnect();
  }, [width, height]);

  // Keep the same cell in view when zooming a scrolled chart. Compute the
  // offsets after layout, since a centered small image may become scrollable.
  useLayoutEffect(() => {
    const node = scroll.current;
    const image = raster.current;
    if (!node || !image) return;
    if (manual === null) {
      node.scrollTo(0, 0);
    } else if (center.current) {
      const view = node.getBoundingClientRect();
      const box = image.getBoundingClientRect();
      node.scrollLeft += box.left - view.left + center.current.column * zoom - node.clientWidth / 2;
      node.scrollTop += box.top - view.top + center.current.row * zoom - node.clientHeight / 2;
    }
    center.current = null;
  }, [zoom, manual]);

  function changeZoom(next: number) {
    const node = scroll.current;
    const image = raster.current;
    if (!node || !image) return;
    const view = node.getBoundingClientRect();
    const box = image.getBoundingClientRect();
    center.current = {
      column: (view.left + node.clientWidth / 2 - box.left) / zoom,
      row: (view.top + node.clientHeight / 2 - box.top) / zoom,
    };
    setManual(next);
  }

  const chartStyle = {
    width: width * zoom,
    height: height * zoom,
    '--cell-size': `${zoom}px`,
    '--major-cell-size': `${zoom * 5}px`,
  } as CSSProperties;

  return (
    <>
      <div className="chart-surface">
        <div className="chart-toolbar" role="group" aria-label="Масштаб схемы">
          <button className="grid-switch" type="button" aria-pressed={showGrid}
            onClick={() => {
              if (zoom < 4) changeZoom(5);
              setGrid(!showGrid);
            }}
            title={zoom < 4 ? 'Увеличить до 5× и показать сетку' : 'Показать или скрыть сетку'}>
            <Icon name="grid" size={16} /> Сетка
          </button>
          <button className="fit-button" type="button" onClick={() => setManual(null)}
            aria-label="Вписать схему целиком" title="Вписать схему целиком">
            <Icon name="fit" size={17} /><span>Вписать</span>
          </button>
          <div className="zoom-control">
            <button type="button" className="zoom-button" aria-label="Уменьшить масштаб"
              disabled={zoom <= Math.min(fit, 1)}
              onClick={() => zoom <= 1 ? setManual(null) : changeZoom(zoom - 1)}>
              <Icon name="minus" />
            </button>
            <output id="zoom-value" className="zoom-value" aria-live="polite">
              {zoom < 1 ? `${Math.round(zoom * 100)}%` : `${zoom}×`}
            </output>
            <button type="button" className="zoom-button" aria-label="Увеличить масштаб"
              disabled={zoom >= MAX_ZOOM} onClick={() => changeZoom(Math.floor(zoom) + 1)}>
              <Icon name="plus" />
            </button>
          </div>
        </div>
        <div ref={scroll} className="chart-scroll" tabIndex={0} aria-label="Прокручиваемая область схемы">
          {failed && failed === src ? (
            <div className="image-retry">
              <span role="alert">Не удалось загрузить схему.</span>
              <button type="button" onClick={() => setFailed(undefined)}>
                <Icon name="refresh" size={18} /> Повторить загрузку
              </button>
            </div>
          ) : <div className="chart-position">
            <div className="chart-sheet">
              <div ref={raster} className="chart-raster" style={chartStyle}>
                {src && (
                  <img
                    id={imageId}
                    src={src}
                    alt={`Схема вязания: ${width} на ${height} клеток`}
                    className="pattern-raster"
                    onError={() => setFailed(src)}
                    width={width}
                    height={height}
                    draggable={false}
                  />
                )}
                {showGrid && <span className="cell-grid" aria-hidden="true" />}
                <div className="axis axis-y" aria-hidden="true">
                  {axisTicks(height, zoom).map((value) => (
                    <span key={value} style={{ top: value * zoom }}>{value}</span>
                  ))}
                </div>
                <div className="axis axis-x" aria-hidden="true">
                  {axisTicks(width, zoom).map((value) => (
                    <span key={value} style={{ left: value * zoom }}>{value}</span>
                  ))}
                </div>
              </div>
            </div>
          </div>}
        </div>
      </div>
      {zoom < 1 && failed !== src && (
        <p className="field-hint zoom-hint">
          В уменьшенном виде видны не все клетки. Нажмите «+» для масштаба 1× или «Сетка» для просмотра по клеткам.
        </p>
      )}
    </>
  );
}
