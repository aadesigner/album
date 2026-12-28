import { useMemo } from 'react';
import type { QueryClient } from '@tanstack/react-query';
import { useGetAppSettings, useListCategories } from '@workspace/api-client-react-tsconfig';

const PREFIX = 'pergjithmone_public_v1:';
type ApiKey = '/api/settings' | '/api/categories';
const API_KEYS = new Set<string>(['/api/settings', '/api/categories']);

function storageKey(queryKey: readonly unknown[]): string | null {
  const [head, slug] = queryKey;
  if (queryKey.length === 1 && typeof head === 'string' && API_KEYS.has(head)) return PREFIX + head;
  if (queryKey.length === 2 && head === 'marketing-page' && typeof slug === 'string') return `${PREFIX}page:${slug}`;
  return null;
}

function hasExpectedShape(queryKey: readonly unknown[], data: unknown): boolean {
  if (!data || typeof data !== 'object') return false;
  if (queryKey[0] === 'marketing-page') return 'content' in data;
  return queryKey[0] === '/api/settings' ? !Array.isArray(data) : Array.isArray(data);
}

function readStored<T>(queryKey: readonly unknown[]): T | undefined {
  try {
    const key = storageKey(queryKey);
    const raw = key ? localStorage.getItem(key) : null;
    if (!raw) return undefined;
    const data = JSON.parse(raw);
    return hasExpectedShape(queryKey, data) ? (data as T) : undefined;
  } catch {
    return undefined;
  }
}

export function readCachedPage<T>(slug: string): T | undefined {
  return readStored<T>(['marketing-page', slug]);
}

/**
 * Last known public content, for display only, while the live copy loads.
 * Builders and editors keep waiting for the server copy.
 */
function useDisplayContent<T>(key: ApiKey, live: T | undefined): T | undefined {
  const cached = useMemo(() => readStored<T>([key]), [key]);
  return live ?? cached;
}

export function useDisplayAppSettings() {
  const { data } = useGetAppSettings();
  return { data: useDisplayContent('/api/settings', data) };
}

export function useDisplayCategories() {
  const { data } = useListCategories();
  return { data: useDisplayContent('/api/categories', data) };
}

/** Remember public content so return visits can show it right away. */
export function installPublicContentCache(client: QueryClient): void {
  try {
    localStorage.removeItem(`${PREFIX}/api/layouts`);
    localStorage.removeItem(`${PREFIX}/api/book-sizes`);
  } catch {
    /* storage blocked */
  }
  client.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'success') return;
    const key = storageKey(event.query.queryKey);
    if (!key) return;
    const data = event.query.state.data;
    if (!hasExpectedShape(event.query.queryKey, data)) return;
    try {
      const next = JSON.stringify(data);
      if (localStorage.getItem(key) !== next) localStorage.setItem(key, next);
    } catch {
      /* storage full or blocked */
    }
  });
}
