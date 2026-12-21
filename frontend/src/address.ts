/** Strip incoming campaign parameters without changing the route or reloading the SPA. */
function filteredSearch(search: string): string {
  const params = new URLSearchParams(search);
  const tags = [...params.keys()].filter((key) => /^utm_/i.test(key));
  if (!tags.length) return search;
  for (const key of tags) params.delete(key);
  const query = params.toString();
  return query ? '?' + query : '';
}

export function cleanAddress(href: string): string {
  const url = new URL(href);
  const queryStart = url.hash.indexOf('?');
  const hash = queryStart < 0
    ? url.hash
    : url.hash.slice(0, queryStart) + filteredSearch(url.hash.slice(queryStart));
  return url.pathname + filteredSearch(url.search) + hash;
}

export function normalizeAddress(): void {
  const { href, pathname, search, hash } = window.location;
  const cleaned = cleanAddress(href);
  if (cleaned !== pathname + search + hash) {
    window.history.replaceState(window.history.state, '', cleaned);
  }
}
