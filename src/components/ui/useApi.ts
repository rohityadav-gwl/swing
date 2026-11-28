"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * Fetch JSON with stale-while-revalidate behaviour.
 * - `url = null` disables the request
 * - `body` switches to POST
 * - `refreshMs` re-fetches on an interval; `reload()` re-fetches on demand
 * Previous data stays visible while a reload is in flight.
 */
export function useApi<T>(url: string | null, opts: { body?: unknown; refreshMs?: number } = {}) {
  const [tick, setTick] = useState(0);
  const bodyKey = opts.body === undefined ? "" : JSON.stringify(opts.body);
  const key = url ? `${url}|${bodyKey}|${tick}` : null;
  const [state, setState] = useState<{ key: string; data?: T; error?: string } | null>(null);

  useEffect(() => {
    if (!key || !url) return;
    let cancelled = false;
    fetch(url, bodyKey ? { method: "POST", headers: { "Content-Type": "application/json" }, body: bodyKey } : undefined)
      .then(async (r) => {
        const j = await r.json();
        if (cancelled) return;
        setState((prev) => (r.ok ? { key, data: j } : { key, data: prev?.data, error: j.error ?? `HTTP ${r.status}` }));
      })
      .catch((e: Error) => !cancelled && setState((prev) => ({ key, data: prev?.data, error: e.message })));
    return () => {
      cancelled = true;
    };
  }, [key, url, bodyKey]);

  useEffect(() => {
    if (!opts.refreshMs) return;
    const id = setInterval(() => setTick((t) => t + 1), opts.refreshMs);
    return () => clearInterval(id);
  }, [opts.refreshMs]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data: state?.data, error: state?.key === key ? state?.error : undefined, loading: !!key && state?.key !== key, reload };
}
