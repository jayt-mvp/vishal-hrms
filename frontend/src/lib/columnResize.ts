/**
 * Resizable columns for every table in the app.
 *
 * Each header cell gets a thin drag handle on its right edge. Dragging it changes that column's
 * width; the other columns keep theirs and the table scrolls sideways if it gets wider than the
 * card. Widths are remembered in this browser per table (tables with the same column headings
 * share widths). Double-click a handle to go back to automatic widths.
 *
 * Installed once in main.tsx and applied to tables as they appear, so new tables need no code.
 * A table can opt out with data-no-resize.
 */

const PREFIX = 've-hrms:cols:';
const MIN_WIDTH = 48;

const headerCells = (table: HTMLTableElement): HTMLTableCellElement[] => {
  const rows = table.tHead?.rows;
  return rows && rows.length ? [...rows[rows.length - 1].cells] : [];
};

const labelOf = (th: HTMLTableCellElement) => (th.textContent ?? '').replace(/\s+/g, ' ').trim() || '·';
const keyOf = (table: HTMLTableElement) => PREFIX + headerCells(table).map(labelOf).join('|');

function read(key: string): number[] | null {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null');
    return Array.isArray(v) && v.every((n) => typeof n === 'number') ? v : null;
  } catch {
    return null;
  }
}
function write(key: string, widths: number[] | null) {
  try {
    if (widths) localStorage.setItem(key, JSON.stringify(widths.map(Math.round)));
    else localStorage.removeItem(key);
  } catch {
    /* storage blocked – widths last for this visit only */
  }
}

/** Fixed layout with explicit widths: a column only changes when its own handle is dragged. */
function apply(table: HTMLTableElement, widths: number[]) {
  const cells = headerCells(table);
  cells.forEach((c, i) => {
    if (c.dataset.origWidth === undefined) c.dataset.origWidth = c.style.width;
    c.style.width = `${widths[i]}px`;
  });
  table.style.tableLayout = 'fixed';
  table.style.width = `${widths.reduce((a, b) => a + b, 0)}px`;
  table.style.minWidth = '100%';
  table.classList.add('ve-cols-fixed');
  table.dataset.colsKey = keyOf(table);
}

function reset(table: HTMLTableElement) {
  for (const c of headerCells(table)) {
    c.style.width = c.dataset.origWidth ?? '';
    delete c.dataset.origWidth;
  }
  table.style.tableLayout = '';
  table.style.width = '';
  table.style.minWidth = '';
  table.classList.remove('ve-cols-fixed');
  delete table.dataset.colsKey;
}

const measured = (table: HTMLTableElement) => headerCells(table).map((c) => c.getBoundingClientRect().width);

function startDrag(e: PointerEvent, handle: HTMLElement) {
  const th = handle.parentElement as HTMLTableCellElement;
  const table = th.closest('table');
  if (!table || e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  const cells = headerCells(table);
  const index = cells.indexOf(th);
  const widths = measured(table);
  apply(table, widths);
  const startX = e.clientX;
  const start = widths[index];
  handle.classList.add('is-active');
  document.body.classList.add('ve-col-resizing');
  handle.setPointerCapture(e.pointerId);

  const move = (ev: PointerEvent) => {
    widths[index] = Math.max(MIN_WIDTH, start + ev.clientX - startX);
    apply(table, widths);
  };
  const end = () => {
    handle.removeEventListener('pointermove', move);
    handle.removeEventListener('pointerup', end);
    handle.removeEventListener('pointercancel', end);
    handle.classList.remove('is-active');
    document.body.classList.remove('ve-col-resizing');
    write(keyOf(table), widths);
  };
  handle.addEventListener('pointermove', move);
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
}

function addHandle(th: HTMLTableCellElement) {
  const h = document.createElement('span');
  h.className = 've-col-resize';
  h.setAttribute('role', 'separator');
  h.setAttribute('aria-orientation', 'vertical');
  h.title = 'Drag to resize · double-click for automatic width';
  h.addEventListener('pointerdown', (e) => startDrag(e, h));
  h.addEventListener('click', (e) => e.stopPropagation()); // never trigger a row / header click
  h.addEventListener('dblclick', (e) => {
    e.stopPropagation();
    const table = th.closest('table');
    if (!table) return;
    write(keyOf(table), null);
    reset(table);
  });
  th.appendChild(h);
}

function enhance(table: HTMLTableElement) {
  if (table.hasAttribute('data-no-resize')) return;
  const cells = headerCells(table);
  if (!cells.length) return;
  for (const th of cells) if (!th.querySelector(':scope > .ve-col-resize')) addHandle(th);
  // Saved widths: apply once per heading set (headings can change, e.g. an edit column appears)
  const key = keyOf(table);
  if (table.dataset.colsKey === key) return;
  const saved = read(key);
  if (saved && saved.length === cells.length) apply(table, saved);
  else if (table.dataset.colsKey) reset(table);
}

export function installColumnResize() {
  let queued = false;
  const scan = () => {
    queued = false;
    document.querySelectorAll('table').forEach((t) => enhance(t));
  };
  const queue = () => {
    if (queued) return;
    queued = true;
    // right after React's DOM update and before paint (animation frames pause in background tabs)
    queueMicrotask(scan);
  };
  new MutationObserver((records) => {
    // ignore our own handle insertions
    if (records.every((r) => [...r.addedNodes].every((n) => n instanceof HTMLElement && n.classList.contains('ve-col-resize')) && !r.removedNodes.length)) return;
    queue();
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
  queue();
}
