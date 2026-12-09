import { useState } from 'react';
import { Button, Group, Popover, Select, Stack, Text } from '@mantine/core';
import { DatePicker } from '@mantine/dates';
import { IconFilter } from '@tabler/icons-react';
import { addDaysIso } from '@hrms/shared';
import { fmtDate } from '../employees/data.ts';

/**
 * Joining-date filter for the Employees list (09 Dec 2026): how (is, before, after, on or before, on or
 * after, in between) and the day(s) on the calendar. Sent to the API as inclusive dojFrom / dojTo.
 * Certificate expiry has its own picker (ExpiryFilter).
 */

const OPS = {
  is: 'Is',
  before: 'Is before',
  after: 'Is after',
  onOrBefore: 'Is on or before',
  onOrAfter: 'Is on or after',
  between: 'Is in between',
} as const;
type Op = keyof typeof OPS;

export interface DateFilterValue {
  op: Op;
  /** one day, or [start, end] for "Is in between" */
  date: string | null;
  range: [string | null, string | null];
}

export const EMPTY_DATE_FILTER: DateFilterValue = { op: 'is', date: null, range: [null, null] };

/** Inclusive bounds for the API, e.g. "Is before 14 Jul" → to = 13 Jul. Nothing chosen → {}. */
export function dateFilterQuery(f: DateFilterValue): Record<string, string | undefined> {
  const b = bounds(f);
  if (!b) return {};
  return { dojFrom: b.from, dojTo: b.to };
}

function bounds(f: DateFilterValue): { from?: string; to?: string } | null {
  if (f.op === 'between') {
    const [a, b] = f.range;
    return a ? { from: a, to: b ?? undefined } : null;
  }
  const d = f.date;
  if (!d) return null;
  switch (f.op) {
    case 'is':
      return { from: d, to: d };
    case 'before':
      return { to: addDaysIso(d, -1) };
    case 'after':
      return { from: addDaysIso(d, 1) };
    case 'onOrBefore':
      return { to: d };
    case 'onOrAfter':
      return { from: d };
  }
}

/** In the page address: "after:2026-07-14", "between:2026-07-14~2026-08-14"; null when not set. */
export function encodeDateFilter(f: DateFilterValue): string | null {
  if (!bounds(f)) return null;
  return f.op === 'between' ? `between:${f.range[0]}~${f.range[1] ?? ''}` : `${f.op}:${f.date}`;
}

export function decodeDateFilter(s: string | null): DateFilterValue {
  const [op, rest = ''] = (s ?? '').split(':');
  const iso = (x: string | undefined) => (x && /^\d{4}-\d{2}-\d{2}$/.test(x) ? x : null);
  if (!(op in OPS)) return EMPTY_DATE_FILTER;
  if (op === 'between') {
    const [a, b] = rest.split('~');
    return { op, date: null, range: [iso(a), iso(b)] };
  }
  return { op: op as Op, date: iso(rest), range: [null, null] };
}

/** "Joined: is after 14 Jul 2026", "Joined: 14 Jul 2026 – 14 Aug 2026"; null when not set. */
export function dateFilterLabel(f: DateFilterValue): string | null {
  if (!bounds(f)) return null;
  const what = f.op === 'between' ? `${fmtDate(f.range[0])} – ${f.range[1] ? fmtDate(f.range[1]) : '…'}` : `${f.op === 'is' ? '' : `${OPS[f.op].toLowerCase()} `}${fmtDate(f.date)}`;
  return `Joined: ${what}`;
}

export function DateFilter({ value, onChange, fullWidth }: { value: DateFilterValue; onChange: (v: DateFilterValue) => void; fullWidth?: boolean }) {
  const [opened, setOpened] = useState(false);
  const label = dateFilterLabel(value);
  // changing the operator keeps the day picked where it can
  const setOp = (op: Op) => {
    if (op === value.op) return;
    if (op === 'between') onChange({ ...value, op, range: [value.date, null] });
    else onChange({ ...value, op, date: value.op === 'between' ? value.range[0] : value.date });
  };

  return (
    <Popover opened={opened} onChange={setOpened} position="bottom-start" shadow="md" withinPortal trapFocus={false}>
      <Popover.Target>
        <Button
          variant={label ? 'light' : 'default'}
          leftSection={<IconFilter size={16} />}
          onClick={() => setOpened((o) => !o)}
          fw={label ? 500 : 400}
          c={label ? undefined : 'dimmed'}
          fullWidth={fullWidth}
          justify={fullWidth ? 'flex-start' : undefined}
        >
          {label ? (
            <Text span size="sm" fw={500}>{label}</Text>
          ) : (
            'Date of joining'
          )}
        </Button>
      </Popover.Target>
      <Popover.Dropdown>
        <Stack gap="sm">
          <Group gap="xs" justify="space-between" wrap="nowrap">
            <Group gap="xs" wrap="nowrap">
              <Text size="sm" fw={500}>Date of joining</Text>
              <Select
                aria-label="Condition"
                data={Object.entries(OPS).map(([v, l]) => ({ value: v, label: l }))}
                value={value.op}
                onChange={(v) => v && setOp(v as Op)}
                allowDeselect={false}
                comboboxProps={{ withinPortal: false }}
                w={160}
              />
            </Group>
            <Button
              variant="subtle"
              color="red"
              size="compact-sm"
              disabled={!label}
              onClick={() => {
                onChange(EMPTY_DATE_FILTER);
                setOpened(false);
              }}
            >
              Remove
            </Button>
          </Group>
          {value.op === 'between' ? (
            <DatePicker
              type="range"
              allowSingleDateInRange
              value={value.range}
              onChange={(r) => onChange({ ...value, range: r as [string | null, string | null] })}
              numberOfColumns={2}
              defaultDate={value.range[0] ?? undefined}
            />
          ) : (
            <DatePicker value={value.date} onChange={(d) => onChange({ ...value, date: d })} defaultDate={value.date ?? undefined} />
          )}
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}
