import { ActionIcon, Badge, Group, NumberInput, Stack, Switch, Table, Text, TextInput, Tooltip } from '@mantine/core';
import { DatePickerInput, TimeInput } from '@mantine/dates';
import { IconCopy } from '@tabler/icons-react';
import { fmtHours, isOvernight, spanMinutes, WEEKDAYS, WEEKDAY_SHORT, type ShiftDay, type ShiftVersion, type Weekday } from '@hrms/shared';

const ORDER: Weekday[] = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
const valid = (t: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);

/** Timings per weekday (or off), the break (not deducted), and the date they apply from. */
export function TimingEditor({
  value,
  onChange,
  errors = {},
  minDate,
  dateDescription,
  dateLocked,
}: {
  value: ShiftVersion;
  onChange: (v: ShiftVersion) => void;
  errors?: Record<string, string>;
  minDate?: Date;
  dateDescription?: string;
  /** start date shown but not changeable (correcting timings already in force) */
  dateLocked?: boolean;
}) {
  const setDay = (w: Weekday, d: ShiftDay | null) => onChange({ ...value, days: { ...value.days, [w]: d } });
  const copyToAll = (from: Weekday) => {
    const d = value.days[from];
    if (!d) return;
    onChange({ ...value, days: Object.fromEntries(WEEKDAYS.map((w) => [w, value.days[w] ? { ...d } : null])) as ShiftVersion['days'] });
  };
  const err = (k: string) => errors[k] ?? errors[`version.${k}`];
  return (
    <Stack gap="sm">
      <Group grow align="flex-start">
        <DatePickerInput
          label="Effective from"
          description={dateDescription}
          value={value.effectiveFrom || null}
          onChange={(v) => onChange({ ...value, effectiveFrom: v ?? '' })}
          minDate={minDate}
          disabled={dateLocked}
          valueFormat="DD MMM YYYY"
          error={err('effectiveFrom')}
          withAsterisk
        />
        <NumberInput
          label="Break"
          description="Shown inside the shift hours (In → Out)"
          value={value.breakMinutes ?? ''}
          // an emptied box stays empty (no break) instead of jumping back to 0
          onChange={(v) => onChange({ ...value, breakMinutes: v === '' ? null : Number(v) })}
          placeholder="None"
          min={0}
          max={180}
          suffix=" min"
          error={err('breakMinutes')}
        />
      </Group>
      {err('days') && <Text size="sm" c="red">{err('days')}</Text>}
      <Table verticalSpacing={6} withRowBorders={false}>
        <Table.Thead>
          <Table.Tr>
            <Table.Th w={110}>Day</Table.Th>
            <Table.Th>In</Table.Th>
            <Table.Th>Out</Table.Th>
            <Table.Th w={170}>Shift hours</Table.Th>
            <Table.Th w={40} />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {ORDER.map((w) => {
            const d = value.days[w];
            const ok = d && valid(d.in) && valid(d.out) && d.in !== d.out;
            return (
              <Table.Tr key={w}>
                <Table.Td>
                  <Switch size="sm" label={WEEKDAY_SHORT[w]} checked={Boolean(d)} onChange={(e) => setDay(w, e.currentTarget.checked ? { in: '08:30', out: '19:30' } : null)} />
                </Table.Td>
                {d ? (
                  <>
                    <Table.Td><TimeInput size="xs" value={d.in} onChange={(e) => setDay(w, { ...d, in: e.currentTarget.value })} error={Boolean(err(`days.${w}`))} /></Table.Td>
                    <Table.Td><TimeInput size="xs" value={d.out} onChange={(e) => setDay(w, { ...d, out: e.currentTarget.value })} error={Boolean(err(`days.${w}`))} /></Table.Td>
                    <Table.Td>
                      {ok ? (
                        <Group gap={6}>
                          <Text size="sm">{fmtHours(spanMinutes(d))}</Text>
                          {value.breakMinutes ? <Text size="xs" c="dimmed">incl. {value.breakMinutes} min break</Text> : null}
                          {isOvernight(d) && <Badge size="xs" color="indigo" variant="light">Next day</Badge>}
                        </Group>
                      ) : (
                        <Text size="xs" c="red">{err(`days.${w}`) ?? 'Check times'}</Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Tooltip label="Copy to all working days">
                        <ActionIcon variant="subtle" size="sm" onClick={() => copyToAll(w)} aria-label={`Copy ${WEEKDAY_SHORT[w]} to all working days`}><IconCopy size={14} /></ActionIcon>
                      </Tooltip>
                    </Table.Td>
                  </>
                ) : (
                  <Table.Td colSpan={4}><Text size="sm" c="dimmed">Weekly off</Text></Table.Td>
                )}
              </Table.Tr>
            );
          })}
        </Table.Tbody>
      </Table>
      <TextInput label="Note" placeholder="e.g. Rev01 – winter timings" value={value.note} onChange={(e) => onChange({ ...value, note: e.currentTarget.value })} />
    </Stack>
  );
}
