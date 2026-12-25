// The database answers with at most 1,000 rows at a time. This asks again until it has all.

const PAGE = 1000;
const AT_ONCE = 5; // requests running at the same time

/** Runs `work` on every item, a few at a time, and gives the results in the same order. */
export const inParallel = async (items, work, atOnce = AT_ONCE) => {
  const results = new Array(items.length);
  let next = 0;
  const run = async () => {
    while (next < items.length) {
      const i = next;
      next += 1;
      // eslint-disable-next-line no-await-in-loop
      results[i] = await work(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(atOnce, items.length) }, run));
  return results;
};

/**
 * Every row of a query, however many there are.
 * query: a function that gives a new query each time, with { count: 'exact' } in its select
 * and an order that ends with `id`, so that no two rows can change places between the parts.
 * onProgress(loaded, total) is called as the parts arrive.
 */
export const fetchAll = async (query, { onProgress } = {}) => {
  const first = await query().range(0, PAGE - 1);
  if (first.error) throw first.error;
  const size = first.data.length; // the database may be set to give fewer than asked for
  const total = first.count ?? size;
  let loaded = size;
  onProgress?.(loaded, total);

  const starts = [];
  for (let from = size; size > 0 && from < total; from += size) starts.push(from);
  const parts = await inParallel(starts, async (from) => {
    const { data, error } = await query().range(from, from + size - 1);
    if (error) throw error;
    loaded += data.length;
    onProgress?.(loaded, total);
    return data;
  });
  // A row added meanwhile moves the others down, so one may arrive twice
  return [...new Map([first.data, ...parts].flat().map((row) => [row.id, row])).values()];
};
