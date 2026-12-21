interface User {
  id: string;
  login: string;
}
interface Source {
  id: string;
  filename: string;
  width: number;
  height: number;
  size: number;
}
interface Pattern {
  method_knitting: 'intarsia' | 'filet';
  id: string;
  filename: string;
  res_width: number;
  res_height: number;
  legend: string[];
  legendHeight: number;
  saved: boolean;
  size: number;
  preview_url: string;
  download_url: string;
  message: string;
}
interface Entry {
  id: string;
  filename: string;
  original_filename: string;
  res_width: number;
  res_height: number;
  method_knitting: 'intarsia' | 'filet';
  legend: string[];
  created_at: string;
}
class RequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function element<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Отсутствует элемент ${id}`);
  return node as T;
}
const statusBox = element('status');
const errorBox = element('error');
const fileInput = element<HTMLInputElement>('file');
const widthInput = element<HTMLInputElement>('width');
const heightInput = element<HTMLInputElement>('height');
const technique = element<HTMLSelectElement>('technique');
const zoom = element<HTMLInputElement>('zoom');
const sourcePreview = element<HTMLImageElement>('source-preview');
const patternPreview = element<HTMLImageElement>('pattern-preview');
let user: User | null = null;
let source: Source | null = null;
let pattern: Pattern | null = null;
let historySelection: Entry | null = null;
let pendingDownload = false;
let busy = false;
let ready = false;
const objectUrls = new Map<HTMLImageElement, string>();

function info(message: string) {
  statusBox.textContent = message;
}
function error(message = '') {
  errorBox.textContent = message;
  errorBox.hidden = !message;
}
function syncControls() {
  element<HTMLButtonElement>('upload-button').disabled = !ready || busy;
  fileInput.disabled = !ready || busy;
  for (const control of [
    widthInput,
    heightInput,
    technique,
    element<HTMLButtonElement>('generate'),
  ])
    control.disabled = !ready || busy || !source;
  element<HTMLButtonElement>('download').disabled = busy || !pattern;
  for (const id of [
    'login-button',
    'register-button',
    'logout',
    'refresh-history',
    'history-download',
  ])
    element<HTMLButtonElement>(id).disabled = !ready || busy;
  element('logout').hidden = !user;
  element('auth-panel').hidden = !!user;
  element('history-panel').hidden = !user;
  element('account-status').textContent = user?.login ?? 'Гость';
}
async function request(url: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(url, { ...init, cache: 'no-store', credentials: 'same-origin' });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new RequestError(response.status, body.message ?? 'Запрос не выполнен.');
  }
  return response;
}
async function json<T>(url: string, init?: RequestInit): Promise<T> {
  return (await request(url, init)).json();
}
function post(body?: unknown): RequestInit {
  return body === undefined
    ? { method: 'POST' }
    : {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      };
}
async function perform(action: () => Promise<void>) {
  if (busy) return;
  error();
  busy = true;
  syncControls();
  try {
    await action();
  } catch (failure) {
    if (failure instanceof RequestError && failure.status === 401) {
      user = null;
      clearHistory();
    }
    error(
      failure instanceof RequestError
        ? failure.message
        : 'Не удалось связаться с сервером или выполнить операцию.',
    );
  } finally {
    busy = false;
    syncControls();
  }
}
function showImage(image: HTMLImageElement, blob: Blob | null) {
  const previous = objectUrls.get(image);
  if (previous) URL.revokeObjectURL(previous);
  if (!blob) {
    image.removeAttribute('src');
    image.hidden = true;
    objectUrls.delete(image);
    return;
  }
  const url = URL.createObjectURL(blob);
  objectUrls.set(image, url);
  image.src = url;
  image.hidden = false;
}
function clearPattern() {
  pattern = null;
  pendingDownload = false;
  showImage(patternPreview, null);
  element('zoom-controls').hidden = true;
  element('legend-panel').hidden = true;
  element('legend').replaceChildren();
  element('result-info').textContent = 'Задайте параметры и постройте схему.';
}
function clearSource() {
  source = null;
  fileInput.value = '';
  element('file-label').textContent = 'Файл не выбран';
  showImage(sourcePreview, null);
  element('source-info').textContent = '';
  clearPattern();
}
function clearHistory() {
  historySelection = null;
  element('history-list').replaceChildren();
  element('history-detail').hidden = true;
  showImage(element<HTMLImageElement>('history-original'), null);
  showImage(element<HTMLImageElement>('history-preview'), null);
}
function applyZoom() {
  if (!pattern) return;
  const factor = Number(zoom.value);
  patternPreview.style.width = `${pattern.res_width * factor}px`;
  patternPreview.style.height = `${pattern.res_height * factor}px`;
  element('zoom-value').textContent = `${factor}×`;
}
function renderLegend(colors: string[], method: Pattern['method_knitting']) {
  const container = element('legend');
  const fragment = document.createDocumentFragment();
  for (const color of colors) {
    const item = document.createElement('span');
    item.className = 'legend-item';
    const swatch = document.createElement('span');
    swatch.className = 'swatch';
    swatch.style.backgroundColor = color;
    const label = document.createElement('span');
    label.textContent =
      method === 'filet'
        ? `${color} — ${color === '#000000' ? 'заполненная' : 'пустая'} клетка`
        : color;
    item.append(swatch, label);
    fragment.append(item);
  }
  container.replaceChildren(fragment);
  element('legend-panel').hidden = false;
}
async function showPattern(result: Pattern) {
  const blob = await (await request(result.preview_url)).blob();
  pattern = result;
  showImage(patternPreview, blob);
  element('result-info').textContent =
    `${result.res_width} × ${result.res_height} клеток. Легенда: ${result.legendHeight} пикселей. ${result.saved ? 'Сохранено в истории.' : 'Для скачивания войдите в учётную запись.'}`;
  element('zoom-controls').hidden = false;
  applyZoom();
  renderLegend(result.legend, result.method_knitting);
}
async function refreshHistory() {
  if (!user) return;
  const { items } = await json<{ items: Entry[] }>('/api/history');
  const container = element('history-list');
  container.replaceChildren();
  if (items.length === 0) {
    container.textContent = 'Сохранённых схем пока нет.';
    return;
  }
  for (const entry of items) {
    const row = document.createElement('div');
    row.className = 'history-item';
    const title = document.createElement('span');
    title.textContent = `${entry.original_filename} — ${entry.res_width} × ${entry.res_height}, ${entry.method_knitting === 'intarsia' ? 'интарсия' : 'филейное вязание'}`;
    const open = document.createElement('button');
    open.textContent = 'Открыть';
    open.addEventListener('click', () => void perform(() => openHistory(entry.id)));
    row.append(title, open);
    container.append(row);
  }
}
async function openHistory(id: string) {
  const entry = await json<Entry>(`/api/history/${id}`);
  const [original, preview] = await Promise.all([
    request(`/api/history/${id}/original`),
    request(`/api/history/${id}/preview`),
  ]);
  const [a, b] = await Promise.all([original.blob(), preview.blob()]);
  historySelection = entry;
  element('history-title').textContent = entry.filename;
  showImage(element<HTMLImageElement>('history-original'), a);
  showImage(element<HTMLImageElement>('history-preview'), b);
  element('history-detail').hidden = false;
  info('Сохранённая схема открыта.');
}
function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
async function downloadPattern() {
  if (!pattern) return;
  try {
    const response = await request(pattern.download_url, post());
    saveBlob(await response.blob(), pattern.filename);
    pattern.saved = true;
    pendingDownload = false;
    info('Файл передан браузеру для сохранения. Схема доступна в истории.');
    element('result-info').textContent =
      `${pattern.res_width} × ${pattern.res_height} клеток. Сохранено в истории.`;
    await refreshHistory();
  } catch (failure) {
    if (failure instanceof RequestError && failure.status === 401) {
      pendingDownload = true;
      user = null;
      clearHistory();
      syncControls();
      element<HTMLInputElement>('login').focus();
    }
    throw failure;
  }
}

fileInput.addEventListener('change', () => {
  element('file-label').textContent = fileInput.files?.[0]?.name ?? 'Файл не выбран';
});
element<HTMLFormElement>('upload-form').addEventListener('submit', (event) => {
  event.preventDefault();
  void perform(async () => {
    const file = fileInput.files?.[0];
    if (!file) throw new RequestError(400, 'Выберите исходное изображение.');
    const form = new FormData();
    form.append('image', file);
    info('Проверка исходного изображения…');
    const uploaded = await json<Source & { message: string }>('/api/images', {
      method: 'POST',
      body: form,
    });
    source = uploaded;
    clearPattern();
    showImage(sourcePreview, file);
    element('source-info').textContent =
      `${uploaded.filename}, ${uploaded.width} × ${uploaded.height} пикселей`;
    info(uploaded.message);
  });
});
element<HTMLFormElement>('pattern-form').addEventListener('submit', (event) => {
  event.preventDefault();
  void perform(async () => {
    if (!source) return;
    info('Формирование схемы…');
    const result = await json<Pattern>(
      '/api/patterns',
      post({
        image_id: source.id,
        res_width: Number(widthInput.value),
        res_height: Number(heightInput.value),
        method_knitting: technique.value,
      }),
    );
    await showPattern(result);
    pendingDownload = false;
    info(result.message);
    if (result.saved) await refreshHistory();
  });
});
zoom.addEventListener('input', applyZoom);
element('download').addEventListener('click', () => void perform(downloadPattern));
element<HTMLFormElement>('auth-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const action =
    (event.submitter as HTMLButtonElement | null)?.value === 'register' ? 'register' : 'login';
  void perform(async () => {
    const response = await json<{ user: User; workspace_reset: boolean; message: string }>(
      `/api/auth/${action}`,
      post({
        login: element<HTMLInputElement>('login').value,
        password: element<HTMLInputElement>('password').value,
      }),
    );
    user = response.user;
    element<HTMLInputElement>('password').value = '';
    if (response.workspace_reset) {
      await json('/api/workspace', post());
      clearSource();
    }
    syncControls();
    info(response.message);
    if (pendingDownload && pattern) await downloadPattern();
    else await refreshHistory();
  });
});
element('logout').addEventListener(
  'click',
  () =>
    void perform(async () => {
      const response = await json<{ message: string }>('/api/auth/logout', post());
      user = null;
      clearSource();
      clearHistory();
      await json('/api/workspace', post());
      info(response.message);
    }),
);
element('refresh-history').addEventListener('click', () => void perform(refreshHistory));
element('history-download').addEventListener(
  'click',
  () =>
    void perform(async () => {
      if (!historySelection) return;
      const response = await request(`/api/history/${historySelection.id}/download`);
      saveBlob(await response.blob(), historySelection.filename);
      info('Файл передан браузеру для сохранения.');
    }),
);

syncControls();
void perform(async () => {
  await json('/api/workspace', post());
  user = (await json<{ user: User | null }>('/api/auth/me')).user;
  ready = true;
  info('Выберите исходное изображение.');
  if (user) await refreshHistory();
});
