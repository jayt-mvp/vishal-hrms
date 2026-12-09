import { useEffect, useState } from 'react';
import { Group, Pagination, Select, Text } from '@mantine/core';
import { DEFAULT_PAGE_SIZE, PAGE_SIZES, isPageSize, paginate, type Page, type PageSize } from '@hrms/shared';

const storageKey = (table: string) => `ve-hrms:page-size:${table}`;

function savedSize(table: string): PageSize {
  try {
    const n = Number(localStorage.getItem(storageKey(table)));
    return isPageSize(n) ? n : DEFAULT_PAGE_SIZE;
  } catch {
    return DEFAULT_PAGE_SIZE;
  }
}

/**
 * Page and page size for one table. The size is remembered per table in this browser;
 * the page goes back to 1 whenever a filter in `resetOn` changes.
 */
export function usePaging(table: string, resetOn: readonly unknown[] = []) {
  const [page, setPage] = useState(1);
  const [pageSize, setSize] = useState<PageSize>(() => savedSize(table));
  const resetKey = JSON.stringify(resetOn);
  useEffect(() => setPage(1), [resetKey]);
  const setPageSize = (s: PageSize) => {
    setSize(s);
    setPage(1);
    try {
      localStorage.setItem(storageKey(table), String(s));
    } catch {
      /* private window – keep it for this visit only */
    }
  };
  return { page, pageSize, setPage, setPageSize, query: { page: String(page), pageSize: String(pageSize) } };
}

export type Paging = ReturnType<typeof usePaging>;

/** For tables whose rows are already on the screen (previews, summaries). */
export function useLocalPage<T>(rows: readonly T[], paging: Paging): Page<T> {
  return paginate(rows, { page: paging.page, pageSize: paging.pageSize });
}

/** "Showing 21–40 of 132" · rows per page (10/20/50/100/200) · page numbers. Sits under a table. */
export function TablePager({ paging, data, noun = 'rows' }: { paging: Paging; data: Pick<Page<unknown>, 'total' | 'page' | 'pages' | 'pageSize'> | undefined; noun?: string }) {
  // After deleting the last row of the last page, step back to the new last page.
  const { setPage } = paging;
  const pages = data?.pages;
  useEffect(() => {
    if (pages && paging.page > pages) setPage(pages);
  }, [pages, paging.page, setPage]);
  if (!data || data.total === 0) return null;
  const from = (data.page - 1) * data.pageSize + 1;
  const to = Math.min(data.total, data.page * data.pageSize);
  return (
    <Group justify="space-between" px="lg" py="sm" gap="sm" wrap="wrap" style={{ borderTop: '1px solid var(--mantine-color-gray-2)' }}>
      <Group gap="sm" wrap="nowrap">
        <Text size="sm" c="dimmed">
          Showing <b>{from}–{to}</b> of <b>{data.total}</b> {noun}
        </Text>
        <Select
          aria-label="Rows per page"
          size="xs"
          w={110}
          data={PAGE_SIZES.map((s) => ({ value: String(s), label: `${s} / page` }))}
          value={String(paging.pageSize)}
          onChange={(v) => v && paging.setPageSize(Number(v) as PageSize)}
          allowDeselect={false}
          comboboxProps={{ withinPortal: true }}
        />
      </Group>
      {data.pages > 1 && <Pagination size="sm" total={data.pages} value={data.page} onChange={paging.setPage} siblings={1} boundaries={1} withEdges />}
    </Group>
  );
}
