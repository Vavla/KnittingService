import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, errorMessage, isUnauthorized } from './api';
import type { ExportOptions } from './exportPng';
import { savePng } from './savePng';
import { ExportDialog } from './components/ExportDialog';
import { AuthDialog } from './components/AuthDialog';
import { Constructor } from './components/Constructor';
import { Header } from './components/Header';
import { HistoryPage } from './components/HistoryPage';
import type {
  AuthIntent,
  AuthMode,
  AuthState,
  GeneratedPattern,
  KnittingMethod,
  PatternInfo,
  Route,
  SourceImage,
  User,
} from './types';
import { parseParameters, SIZE_ERROR } from './utils';

const GUEST_STATUS = 'Предпросмотр доступен без входа';
const authChanges = typeof BroadcastChannel === 'function'
  ? new BroadcastChannel('knitting-session') : null;

function readRoute(): Route {
  return window.location.hash.split('?')[0] === '#history' ? 'history' : 'constructor';
}

export default function App() {
  const [route, setRoute] = useState<Route>(readRoute);
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [operation, setOperation] = useState<string | null>(null);
  const operationLock = useRef(false);
  const [source, setSource] = useState<SourceImage | null>(null);
  const [pattern, setPattern] = useState<GeneratedPattern | null>(null);
  const [width, setWidth] = useState('36');
  const [height, setHeight] = useState('40');
  const [method, setMethod] = useState<KnittingMethod>('intarsia');
  const [status, setStatus] = useState('Подключение к серверу…');
  const [error, setError] = useState('');
  const [auth, setAuth] = useState<AuthState | null>(null);
  const [authError, setAuthError] = useState('');
  const [exportFile, setExportFile] = useState<Blob | null>(null);

  const navigate = useCallback((next: Route) => {
    const hash = next === 'history' ? '#history' : '#constructor';
    if (window.location.hash !== hash) window.location.hash = hash;
    setRoute(next);
  }, []);

  useEffect(() => {
    const update = () => {
      if (readRoute() === 'history') setExportFile(null);
      setRoute(readRoute());
    };
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  // A guest may arrive directly at #history. Never render a protected page
  // until the server has confirmed the user session.
  useEffect(() => {
    if (ready && !user && route === 'history') {
      setAuth((previous) => previous ?? { mode: 'login', intent: 'history' });
    }
  }, [ready, user, route]);

  function clearWorkspace() {
    setSource(null);
    setPattern(null);
    setExportFile(null);
    setWidth('36');
    setHeight('40');
    setMethod('intarsia');
  }

  function recoverWorkspace(failure: unknown): boolean {
    if (
      !(failure instanceof ApiError) ||
      !['WORKSPACE_EXPIRED', 'ACCESS_DENIED'].includes(failure.code)
    )
      return false;
    // The server has revoked the temporary workspace. Do not retain links to
    // a different account or a previous browser page.
    clearWorkspace();
    setReady(false);
    setStatus('Сеанс работы с изображением завершён.');
    setError(errorMessage(failure));
    return true;
  }

  function openAuth(intent: AuthIntent) {
    setAuthError('');
    setAuth({ mode: 'login', intent });
  }

  const historyUnauthorized = useCallback(() => {
    setUser(null);
    setAuthError('');
    setAuth({ mode: 'login', intent: 'history' });
  }, []);

  async function run(
    kind: string,
    work: () => Promise<void>,
    onFailure: (failure: unknown) => void = (failure) => setError(errorMessage(failure)),
  ) {
    // A ref closes the gap between a click and React committing disabled controls.
    if (operationLock.current) return;
    operationLock.current = true;
    setOperation(kind);
    setError('');
    try {
      await work();
    } catch (failure) {
      onFailure(failure);
    } finally {
      operationLock.current = false;
      setOperation(null);
    }
  }

  function initialize() {
    void run(
      'initialize',
      async () => {
        setReady(false);
        setStatus('Подключение к серверу…');
        const session = await api.session();
        await api.openWorkspace();
        clearWorkspace();
        setUser(session.user);
        setReady(true);
        setStatus(session.user ? 'Выберите исходное изображение.' : GUEST_STATUS);
      },
      (failure) => {
        setStatus('Сервис недоступен.');
        setError(errorMessage(failure));
      },
    );
  }

  useEffect(() => {
    initialize();
  }, []);

  // Login cookies are shared by tabs. Only the server can confirm the account.
  // Drop private content when its owner signs out in another tab.
  useEffect(() => {
    if (!ready) return;
    let active = true;
    async function refresh() {
      try {
        const session = await api.session();
        if (!active || session.user?.id === user?.id) return;
        if (user) {
          window.location.reload();
          return;
        }
        setUser(session.user);
        setAuth(null);
        setAuthError('');
        setStatus('Вход выполнен в другой вкладке.');
      } catch {
        if (active && user) window.location.reload();
      }
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) void refresh();
    }
    authChanges?.addEventListener('message', refresh);
    window.addEventListener('pageshow', restore);
    return () => {
      active = false;
      authChanges?.removeEventListener('message', refresh);
      window.removeEventListener('pageshow', restore);
    };
  }, [ready, user]);

  const upload = (file: File) =>
    void run(
      'upload',
      async () => {
        setStatus('Проверка исходного изображения…');
        const info = await api.upload(file);
        setSource({ info, file });
        setPattern(null);
        setStatus(info.message);
      },
      (failure) => {
        if (recoverWorkspace(failure)) return;
        setStatus(source ? 'Предыдущее изображение сохранено.' : GUEST_STATUS);
        setError(errorMessage(failure));
      },
    );

  function updatePattern(id: string, change: Partial<GeneratedPattern>) {
    setPattern((current) => current?.info.id === id ? { ...current, ...change } : current);
  }

  async function showPreview(info: PatternInfo) {
    try {
      const preview = await api.preview(info);
      updatePattern(info.id, { preview });
      setStatus(info.save_pending ? 'Сохранение схемы в истории…' : info.message);
    } catch (failure) {
      if (recoverWorkspace(failure)) return false;
      setStatus('Схема построена.');
      setError(errorMessage(failure));
    }
    return true;
  }

  async function saveToHistory(info: PatternInfo) {
    try {
      const saved = await api.save(info);
      updatePattern(info.id, { info: saved, saveFailed: false });
      setStatus(saved.message);
      return true;
    } catch (failure) {
      if (recoverWorkspace(failure)) return false;
      if (isUnauthorized(failure)) setUser(null);
      updatePattern(info.id, { saveFailed: true });
      setStatus('Схема построена. Сохранение в истории не подтверждено.');
      setError(errorMessage(failure));
      return false;
    }
  }

  function generate() {
    if (!source || operationLock.current) return;
    const parameters = parseParameters(width, height, method);
    if (!parameters) {
      setError(SIZE_ERROR);
      return;
    }
    void run(
      'generate',
      async () => {
        setStatus('Формирование схемы…');
        const info = await api.generate(source.info.id, parameters);
        setPattern({ info, preview: null });
        if (await showPreview(info) && info.save_pending) await saveToHistory(info);
      },
      (failure) => {
        if (recoverWorkspace(failure)) return;
        setStatus('Проверьте параметры и повторите построение.');
        setError(errorMessage(failure));
        if (isUnauthorized(failure)) setUser(null);
      },
    );
  }

  function downloadError(failure: unknown) {
    if (isUnauthorized(failure)) {
      setUser(null);
      openAuth('download');
    } else if (!recoverWorkspace(failure)) setError(errorMessage(failure));
  }

  async function prepareDownload(info: PatternInfo) {
    const file = await api.download(info);
    if (readRoute() === 'constructor') setExportFile(file);
  }

  function download() {
    if (!pattern || operationLock.current) return;
    if (!user) return openAuth('download');
    void run('download', async () => {
      if (!pattern.info.saved && !(await saveToHistory(pattern.info))) return;
      await prepareDownload(pattern.info);
    }, downloadError);
  }

  function confirmExport(options: ExportOptions, chooseLocation: boolean) {
    if (!pattern || !exportFile || operationLock.current) return;
    setExportFile(null);
    if (!user) return openAuth('download');
    void run('download', async () => {
      const message = await savePng(exportFile, pattern.info, options, chooseLocation);
      setStatus(message + ' Схема доступна в истории.');
    }, downloadError);
  }

  function authenticate(mode: AuthMode, login: string, password: string) {
    if (!auth) return;
    const intent = auth.intent;
    setAuthError('');
    let authenticated = false;
    void run(
      'authenticate',
      async () => {
        const response = await api.authenticate(mode, login, password,
          intent === 'download' ? pattern?.info.id : undefined);
        authenticated = true;
        authChanges?.postMessage('changed');
        setUser(response.user);
        setAuth(null);
        if (response.workspace_reset) {
          // A different account owned the old temporary workspace.
          clearWorkspace();
          setReady(false);
          await api.openWorkspace();
          setReady(true);
        }
        setStatus(response.message);
        if (intent === 'history') {
          navigate('history');
        } else if (intent === 'download' && pattern && !response.workspace_reset) {
          if (response.saved_pattern_id !== pattern.info.id) {
            updatePattern(pattern.info.id, { saveFailed: true });
            setError(response.save_error ?? 'Не удалось сохранить схему в истории.');
            return;
          }
          updatePattern(pattern.info.id, {
            info: { ...pattern.info, saved: true, save_pending: false },
            saveFailed: false,
          });
          setStatus('Изображение и схема сохранены в истории.');
          await prepareDownload(pattern.info);
        } else if (intent === 'download' && response.workspace_reset) {
          setStatus('Вход выполнен. Постройте схему в новом сеансе.');
        }
      },
      (failure) => {
        if (!authenticated) setAuthError(errorMessage(failure));
        else if (isUnauthorized(failure)) {
          setUser(null);
          openAuth(intent);
          setAuthError(errorMessage(failure));
        } else if (!recoverWorkspace(failure)) setError(errorMessage(failure));
      },
    );
  }

  function closeAuth() {
    if (operationLock.current) return;
    setAuth(null);
    setAuthError('');
    if (route === 'history' && !user) navigate('constructor');
  }

  function openHistory() {
    if (!ready || operationLock.current) return;
    if (!user) openAuth('history');
    else navigate('history');
  }

  const logout = () =>
    void run('logout', async () => {
      const response = await api.logout();
      authChanges?.postMessage('changed');
      setUser(null);
      setAuth(null);
      clearWorkspace();
      navigate('constructor');
      setReady(false);
      setStatus(response.message);
      await api.openWorkspace();
      setReady(true);
    });

  const visibleRoute = ready && user && route === 'history' ? 'history' : 'constructor';

  function updateWidth(value: string) {
    setWidth(value);
    setError('');
  }
  function updateHeight(value: string) {
    setHeight(value);
    setError('');
  }
  function updateMethod(value: KnittingMethod) {
    setMethod(value);
    setError('');
  }

  return (
    <>
      <Header
        user={user}
        route={visibleRoute}
        disabled={!ready || !!operation}
        onConstructor={() => navigate('constructor')}
        onHistory={openHistory}
        onLogin={() => openAuth('account')}
        onLogout={logout}
      />
      <main className="page-content">
        {visibleRoute === 'history' && user ? (
          <HistoryPage
            key={user.id}
            onUnauthorized={historyUnauthorized}
            onConstructor={() => navigate('constructor')}
          />
        ) : (
          <Constructor
            source={source}
            pattern={pattern}
            width={width}
            height={height}
            method={method}
            ready={ready}
            busy={!!operation}
            operation={operation}
            status={status}
            error={error}
            onWidth={updateWidth}
            onHeight={updateHeight}
            onMethod={updateMethod}
            onUpload={upload}
            onGenerate={generate}
            onDownload={download}
            onRetryPreview={() => pattern && void run('preview', async () => { await showPreview(pattern.info); })}
            onRetrySave={() => pattern && void run('save', async () => { await saveToHistory(pattern.info); })}
            onRetry={initialize}
          />
        )}
      </main>
      {exportFile && pattern && user && !auth && visibleRoute === 'constructor' && (
        <ExportDialog chart={pattern.info} legendHeight={pattern.info.legendHeight}
          onClose={() => setExportFile(null)} onConfirm={confirmExport} />
      )}
      {auth && (
        <AuthDialog
          state={auth}
          busy={operation === 'authenticate'}
          error={authError}
          onClose={closeAuth}
          onMode={(mode) => {
            setAuth({ ...auth, mode });
            setAuthError('');
          }}
          onSubmit={authenticate}
        />
      )}
    </>
  );
}
