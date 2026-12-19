'use client';
import { useState, useEffect, useCallback, useRef } from 'react';

// Retry only idempotent reads. Never replay a lineup submission.
async function readSnapshot(url: string, signal: AbortSignal) {
  const unavailable = 'League data is temporarily unavailable. Please refresh again shortly.';
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise(resolve => setTimeout(resolve,
      (attempt === 1 ? 550 : 1700) + Math.random() * 400));
    if (signal.aborted) return;
    let response: Response;
    let body: string;
    try {
      response = await fetch(url, { signal, cache: 'no-store', headers: { Accept: 'application/json' } });
      body = await response.text();
    } catch {
      if (signal.aborted) return;
      continue;
    }
    if (response.status === 401 || response.redirected)
      throw new Error('Your session may have expired. Please sign in again.');
    const transient = response.status >= 500 || response.status === 408;
    if (transient && attempt < 2) continue;
    let data;
    try {
      data = JSON.parse(body);
    } catch {
      if (response.ok || transient) continue;
    }
    if (response.status === 429)
      throw new Error('Too many requests. Please wait a minute before refreshing.');
    if (!response.ok)
      throw new Error(typeof data?.error === 'string' ? data.error : unavailable);
    if (data && typeof data === 'object') return data;
  }
  throw new Error(unavailable);
}

// Each resource shares its in-flight request. Its key and generation prevent a
// late response from showing the previous week or overwriting a post-save refresh.
export function useRefreshResource<T>(
  url: string | null,
  accept?: (value: T, url: string) => boolean,
  retention?: { scopeKey: string; maxAgeMs: number; maxEntries: number; enabled?: boolean },
) {
  const retentionKey = retention?.scopeKey;
  const maxAgeMs = retention?.maxAgeMs ?? 0;
  const maxEntries = retention?.maxEntries ?? 0;
  const retain = retention?.enabled !== false;
  // Opt-in stable facts only. Private live snapshots never use this retention.
  const retained = useRef(new Map<string, { data: T; acceptedAt: number }>());
  const retainedScope = useRef(retentionKey);
  const [snapshot, setSnapshot] = useState<{ url: string; data: T; retentionKey?: string } | null>(
    null,
  );
  const [failure, setFailure] = useState<{
    url: string;
    message: string;
  } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const request = useRef<{
    url: string;
    controller: AbortController;
    promise: Promise<T | undefined>;
  } | null>(null);
  const generation = useRef(0);
  const scope = useRef(url);
  const refresh = useCallback(
    (force = false): Promise<T | undefined> => {
      if (!url || scope.current !== url) return Promise.resolve(undefined);
      if (!force && request.current?.url === url)
        return request.current.promise;
      retained.current.delete(url);
      request.current?.controller.abort();
      const version = ++generation.current;
      const controller = new AbortController();
      setRefreshing(true);
      const promise = (async () => {
        try {
          const result = await readSnapshot(url, controller.signal);
          if (controller.signal.aborted || version !== generation.current) return undefined;
          if (accept && !accept(result as T, url))
            throw new Error('Contest response does not match the requested league and slate.');
          if (!controller.signal.aborted && version === generation.current && scope.current === url) {
            setSnapshot({ url, data: result as T, retentionKey });
            if (retain && retentionKey !== undefined && retainedScope.current === retentionKey) {
              retained.current.set(url, { data: result as T, acceptedAt: Date.now() });
              while (retained.current.size > maxEntries) {
                const oldest = retained.current.keys().next().value;
                if (oldest === undefined) break;
                retained.current.delete(oldest);
              }
            }
            setFailure(null);
            return result as T;
          }
        } catch (error) {
          if (!controller.signal.aborted && version === generation.current)
            setFailure({
              url,
              message:
                error instanceof Error ? error.message : 'Unable to refresh.',
            });
        } finally {
          if (version === generation.current) {
            request.current = null;
            setRefreshing(false);
          }
        }
        return undefined;
      })();
      request.current = { url, controller, promise };
      return promise;
    },
    [url, accept, retentionKey, maxEntries, retain],
  );
  useEffect(() => {
    if (retainedScope.current !== retentionKey) {
      retained.current.clear();
      retainedScope.current = retentionKey;
    }
    scope.current = url;
    const cancel = () => {
      scope.current = null;
      ++generation.current;
      request.current?.controller.abort();
      request.current = null;
    };
    let alive = true;
    void Promise.resolve().then(() => {
      if (!alive) return;
      const entry = retain && url && retentionKey !== undefined ? retained.current.get(url) : undefined;
      if (entry && Date.now() - entry.acceptedAt < maxAgeMs && (!accept || accept(entry.data, url!))) {
        // Revisits reuse accepted facts; explicit reconciliation always fetches.
        retained.current.delete(url!);
        retained.current.set(url!, entry);
        setSnapshot({ url: url!, data: entry.data, retentionKey });
        setFailure(null);
        setRefreshing(false);
        return;
      }
      return refresh();
    });
    return () => {
      alive = false;
      cancel();
    };
  }, [refresh, url, retentionKey, maxAgeMs, accept, retain]);
  return {
    data: snapshot?.url === url && snapshot.retentionKey === retentionKey ? snapshot.data : null,
    error: failure?.url === url ? failure.message : '',
    refreshing,
    refresh,
  };
}
