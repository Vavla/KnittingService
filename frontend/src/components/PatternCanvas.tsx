import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { axisTicks, fitZoom, MAX_ZOOM, MIN_ZOOM } from '../utils';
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
  const surface = useRef<HTMLDivElement>(null);
  const manuallyAdjusted = useRef(false);
  const [zoom, setZoom] = useState(MAX_ZOOM);
  useLayoutEffect(() => {
    const node = surface.current;
    if (!node) return;
    const fit = () => {
      if (!manuallyAdjusted.current) setZoom(fitZoom(width, height, node.clientWidth));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(node);
    return () => observer.disconnect();
  }, [width, height]);

  function changeZoom(change: number) {
    manuallyAdjusted.current = true;
    setZoom((current) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, current + change)));
  }

  const chartStyle = {
    width: width * zoom,
    height: height * zoom,
    '--cell-size': `${zoom}px`,
    '--major-cell-size': `${zoom * 5}px`,
  } as CSSProperties;

  return (
    <div className="chart-surface" ref={surface}>
      <div className="chart-toolbar" role="group" aria-label="Масштаб схемы">
        <button
          type="button"
          className="zoom-button"
          aria-label="Уменьшить масштаб"
          disabled={zoom <= MIN_ZOOM}
          onClick={() => changeZoom(-1)}
        >
          <Icon name="minus" />
        </button>
        <output id="zoom-value" className="zoom-value" aria-live="polite">
          {zoom}×
        </output>
        <button
          type="button"
          className="zoom-button"
          aria-label="Увеличить масштаб"
          disabled={zoom >= MAX_ZOOM}
          onClick={() => changeZoom(1)}
        >
          <Icon name="plus" />
        </button>
      </div>
      <div className="chart-scroll" tabIndex={0} aria-label="Прокручиваемая область схемы">
        <div className="chart-position">
          <div className="chart-sheet">
            <div className="chart-raster" style={chartStyle}>
              {src && (
                <img
                  id={imageId}
                  src={src}
                  alt={`Схема вязания: ${width} на ${height} клеток`}
                  className="pattern-raster"
                  width={width * zoom}
                  height={height * zoom}
                  draggable={false}
                />
              )}
              {zoom >= 4 && <span className="cell-grid" aria-hidden="true" />}
              <div className="axis axis-y" aria-hidden="true">
                {axisTicks(height, zoom).map((value) => (
                  <span key={value} style={{ top: value * zoom }}>
                    {value}
                  </span>
                ))}
              </div>
              <div className="axis axis-x" aria-hidden="true">
                {axisTicks(width, zoom).map((value) => (
                  <span key={value} style={{ left: value * zoom }}>
                    {value}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
      <span className="chart-note">1 клетка = 1 пиксель схемы</span>
    </div>
  );
}
