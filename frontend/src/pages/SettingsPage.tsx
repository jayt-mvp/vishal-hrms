import { useEffect, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  Divider,
  Group,
  Loader,
  Modal,
  MultiSelect,
  NumberInput,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Tabs,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle, IconClockHour4, IconPlus, IconReceiptTax, IconTrash } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import {
  SKILL_LABELS,
  SKILL_LEVELS,
  validateAttendanceRules,
  validateStatutory,
  type AttendanceRules,
  type PtSlab,
  type StatutoryRates,
} from '@hrms/shared';
import { api, ApiError } from '../lib/api.ts';
import { PageHeader } from '../components/PageHeader.tsx';
import { useAuth } from '../auth/useAuth.ts';

const fieldErrs = (e: Error) => (e instanceof ApiError ? (e.details as { fields?: Record<string, string> })?.fields : undefined) ?? { form: e.message };
const rupee = (n: number | null | undefined) => (n === null || n === undefined ? '—' : `₹${n.toLocaleString('en-IN')}`);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// ---------------- Attendance rules ----------------

function AttendanceTab({ canEdit }: { canEdit: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['settings', 'attendance'], queryFn: () => api<AttendanceRules>('/settings/attendance') });
  const [form, setForm] = useState<Record<string, unknown>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => {
    if (q.data) setForm({ ...q.data });
  }, [q.data]);

  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => api<AttendanceRules>('/settings/attendance', { method: 'PUT', body }),
    onSuccess: () => {
      notifications.show({ color: 'green', message: 'Attendance rules saved' });
      void qc.invalidateQueries({ queryKey: ['settings', 'attendance'] });
    },
    onError: (e) => setErrors(fieldErrs(e)),
  });

  if (q.isLoading) return <Loader />;
  const num = (k: string, label: string, description: string, o: { min?: number; max?: number; step?: number; suffix?: string } = {}) => (
    <NumberInput
      label={label}
      description={description}
      value={(form[k] as number) ?? ''}
      onChange={(v) => setForm((f) => ({ ...f, [k]: v }))}
      min={o.min ?? 0}
      max={o.max}
      step={o.step ?? 1}
      decimalScale={o.step && o.step < 1 ? 2 : 0}
      suffix={o.suffix}
      error={errors[k]}
      disabled={!canEdit}
    />
  );

  return (
    <Card maw={880}>
      <Title order={4} mb={4}>Attendance rules</Title>
      <Text size="sm" c="dimmed" mb="md">
        Late, early leave and overtime follow each employee's shift (Sites → Shifts, In to Out). Half day and absent go by hours worked, first IN to last OUT. These rules apply to every site.
      </Text>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const { errors: errs } = validateAttendanceRules(form);
          setErrors(errs);
          if (!Object.keys(errs).length) save.mutate(form);
        }}
      >
        <Stack>
          {errors.form && <Alert color="red">{errors.form}</Alert>}
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            {num('graceMinutes', 'Late after', "Minutes after the shift's In time", { max: 120, suffix: ' min' })}
            {num('earlyLeaveMinutes', 'Early leave allowed', "Minutes before the shift's Out time that still count as a full day", { max: 120, suffix: ' min' })}
            {num('halfDayBelowHours', 'Half day below', 'Worked less than this = Half day', { min: 0.5, max: 24, step: 0.25, suffix: ' h' })}
            {num('absentBelowHours', 'Absent below', 'Worked less than this = Absent (must be below the half-day limit)', { max: 24, step: 0.25, suffix: ' h' })}
            {num('minOtMinutes', 'Minimum overtime', "Time after the shift's Out time shorter than this is not overtime", { max: 240, suffix: ' min' })}
            {num('lateMarksPerHalfDay', 'Late marks per half-day cut', 'Late marks in a month that cost half a day (0 = never)', { max: 31 })}
          </SimpleGrid>
          {typeof form.halfDayBelowHours === 'number' && typeof form.absentBelowHours === 'number' && form.absentBelowHours < form.halfDayBelowHours && (
            <Alert variant="light" color="gray" p="xs">
              <Text size="sm">
                Worked <b>{form.halfDayBelowHours} h or more</b> = Present · <b>{form.absentBelowHours} h to under {form.halfDayBelowHours} h</b> = Half day · <b>under {form.absentBelowHours} h</b> = Absent
              </Text>
            </Alert>
          )}
          {/* <Alert variant="light" color="orange" icon={<IconAlertTriangle size={18} />} title="Only one punch in a day – fixed rule">
            <Text size="sm">
              A day with only an IN or only an OUT is marked <b>Pending (Single Punch)</b>, the same as a missed punch: it needs a
              correction approved by Site HR and then HO HR. No hours or overtime count while it is pending, and a day still
              pending at the payroll cutoff becomes Absent.
            </Text>
          </Alert> */}
          <Group justify="space-between">
            <Text size="xs" c="dimmed">{q.data?.updatedAt ? `Last saved ${dayjs(q.data.updatedAt).format('DD MMM YYYY, HH:mm')} by ${q.data.updatedBy}` : 'Default values – not saved yet'}</Text>
            {canEdit && <Button type="submit" loading={save.isPending}>Save rules</Button>}
          </Group>
        </Stack>
      </form>
    </Card>
  );
}

// ---------------- Statutory rates ----------------

interface StatutoryView {
  today: string;
  current: StatutoryRates | null;
  versions: StatutoryRates[];
  defaults: Omit<StatutoryRates, 'effectiveFrom' | 'createdAt' | 'createdBy'>;
}
type Draft = Omit<StatutoryRates, 'createdAt' | 'createdBy'>;

function RatesForm({ initial, onClose, minDate }: { initial: Draft; onClose: () => void; minDate: string | null }) {
  const qc = useQueryClient();
  const [d, setD] = useState<Draft>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: (body: Draft) => api('/settings/statutory', { method: 'POST', body }),
    onSuccess: () => {
      notifications.show({ color: 'green', message: `Rates effective ${dayjs(d.effectiveFrom).format('DD MMM YYYY')} saved` });
      void qc.invalidateQueries({ queryKey: ['settings', 'statutory'] });
      onClose();
    },
    onError: (e) => setErrors(fieldErrs(e)),
  });
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((cur) => ({ ...cur, [k]: v }));
  const nested = <K extends 'pf' | 'esic' | 'lwf'>(k: K, field: string, v: unknown) => setD((cur) => ({ ...cur, [k]: { ...cur[k], [field]: v } }));
  const slabs = d.pt.slabs;
  const setSlab = (i: number, patch: Partial<PtSlab>) => set('pt', { slabs: slabs.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const n = (v: number | string) => (v === '' ? (undefined as unknown as number) : Number(v));

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const { errors: errs } = validateStatutory(d as unknown as Record<string, unknown>);
        setErrors(errs);
        if (!Object.keys(errs).length) save.mutate(d);
      }}
    >
      <Stack>
        {errors.form && <Alert color="red">{errors.form}</Alert>}
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <DatePickerInput
            label="Effective from"
            description={minDate ? `Must be after ${dayjs(minDate).format('DD MMM YYYY')} (rates in force today)` : 'First version – any date'}
            value={d.effectiveFrom || null}
            onChange={(v) => set('effectiveFrom', v ?? '')}
            minDate={minDate ? dayjs(minDate).add(1, 'day').toDate() : undefined}
            valueFormat="DD MMM YYYY"
            error={errors.effectiveFrom}
            withAsterisk
          />
          <TextInput label="Note" placeholder="e.g. Gujarat minimum wage notification Apr 2026" value={d.note} onChange={(e) => set('note', e.currentTarget.value)} />
        </SimpleGrid>

        <Divider label="Provident Fund (PF)" labelPosition="left" />
        <SimpleGrid cols={{ base: 2, sm: 4 }}>
          <NumberInput label="Employee %" value={d.pf.employeePct} onChange={(v) => nested('pf', 'employeePct', n(v))} decimalScale={2} error={errors['pf.employeePct']} />
          <NumberInput label="Employer %" value={d.pf.employerPct} onChange={(v) => nested('pf', 'employerPct', n(v))} decimalScale={2} error={errors['pf.employerPct']} />
          <NumberInput label="Wage ceiling ₹" value={d.pf.wageCeiling} onChange={(v) => nested('pf', 'wageCeiling', n(v))} thousandSeparator="," error={errors['pf.wageCeiling']} />
          <Switch label="Cap at ceiling" checked={d.pf.capAtCeiling} onChange={(e) => nested('pf', 'capAtCeiling', e.currentTarget.checked)} mt={30} />
        </SimpleGrid>

        <Divider label="ESIC" labelPosition="left" />
        <SimpleGrid cols={{ base: 2, sm: 3 }}>
          <NumberInput label="Employee %" value={d.esic.employeePct} onChange={(v) => nested('esic', 'employeePct', n(v))} decimalScale={2} error={errors['esic.employeePct']} />
          <NumberInput label="Employer %" value={d.esic.employerPct} onChange={(v) => nested('esic', 'employerPct', n(v))} decimalScale={2} error={errors['esic.employerPct']} />
          <NumberInput label="Applies if gross ≤ ₹" value={d.esic.grossCeiling} onChange={(v) => nested('esic', 'grossCeiling', n(v))} thousandSeparator="," error={errors['esic.grossCeiling']} />
        </SimpleGrid>

        <Divider label="Professional Tax – Gujarat (monthly gross slabs)" labelPosition="left" />
        {errors['pt.slabs'] && <Text size="sm" c="red">{errors['pt.slabs']}</Text>}
        <Stack gap="xs">
          {slabs.map((s, i) => (
            <Group key={i} gap="xs" wrap="nowrap" align="flex-end">
              <NumberInput label={i === 0 ? 'From ₹' : undefined} value={s.from} onChange={(v) => setSlab(i, { from: n(v) })} thousandSeparator="," w={140} />
              <NumberInput label={i === 0 ? 'To ₹ (blank = no limit)' : undefined} value={s.to ?? ''} onChange={(v) => setSlab(i, { to: v === '' ? null : Number(v) })} thousandSeparator="," w={180} />
              <NumberInput label={i === 0 ? 'PT ₹ / month' : undefined} value={s.amount} onChange={(v) => setSlab(i, { amount: n(v) })} w={140} />
              <ActionIcon variant="subtle" color="red" mb={4} onClick={() => set('pt', { slabs: slabs.filter((_, j) => j !== i) })} aria-label="Remove slab" disabled={slabs.length === 1}>
                <IconTrash size={16} />
              </ActionIcon>
            </Group>
          ))}
          <Button variant="subtle" size="xs" leftSection={<IconPlus size={14} />} w="fit-content" onClick={() => set('pt', { slabs: [...slabs, { from: (slabs[slabs.length - 1]?.to ?? 0) + 1, to: null, amount: 0 }] })}>
            Add slab
          </Button>
        </Stack>

        <Divider label="Labour Welfare Fund – Gujarat" labelPosition="left" />
        <SimpleGrid cols={{ base: 2, sm: 3 }}>
          <NumberInput label="Employee ₹" value={d.lwf.employee} onChange={(v) => nested('lwf', 'employee', n(v))} error={errors['lwf.employee']} />
          <NumberInput label="Employer ₹" value={d.lwf.employer} onChange={(v) => nested('lwf', 'employer', n(v))} error={errors['lwf.employer']} />
          <MultiSelect
            label="Deducted in"
            data={MONTHS.map((m, i) => ({ value: String(i + 1), label: m }))}
            value={d.lwf.months.map(String)}
            onChange={(v) => nested('lwf', 'months', v.map(Number))}
            error={errors['lwf.months']}
          />
        </SimpleGrid>

        <Divider label="Gujarat minimum daily wage" labelPosition="left" />
        <SimpleGrid cols={{ base: 2, sm: 4 }}>
          {SKILL_LEVELS.map((k) => (
            <NumberInput
              key={k}
              label={`${SKILL_LABELS[k]} ₹/day`}
              value={d.minWages[k] ?? ''}
              onChange={(v) => set('minWages', { ...d.minWages, [k]: v === '' ? null : Number(v) })}
              decimalScale={2}
              error={errors[`minWages.${k}`]}
              placeholder="Not set"
            />
          ))}
        </SimpleGrid>
        <NumberInput label="Overtime pay multiplier" description="Factories Act: twice the ordinary rate" value={d.otMultiplier} onChange={(v) => set('otMultiplier', n(v))} step={0.25} decimalScale={2} min={1} max={3} maw={260} error={errors.otMultiplier} />

        <Group justify="flex-end" mt="xs">
          <Button variant="default" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={save.isPending}>Save rates</Button>
        </Group>
      </Stack>
    </form>
  );
}

function StatutoryTab({ canEdit }: { canEdit: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['settings', 'statutory'], queryFn: () => api<StatutoryView>('/settings/statutory') });
  const [draft, setDraft] = useState<Draft | null>(null);
  const del = useMutation({
    mutationFn: (date: string) => api(`/settings/statutory/${date}`, { method: 'DELETE' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['settings', 'statutory'] }),
    onError: (e) => notifications.show({ color: 'red', message: e.message }),
  });
  if (q.isLoading || !q.data) return <Loader />;
  const { today, current, versions, defaults } = q.data;
  const cur = current;
  const missingWages = cur && SKILL_LEVELS.filter((k) => cur.minWages[k] === null);

  const startNew = () => {
    const base = cur ?? { ...defaults, effectiveFrom: '' };
    setDraft({ ...base, effectiveFrom: cur ? dayjs(today).add(1, 'day').format('YYYY-MM-DD') : today, note: '' } as Draft);
  };
  const status = (v: StatutoryRates) =>
    v.effectiveFrom === cur?.effectiveFrom ? <Badge color="green" variant="light">In force</Badge> : v.effectiveFrom > today ? <Badge color="blue" variant="light">Upcoming</Badge> : <Badge color="gray" variant="light">Past</Badge>;

  return (
    <Stack>
      {!cur && (
        <Alert color="orange" variant="light" title="No statutory rates yet">
          Payroll needs PF, ESIC, PT, LWF and minimum wages. Start from the defaults (plan.md 2.6) and enter the current Gujarat minimum wages.
        </Alert>
      )}
      {missingWages && missingWages.length > 0 && (
        <Alert color="orange" variant="light">Minimum wages not entered for: {missingWages.map((k) => SKILL_LABELS[k]).join(', ')}. Add a new version with them.</Alert>
      )}

      {cur && (
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }}>
          <Card className="ve-kpi" data-tone="brand">
            <Text size="sm" c="dimmed">PF</Text>
            <Text fw={600} fz="lg">{cur.pf.employeePct}% + {cur.pf.employerPct}%</Text>
            <Text size="xs" c="dimmed">Ceiling {rupee(cur.pf.wageCeiling)}{cur.pf.capAtCeiling ? ' (capped)' : ''}</Text>
          </Card>
          <Card>
            <Text size="sm" c="dimmed">ESIC</Text>
            <Text fw={600} fz="lg">{cur.esic.employeePct}% + {cur.esic.employerPct}%</Text>
            <Text size="xs" c="dimmed">If gross ≤ {rupee(cur.esic.grossCeiling)}</Text>
          </Card>
          <Card>
            <Text size="sm" c="dimmed">Professional tax</Text>
            {cur.pt.slabs.map((s, i) => (
              <Text key={i} size="sm">{rupee(s.from)}{s.to === null ? '+' : `–${rupee(s.to)}`}: <b>{rupee(s.amount)}</b></Text>
            ))}
          </Card>
          <Card>
            <Text size="sm" c="dimmed">LWF</Text>
            <Text fw={600} fz="lg">{rupee(cur.lwf.employee)} + {rupee(cur.lwf.employer)}</Text>
            <Text size="xs" c="dimmed">In {cur.lwf.months.map((m) => MONTHS[m - 1]).join(' & ') || '—'}</Text>
          </Card>
        </SimpleGrid>
      )}

      <Card p={0}>
        <Group justify="space-between" px="lg" pt="md" pb="sm">
          <div>
            <Text fw={600}>Rate versions</Text>
            <Text size="xs" c="dimmed">Each version applies from its date. Rates already in force are never edited – add a new version instead.</Text>
          </div>
          {canEdit && <Button leftSection={<IconPlus size={16} />} onClick={startNew}>{cur ? 'New version' : 'Set up rates'}</Button>}
        </Group>
        <Table.ScrollContainer minWidth={820}>
          <Table verticalSpacing="sm" highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Effective from</Table.Th>
                <Table.Th>Status</Table.Th>
                <Table.Th>Minimum wage / day</Table.Th>
                <Table.Th>OT</Table.Th>
                <Table.Th>Note</Table.Th>
                {canEdit && <Table.Th w={48} />}
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {!versions.length && <Table.Tr><Table.Td colSpan={6}><Text c="dimmed" ta="center" p="md" size="sm">No versions yet</Text></Table.Td></Table.Tr>}
              {versions.map((v) => (
                <Table.Tr key={v.effectiveFrom}>
                  <Table.Td><Text size="sm" fw={500}>{dayjs(v.effectiveFrom).format('DD MMM YYYY')}</Text><Text size="xs" c="dimmed">by {v.createdBy}</Text></Table.Td>
                  <Table.Td>{status(v)}</Table.Td>
                  <Table.Td><Text size="xs">{SKILL_LEVELS.map((k) => `${SKILL_LABELS[k]} ${rupee(v.minWages[k])}`).join(' · ')}</Text></Table.Td>
                  <Table.Td><Text size="sm">×{v.otMultiplier}</Text></Table.Td>
                  <Table.Td><Text size="sm">{v.note || '—'}</Text></Table.Td>
                  {canEdit && (
                    <Table.Td>
                      {v.effectiveFrom > today && (
                        <ActionIcon variant="subtle" color="red" onClick={() => del.mutate(v.effectiveFrom)} aria-label="Delete upcoming version" loading={del.isPending}>
                          <IconTrash size={16} />
                        </ActionIcon>
                      )}
                    </Table.Td>
                  )}
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      </Card>

      <Modal opened={draft !== null} onClose={() => setDraft(null)} title={cur ? 'New statutory rate version' : 'Set up statutory rates'} size="xl">
        {draft && <RatesForm initial={draft} onClose={() => setDraft(null)} minDate={cur?.effectiveFrom ?? null} />}
      </Modal>
    </Stack>
  );
}

export function SettingsPage() {
  const { can } = useAuth();
  const canEdit = can('settings.manage');
  return (
    <>
      <PageHeader title="Settings" subtitle="Attendance rules and statutory rates used by attendance and payroll" />
      <Tabs defaultValue="attendance" keepMounted={false}>
        <Tabs.List mb="md">
          <Tabs.Tab value="attendance" leftSection={<IconClockHour4 size={16} />}>Attendance rules</Tabs.Tab>
          <Tabs.Tab value="statutory" leftSection={<IconReceiptTax size={16} />}>Statutory rates</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="attendance"><AttendanceTab canEdit={canEdit} /></Tabs.Panel>
        <Tabs.Panel value="statutory"><StatutoryTab canEdit={canEdit} /></Tabs.Panel>
      </Tabs>
    </>
  );
}
