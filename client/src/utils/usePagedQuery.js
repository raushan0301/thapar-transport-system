import { useCallback, useEffect, useRef, useState } from 'react';

export const PAGE_SIZE = 20;

/**
 * Loads one page of a list at a time, with the total from the database.
 *
 * buildQuery receives `{ count: 'exact' }` select options and must return a
 * Supabase query (with filters and order, but no range). It is rebuilt whenever
 * `deps` change, which also returns to the first page.
 */
const usePagedQuery = (buildQuery, deps, { enabled = true, pageSize = PAGE_SIZE } = {}) => {
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const requestId = useRef(0);
  const build = useRef(buildQuery);
  build.current = buildQuery;

  // Back to the first page when the filters change
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setPage(0), deps);

  const load = useCallback(async () => {
    if (!enabled) return;
    const id = ++requestId.current;
    setLoading(true);
    const from = page * pageSize;
    const { data, count, error: queryError } = await build
      .current({ count: 'exact' })
      .range(from, from + pageSize - 1);
    if (id !== requestId.current) return; // a newer request has started
    if (queryError) {
      setError(queryError);
      setRows([]);
    } else {
      setError(null);
      setRows(data || []);
      setTotal(count || 0);
    }
    setLoading(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, page, pageSize, ...deps]);

  useEffect(() => {
    load();
  }, [load]);

  return { rows, total, page, setPage, pageSize, loading, error, reload: load };
};

export default usePagedQuery;

/** The value, updated only after it has stopped changing for `delay` ms (for search boxes). */
export const useDebounced = (value, delay = 300) => {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
};
