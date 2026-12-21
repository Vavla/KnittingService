import type { ReactNode } from 'react';

export type IconName =
  | 'grid'
  | 'fit'
  | 'user'
  | 'upload'
  | 'download'
  | 'spark'
  | 'plus'
  | 'minus'
  | 'close'
  | 'eye'
  | 'eye-off'
  | 'back'
  | 'chevron'
  | 'refresh';

const drawings: Record<IconName, ReactNode> = {
  grid: <path d="M3 3h18v18H3zM9 3v18M15 3v18M3 9h18M3 15h18" />,
  fit: <path d="M3 9V3h6M15 3h6v6M21 15v6h-6M9 21H3v-6" />,
  user: (
    <>
      <circle cx="12" cy="8" r="3" />
      <path d="M5 20v-2a7 7 0 0 1 14 0v2" />
    </>
  ),
  upload: <path d="M12 16V6m-4 4 4-4 4 4M5 16v3h14v-3" />,
  download: <path d="M12 4v10m-4-4 4 4 4-4M5 16v3h14v-3" />,
  spark: (
    <path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3ZM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z" />
  ),
  plus: <path d="M6 12h12m-6-6v12" />,
  minus: <path d="M6 12h12" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  eye: (
    <>
      <path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6Z" />
      <circle cx="12" cy="12" r="2.6" />
    </>
  ),
  'eye-off': (
    <>
      <path d="M3 3l18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M6 6.8C3.5 9 2 12 2 12s3.6 6 10 6a11.1 11.1 0 0 0 5.1-1.2M9 6.4A11 11 0 0 1 12 6c6.4 0 10 6 10 6s-1.1 1.9-3.1 3.5" />
    </>
  ),
  back: <path d="m11 5-7 7 7 7M4 12h16" />,
  chevron: <path d="m6 9 6 6 6-6" />,
  refresh: <path d="M20 11a8 8 0 1 0-2 6M20 4v7h-7" />,
};

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {drawings[name]}
    </svg>
  );
}

export function GridMark({ className = '' }: { className?: string }) {
  return (
    <span className={'grid-mark ' + className} aria-hidden="true">
      {Array.from({ length: 9 }, (_, i) => (
        <span key={i} />
      ))}
    </span>
  );
}
