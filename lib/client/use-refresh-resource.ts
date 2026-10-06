'use client';
import { useState, useEffect, useCallback, useRef } from 'react';

// Each resource shares its in-flight request. Its key and generation prevent a
// late response from showing the previous week or overwriting a post-save refresh.
export function useRefreshResource<T>(
  url: string | null,
  accept?: (value: T, url: string) => boolean,
) {
  const [snapshot, setSnapshot] = useState<{ url: string; data: T } | null>(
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
      request.current?.controller.abort();
      const version = ++generation.current;
      const controller = new AbortController();
      setRefreshing(true);
      const promise = (async () => {
        try {
          const response = await fetch(url, {
            signal: controller.signal,
            cache: 'no-store',
          });
          const result = await response.json();
          if (!response.ok)
            throw new Error(result.error || 'Unable to refresh your league.');
          if (accept && !accept(result as T, url))
            throw new Error('Contest response does not match the requested league and slate.');
          if (!controller.signal.aborted && version === generation.current && scope.current === url) {
            setSnapshot({ url, data: result as T });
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
    [url, accept],
  );
  useEffect(() => {
    scope.current = url;
    const cancel = () => {
      scope.current = null;
      ++generation.current;
      request.current?.controller.abort();
      request.current = null;
    };
    let alive = true;
    void Promise.resolve().then(() => {
      if (alive) return refresh();
    });
    return () => {
      alive = false;
      cancel();
    };
  }, [refresh, url]);
  return {
    data: snapshot?.url === url ? snapshot.data : null,
    error: failure?.url === url ? failure.message : '',
    refreshing,
    refresh,
  };
}
