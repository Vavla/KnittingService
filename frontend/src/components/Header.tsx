import type { Route, User } from '../types';
import { Icon } from './Icon';

interface HeaderProps {
  user: User | null;
  route: Route;
  disabled: boolean;
  onConstructor: () => void;
  onHistory: () => void;
  onLogin: () => void;
  onLogout: () => void;
}

export function Header({
  user,
  route,
  disabled,
  onConstructor,
  onHistory,
  onLogin,
  onLogout,
}: HeaderProps) {
  return (
    <header className="site-header">
      <div className="header-inner">
        <button
          type="button"
          className="brand"
          disabled={disabled}
          onClick={onConstructor}
          aria-label="Схемы вязания — конструктор"
        >
          <span className="logo" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
          </span>
          <span>Схемы вязания</span>
        </button>
        <nav className="navigation" aria-label="Разделы сервиса">
          <button
            type="button"
            className={route === 'constructor' ? 'nav-link active' : 'nav-link'}
            aria-current={route === 'constructor' ? 'page' : undefined}
            disabled={disabled}
            onClick={onConstructor}
          >
            Конструктор
          </button>
          <button
            type="button"
            className={route === 'history' ? 'nav-link active' : 'nav-link'}
            aria-current={route === 'history' ? 'page' : undefined}
            disabled={disabled}
            onClick={onHistory}
          >
            История
          </button>
        </nav>
        <div className="account">
          {user && (
            <span id="account-status" className="account-name" title={user.login}>
              {user.login}
            </span>
          )}
          {!user && (
            <span id="account-status" className="sr-only">
              Гость
            </span>
          )}
          <button
            type="button"
            className="button button-secondary account-button"
            id={user ? 'logout' : 'open-login'}
            disabled={disabled}
            onClick={user ? onLogout : onLogin}
          >
            {!user && <Icon name="user" />}
            {user ? 'Выйти' : 'Войти'}
          </button>
        </div>
      </div>
    </header>
  );
}
