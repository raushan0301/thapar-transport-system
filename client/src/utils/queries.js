import { supabase } from '../services/supabase';

// The database returns at most 1,000 rows per request, so totals must never be
// worked out by loading rows and counting them in the browser. These helpers ask
// the database for the number instead, which stays correct and fast at any size.

/** A query on `table` that returns only how many rows match, not the rows. */
export const countOf = (table) =>
  supabase.from(table).select('id', { count: 'exact', head: true });

/** Runs a count query built with countOf and returns the number. */
export const runCount = async (query) => {
  const { count, error } = await query;
  if (error) throw error;
  return count || 0;
};

/**
 * Quotes a value for use inside a PostgREST `or(...)` filter, where commas,
 * dots, colons and brackets would otherwise be read as part of the filter.
 */
export const filterValue = (value) => `"${String(value ?? '').replace(/["\\]/g, '\\$&')}"`;

/** Text to search for with ilike: escapes the wildcards % and _ that people type. */
export const likePattern = (text) => `%${String(text).trim().replace(/[\\%_]/g, '\\$&')}%`;

/** Today's date as YYYY-MM-DD in UTC, and the start of today and tomorrow. */
export const utcDay = () => {
  const today = new Date().toISOString().split('T')[0];
  const tomorrow = new Date(Date.parse(today) + 86400000).toISOString().split('T')[0];
  return { today, start: `${today}T00:00:00Z`, end: `${tomorrow}T00:00:00Z` };
};
