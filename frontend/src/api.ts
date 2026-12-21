import type {
  AuthMode,
  HistoryEntry,
  PatternInfo,
  PatternParameters,
  SourceInfo,
  User,
} from './types';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof ApiError
    ? error.message
    : 'Не удалось выполнить операцию. Проверьте подключение и попробуйте ещё раз.';
}

export function isUnauthorized(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401;
}

async function request(path: string, init: RequestInit = {}): Promise<Response> {
  const response = await fetch(path, {
    ...init,
    cache: 'no-store',
    credentials: 'same-origin',
  });
  if (!response.ok) {
    const body: { code?: string; message?: string } = await response.json().catch(() => ({}));
    throw new ApiError(
      response.status,
      body.code ?? 'REQUEST_FAILED',
      body.message ?? 'Запрос не выполнен.',
    );
  }
  return response;
}

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  return (await request(path, init)).json();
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

function historyPath(id: string): string {
  return '/api/history/' + encodeURIComponent(id);
}

export const api = {
  session: () => json<{ user: User | null }>('/api/auth/me'),
  openWorkspace: () => json<{ id: string }>('/api/workspace', post()),
  authenticate: (mode: AuthMode, login: string, password: string) =>
    json<{ user: User; workspace_reset: boolean; message: string }>(
      '/api/auth/' + mode,
      post({ login, password }),
    ),
  logout: () => json<{ message: string }>('/api/auth/logout', post()),
  upload: (file: File) => {
    const form = new FormData();
    form.append('image', file);
    return json<SourceInfo>('/api/images', { method: 'POST', body: form });
  },
  generate: (imageId: string, parameters: PatternParameters) =>
    json<PatternInfo>('/api/patterns', post({ image_id: imageId, ...parameters })),
  preview: async (pattern: PatternInfo) => (await request(pattern.preview_url)).blob(),
  download: async (pattern: PatternInfo) => (await request(pattern.download_url, post())).blob(),
  history: (signal?: AbortSignal) => json<{ items: HistoryEntry[] }>('/api/history', { signal }),
  historyEntry: (id: string, signal?: AbortSignal) =>
    json<HistoryEntry>(historyPath(id), { signal }),
  historyOriginal: (id: string) => historyPath(id) + '/original',
  historyPreview: (id: string) => historyPath(id) + '/preview',
  historyDownload: async (id: string, signal?: AbortSignal) =>
    (await request(historyPath(id) + '/download', { signal })).blob(),
};

export function savePng(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
