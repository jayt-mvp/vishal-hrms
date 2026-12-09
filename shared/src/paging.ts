/**
 * Paged lists. Every list endpoint takes ?page=1&pageSize=20 and answers with a Page.
 * Page sizes are fixed so the screens and the API agree.
 */
export const PAGE_SIZES = [10, 20, 50, 100, 200] as const;
export type PageSize = (typeof PAGE_SIZES)[number];
export const DEFAULT_PAGE_SIZE: PageSize = 20;

export interface Paging {
  page: number;
  pageSize: PageSize;
}

export interface Page<T> {
  items: T[];
  /** Rows matching the filters, across all pages */
  total: number;
  /** 1-based; moved back to the last page when it runs past the end */
  page: number;
  pageSize: PageSize;
  pages: number;
}

export const isPageSize = (n: number): n is PageSize => (PAGE_SIZES as readonly number[]).includes(n);

/**
 * Reads page / pageSize from a query string. Returns an error message for bad values,
 * or null paging when neither is given (callers decide whether that means "all rows" or the default page).
 */
export function readPaging(query: Record<string, string | undefined>): { paging: Paging | null; error?: string } {
  const p = query.page;
  const s = query.pageSize;
  if (p === undefined && s === undefined) return { paging: null };
  const page = p === undefined || p === '' ? 1 : Number(p);
  const pageSize = s === undefined || s === '' ? DEFAULT_PAGE_SIZE : Number(s);
  if (!Number.isInteger(page) || page < 1) return { paging: null, error: 'page must be 1 or more' };
  if (!isPageSize(pageSize)) return { paging: null, error: `pageSize must be one of ${PAGE_SIZES.join(', ')}` };
  return { paging: { page, pageSize } };
}

/** Cuts one page out of an already filtered and sorted list. */
export function paginate<T>(rows: readonly T[], paging: Paging = { page: 1, pageSize: DEFAULT_PAGE_SIZE }): Page<T> {
  const pages = Math.max(1, Math.ceil(rows.length / paging.pageSize));
  const page = Math.min(paging.page, pages);
  const start = (page - 1) * paging.pageSize;
  return { items: rows.slice(start, start + paging.pageSize), total: rows.length, page, pageSize: paging.pageSize, pages };
}

/** Case-insensitive "contains" over a few text fields. */
export function matchesSearch(q: string | undefined, ...fields: (string | number | null | undefined)[]): boolean {
  const s = (q ?? '').trim().toLowerCase();
  if (!s) return true;
  return fields.some((f) => f !== null && f !== undefined && String(f).toLowerCase().includes(s));
}
