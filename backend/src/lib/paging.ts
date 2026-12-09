import { DEFAULT_PAGE_SIZE, paginate, readPaging, type Page, type Paging } from '@hrms/shared';
import { badRequest } from './http.ts';

/** page / pageSize from the query; the default page when absent. Bad values → 400. */
export function pagingOf(query: Record<string, string | undefined>): Paging {
  return optionalPaging(query) ?? { page: 1, pageSize: DEFAULT_PAGE_SIZE };
}

/** null when the caller asked for no paging (full list – used by dropdowns). */
export function optionalPaging(query: Record<string, string | undefined>): Paging | null {
  const { paging, error } = readPaging(query);
  if (error) throw badRequest(error, { fields: { pageSize: error } });
  return paging;
}

export function pageOf<T>(rows: readonly T[], query: Record<string, string | undefined>): Page<T> {
  return paginate(rows, pagingOf(query));
}
