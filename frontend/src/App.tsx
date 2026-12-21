import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, errorMessage, isUnauthorized, savePng } from './api';
import { exportPng, exportFilename, type ExportOptions } from './exportPng';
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
  Route,
  SourceImage,
  User,
} from './types';
import { parseParameters, SIZE_ERROR } from './utils';

const GUEST_STATUS = 'Предпросмотр доступен без входа';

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
  const [exportOpen, setExportOpen] = useState(false);
  const pendingExport = useRef<ExportOptions | null>(null);

  const navigate = useCallback((next: Route) => {
    const hash = next === 'history' ? '#history' : '#constructor';
    if (window.location.hash !== hash) window.location.hash = hash;
    setRoute(next);
  }, []);

  useEffect(() => {
    const update = () => {
      if (readRoute() === 'history') setExportOpen(false);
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
    setExportOpen(false);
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
        // The old preview was replaced by the server. Clear it before fetching
        // the new raster so a failed preview request cannot leave a stale link.
        setPattern(null);
        const preview = await api.preview(info);
        setPattern({ info, preview });
        setStatus(info.saved ? info.message : 'Схема готова к предпросмотру.');
      },
      (failure) => {
        if (recoverWorkspace(failure)) return;
        setStatus('Проверьте параметры и повторите построение.');
        setError(errorMessage(failure));
        if (isUnauthorized(failure)) setUser(null);
      },
    );
  }

  async function saveCurrent(current: GeneratedPattern, options: ExportOptions) {
    const blob = await api.download(current.info);
    setPattern((previous) =>
      previous?.info.id === current.info.id
        ? { ...previous, info: { ...previous.info, saved: true } }
        : previous,
    );
    savePng(await exportPng(blob, current.info, options), exportFilename(current.info.filename, options));
    setStatus('Файл передан браузеру для сохранения. Схема доступна в истории.');
  }

  function download() {
    if (!pattern || operationLock.current) return;
    pendingExport.current = null;
    if (!user) openAuth('download');
    else setExportOpen(true);
  }

  function confirmExport(options: ExportOptions) {
    if (!pattern || operationLock.current) return;
    setExportOpen(false);
    pendingExport.current = options;
    if (!user) {
      openAuth('download');
      return;
    }
    void run(
      'download',
      () => saveCurrent(pattern, options),
      (failure) => {
        if (isUnauthorized(failure)) {
          setUser(null);
          openAuth('download');
        } else if (!recoverWorkspace(failure)) setError(errorMessage(failure));
      },
    );
  }

  function authenticate(mode: AuthMode, login: string, password: string) {
    if (!auth) return;
    const intent = auth.intent;
    setAuthError('');
    let authenticated = false;
    void run(
      'authenticate',
      async () => {
        const response = await api.authenticate(mode, login, password);
        authenticated = true;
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
          // A guest sees the login first. Only resume a confirmed export if
          // the server session expired during an authorized download.
          if (pendingExport.current) await saveCurrent(pattern, pendingExport.current);
          else setExportOpen(true);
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
            onRetry={initialize}
          />
        )}
      </main>
      {exportOpen && pattern && user && !auth && visibleRoute === 'constructor' && (
        <ExportDialog chart={pattern.info} legendHeight={pattern.info.legendHeight}
          onClose={() => setExportOpen(false)} onConfirm={confirmExport} />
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
