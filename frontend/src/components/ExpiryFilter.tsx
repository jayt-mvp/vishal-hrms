import { useState } from 'react';
import { Button, Divider, Group, NavLink, Popover, Stack } from '@mantine/core';
import { DatePicker } from '@mantine/dates';
import { IconChevronDown } from '@tabler/icons-react';
import { EXPIRY_WINDOWS, expiryRange, istDate, type ExpiryWindow } from '@hrms/shared';
import { fmtDate } from '../employees/data.ts';

/**
 * Certificate expiry filter (09 Dec 2026), one per certificate (medical, police verification): quick
 * choices on the left (already expired, this / next week, this / next month) or any start–end on the
 * calendar. A quick choice is sent as ?medical=thisWeek (the API works out the days); own dates as
 * ?medicalFrom= &medicalTo= (both included).
 */
export interface ExpiryFilterValue {
  preset: ExpiryWindow | null;
  range: [string | null, string | null];
}

export const EMPTY_EXPIRY: ExpiryFilterValue = { preset: null, range: [null, null] };

const PRESET_LABELS: Record<ExpiryWindow, string> = {
  expired: 'Already expired',
  thisWeek: 'This week',
  nextWeek: 'Next week',
  thisMonth: 'This month',
  nextMonth: 'Next month',
};

export const isExpirySet = (v: ExpiryFilterValue) => Boolean(v.preset || v.range[0]);

export function expiryQuery(name: 'medical' | 'police', v: ExpiryFilterValue): Record<string, string | undefined> {
  if (v.preset) return { [name]: v.preset };
  if (!v.range[0]) return {};
  return { [`${name}From`]: v.range[0], [`${name}To`]: v.range[1] ?? undefined };
}

/** In the page address: "nextMonth" or "2026-12-28~2027-01-10"; null when not set. */
export function encodeExpiry(v: ExpiryFilterValue): string | null {
  if (v.preset) return v.preset;
  return v.range[0] ? `${v.range[0]}~${v.range[1] ?? ''}` : null;
}

export function decodeExpiry(s: string | null): ExpiryFilterValue {
  if (!s) return EMPTY_EXPIRY;
  if ((EXPIRY_WINDOWS as readonly string[]).includes(s)) {
    const w = s as ExpiryWindow;
    const r = expiryRange(w, istDate());
    return { preset: w, range: w === 'expired' ? [null, null] : [r.from, r.to] };
  }
  const iso = (x: string | undefined) => (x && /^\d{4}-\d{2}-\d{2}$/.test(x) ? x : null);
  const [a, b] = s.split('~');
  return iso(a) ? { preset: null, range: [iso(a), iso(b)] } : EMPTY_EXPIRY;
}

/** "Medical: next month", "Police: 28 Dec 26 – 10 Jan 27"; null when not set. */
export function expiryLabel(name: string, v: ExpiryFilterValue): string | null {
  if (v.preset) return `${name}: ${PRESET_LABELS[v.preset].toLowerCase()}`;
  return v.range[0] ? `${name}: ${short(v.range[0])} – ${v.range[1] ? short(v.range[1]) : '…'}` : null;
}

const short = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' });

/** label: "Medical certificate" (nothing picked); short: "Medical" (in "Medical: next month"). */
export function ExpiryFilter({ label, short: name, value, onChange, fullWidth }: { label: string; short: string; value: ExpiryFilterValue; onChange: (v: ExpiryFilterValue) => void; fullWidth?: boolean }) {
  const [opened, setOpened] = useState(false);
  // month on show: follows a quick choice, otherwise wherever the user browses
  const [month, setMonth] = useState<string>(istDate());
  const text = expiryLabel(name, value) ?? label;

  const pick = (w: ExpiryWindow) => {
    const r = expiryRange(w, istDate());
    onChange({ preset: w, range: w === 'expired' ? [null, null] : [r.from, r.to] });
    setMonth(w === 'expired' ? r.to : r.from);
  };

  return (
    <Popover opened={opened} onChange={setOpened} position="bottom-start" shadow="md" withinPortal>
      <Popover.Target>
        <Button
          variant={isExpirySet(value) ? 'light' : 'default'}
          rightSection={<IconChevronDown size={14} />}
          onClick={() => {
            // open on the chosen dates (e.g. next month restored from the page address), else this month
            if (!opened) setMonth(value.range[0] ?? (value.preset === 'expired' ? expiryRange('expired', istDate()).to : istDate()));
            setOpened((o) => !o);
          }}
          fw={isExpirySet(value) ? 500 : 400}
          title={value.range[0] ? `${fmtDate(value.range[0])} – ${fmtDate(value.range[1])}` : undefined}
          fullWidth={fullWidth}
          justify={fullWidth ? 'space-between' : undefined}
        >
          {text}
        </Button>
      </Popover.Target>
      <Popover.Dropdown p="sm">
        <Group align="stretch" gap="sm" wrap="nowrap">
          <Stack gap={2} w={170} justify="space-between">
            <div>
              {EXPIRY_WINDOWS.map((w) => (
                <NavLink key={w} label={PRESET_LABELS[w]} active={value.preset === w} onClick={() => pick(w)} variant="light" style={{ borderRadius: 6 }} />
              ))}
            </div>
            <Button
              variant="subtle"
              size="compact-sm"
              justify="flex-start"
              disabled={!isExpirySet(value)}
              onClick={() => {
                onChange(EMPTY_EXPIRY);
                setMonth(istDate());
              }}
            >
              Reset
            </Button>
          </Stack>
          <Divider orientation="vertical" />
          <DatePicker
            type="range"
            allowSingleDateInRange
            value={value.range}
            onChange={(r) => onChange({ preset: null, range: r as [string | null, string | null] })}
            date={month}
            onDateChange={setMonth}
          />
        </Group>
      </Popover.Dropdown>
    </Popover>
  );
}
