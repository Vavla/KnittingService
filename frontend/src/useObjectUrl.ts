import { useEffect, useState } from 'react';

/** A local preview is owned by its Blob. Revoke it whenever that Blob changes. */
export function useObjectUrl(blob: Blob | null | undefined): string | undefined {
  const [state, setState] = useState<{ blob: Blob; url: string } | null>(null);
  useEffect(() => {
    if (!blob) {
      setState(null);
      return;
    }
    const url = URL.createObjectURL(blob);
    setState({ blob, url });
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return state?.blob === blob ? state?.url : undefined;
}
