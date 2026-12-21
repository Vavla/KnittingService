import type { KnittingMethod } from '../types';
import { colorCount } from '../utils';

export function Legend({ colors, method }: { colors: string[]; method: KnittingMethod }) {
  return (
    <section className="legend-panel" aria-label="Легенда цветов">
      <div className="legend-heading">
        <h3>Легенда цветов</h3>
        <span>{colorCount(colors.length)}</span>
      </div>
      <ul
        className={'legend-list' + (method === 'filet' ? ' legend-filet' : '') +
          (colors.length > 32 ? ' long-legend' : '')}
        id="legend"
      >
        {colors.map((color) => (
          <li className="legend-item" key={color}>
            <span className="swatch" style={{ backgroundColor: color }} aria-hidden="true" />
            <span className="legend-text">
              <strong>{color}</strong>
              {method === 'filet' && (
                <small>{color === '#000000' ? 'Заполненная клетка' : 'Пустая клетка'}</small>
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
