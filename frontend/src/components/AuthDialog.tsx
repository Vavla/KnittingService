import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { AuthMode, AuthState } from '../types';
import { Icon } from './Icon';

interface AuthDialogProps {
  state: AuthState;
  busy: boolean;
  error: string;
  onMode: (mode: AuthMode) => void;
  onClose: () => void;
  onSubmit: (mode: AuthMode, login: string, password: string) => void;
}

export function AuthDialog({ state, busy, error, onMode, onClose, onSubmit }: AuthDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const loginField = useRef<HTMLInputElement>(null);
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const register = state.mode === 'register';

  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    node.showModal();
    loginField.current?.focus();
    return () => node.close();
  }, []);

  const description = state.intent === 'download'
    ? 'Чтобы скачать и сохранить схему, войдите или зарегистрируйтесь. После входа изображение и схема сразу появятся в истории.'
    : register
      ? 'Создайте аккаунт для скачивания и истории схем.'
      : state.intent === 'history'
        ? 'Войдите, чтобы просматривать сохранённые схемы.'
        : 'Войдите в свою учётную запись.';

  function switchMode() {
    setPassword('');
    setShowPassword(false);
    onMode(register ? 'login' : 'register');
    loginField.current?.focus();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!busy) onSubmit(state.mode, login, password);
  }

  return (
    <dialog
      className={'auth-dialog' + (register ? ' register-dialog' : '')}
      ref={dialog}
      aria-labelledby="auth-title"
      aria-describedby="auth-description"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <div className="dialog-top">
        <h2 id="auth-title">{register ? 'Регистрация' : 'Вход в аккаунт'}</h2>
        <button
          className="icon-button close-dialog"
          type="button"
          aria-label="Закрыть"
          disabled={busy}
          onClick={onClose}
        >
          <Icon name="close" size={24} />
        </button>
      </div>
      <p id="auth-description" className="dialog-description">
        {description}
      </p>
      <form id="auth-form" className="auth-form" noValidate onSubmit={submit}>
        <label className="field">
          <span>Логин</span>
          <input
            ref={loginField}
            id="login"
            name="login"
            type="text"
            placeholder="Введите логин"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            minLength={10}
            required
            disabled={busy}
            value={login}
            onChange={(event) => setLogin(event.target.value)}
            aria-describedby={register ? 'login-hint' : undefined}
          />
        </label>
        {register && (
          <p id="login-hint" className="field-hint">
            От 10 символов: латинские буквы, цифры и @ # _ &amp; % $ *.
          </p>
        )}
        <div className="field">
          <label htmlFor="password">Пароль</label>
          <div className="password-field">
            <input
              id="password"
              name="password"
              type={showPassword ? 'text' : 'password'}
              placeholder="Введите пароль"
              autoComplete={register ? 'new-password' : 'current-password'}
              minLength={10}
              required
              disabled={busy}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              aria-describedby={register ? 'password-hint' : undefined}
            />
            <button
              className="icon-button password-toggle"
              type="button"
              aria-label={showPassword ? 'Скрыть пароль' : 'Показать пароль'}
              disabled={busy}
              onClick={() => setShowPassword((value) => !value)}
            >
              <Icon name={showPassword ? 'eye-off' : 'eye'} />
            </button>
          </div>
        </div>
        {register && (
          <p className="field-hint" id="password-hint">
            От 10 символов: прописная и строчная латинские буквы, цифра и специальный символ (@ # _
            &amp; % $ *).
          </p>
        )}
        {error && (
          <p className="error-text auth-error" id="auth-error" role="alert">
            {error}
          </p>
        )}
        <button
          id={register ? 'register-button' : 'login-button'}
          type="submit"
          className="button button-primary auth-submit"
          disabled={busy}
        >
          {busy ? 'Подождите…' : register ? 'Зарегистрироваться' : 'Войти'}
        </button>
      </form>
      <div className="auth-switch">
        <p>{register ? 'Уже есть аккаунт?' : 'Нет аккаунта?'}</p>
        <button type="button" className="text-button" disabled={busy} onClick={switchMode}>
          {register ? 'Войти' : 'Зарегистрироваться'}
        </button>
      </div>
    </dialog>
  );
}
