import { useMemo, useState } from 'react';
import { ActionIcon, Alert, Badge, Button, Card, Group, Loader, Menu, Modal, Select, Stack, Table, TagsInput, Text, TextInput, Tooltip } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle, IconCalendarTime, IconDots, IconFileImport, IconPencil, IconPlus, IconPower, IconSearch, IconTrash } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { DEFAULT_BREAK_MINUTES, describeVersion, normalizeTag, uniformDays, validateShift, validateShiftVersion, versionOn, type Shift, type ShiftVersion } from '@hrms/shared';
import { api, ApiError } from '../lib/api.ts';
import { useMaster } from '../components/MasterCrud.tsx';
import { todayIst } from '../employees/data.ts';
import { TimingEditor } from './TimingEditor.tsx';
import { ImportModal } from './ImportModal.tsx';
import { currentVersion, shiftSummary, useInvalidateShifts, useShiftPage } from './data.ts';
import { TablePager, usePaging } from '../components/TablePager.tsx';
import { useDebouncedValue } from '@mantine/hooks';

const TAG_COLORS: Record<string, string> = { NIGHT: 'indigo', DAY: 'yellow', GENERAL: 'gray', MALE: 'blue', FEMALE: 'pink' };
const fieldErrs = (e: unknown) => (e instanceof ApiError ? (e.details as { fields?: Record<string, string> })?.fields : undefined) ?? { form: (e as Error).message };
const newVersion = (from: string): ShiftVersion => ({ effectiveFrom: from, breakMinutes: DEFAULT_BREAK_MINUTES, days: uniformDays({ in: '08:30', out: '19:30' }, ['SUN']), note: '' });

export function TagBadges({ tags }: { tags: string[] }) {
  return <Group gap={4}>{tags.map((t) => <Badge key={t} size="xs" variant="light" color={TAG_COLORS[t] ?? 'teal'}>{t}</Badge>)}</Group>;
}

/** Shifts of every site, with dated timing revisions. */
export function ShiftsTab({ canEdit, site }: { canEdit: boolean; /** lock the list to one site (site page) */ site?: string }) {
  const sites = useMaster('sites');
  const invalidate = useInvalidateShifts();
  const [siteFilter, setSiteFilter] = useState<string | null>(site ?? null);
  const [search, setSearch] = useState('');
  const [q] = useDebouncedValue(search.trim(), 250);
  const paging = usePaging('shifts', [siteFilter, q]);
  const shifts = useShiftPage({ site: siteFilter ?? undefined, q }, paging.query);
  const [editing, setEditing] = useState<Shift | 'new' | null>(null);
  const [timings, setTimings] = useState<Shift | null>(null);
  const [importing, setImporting] = useState(false);
  const today = todayIst();

  const rows = shifts.data?.items ?? [];
  const siteName = (c: string) => sites.data?.find((s) => s.code === c)?.name ?? c;
  const toggle = async (s: Shift) => {
    try {
      await api(`/shifts/${s.id}`, { method: 'PUT', body: { active: !s.active } });
      invalidate();
    } catch (e) {
      notifications.show({ color: 'red', message: (e as Error).message });
    }
  };

  return (
    <Card p={0}>
      <Group justify="space-between" px="lg" pt="md" pb="sm" wrap="wrap" gap="sm">
        <div>
          <Group gap="xs"><Text fw={600}>Shifts</Text>{shifts.data && <Badge variant="light" color="gray">{shifts.data.activeCount}</Badge>}</Group>
          <Text size="xs" c="dimmed">Each site can have several shifts. Working hours = In to Out, break included. Revisions apply from their date.</Text>
        </div>
        <Group gap="sm">
          <TextInput placeholder="Search shift or tag" leftSection={<IconSearch size={16} />} value={search} onChange={(e) => setSearch(e.currentTarget.value)} w={190} />
          {!site && <Select placeholder="All sites" data={(sites.data ?? []).map((s) => ({ value: s.code, label: `${s.code} – ${s.name}` }))} value={siteFilter} onChange={setSiteFilter} clearable searchable w={220} />}
          {canEdit && !site && <Button variant="default" leftSection={<IconFileImport size={16} />} onClick={() => setImporting(true)}>Import timing sheet</Button>}
          {canEdit && <Button leftSection={<IconPlus size={16} />} onClick={() => setEditing('new')}>Add shift</Button>}
        </Group>
      </Group>
      <Table.ScrollContainer minWidth={900}>
        <Table highlightOnHover verticalSpacing="sm">
          <Table.Thead>
            <Table.Tr>
              <Table.Th w={190}>Site</Table.Th>
              <Table.Th>Shift</Table.Th>
              <Table.Th>Timings in force</Table.Th>
              <Table.Th w={150}>Revisions</Table.Th>
              <Table.Th w={100}>Status</Table.Th>
              {canEdit && <Table.Th w={48} />}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {shifts.isLoading && <Table.Tr><Table.Td colSpan={6}><Group justify="center" p="md"><Loader size="sm" /></Group></Table.Td></Table.Tr>}
            {shifts.data && !rows.length && (
              <Table.Tr><Table.Td colSpan={6}><Text ta="center" c="dimmed" p="md">{q ? 'No shifts match' : `No shifts yet${canEdit ? ' – add one or import the timing sheet' : ''}`}</Text></Table.Td></Table.Tr>
            )}
            {rows.map((s) => {
              const cur = currentVersion(s);
              const upcoming = s.versions.filter((v) => v.effectiveFrom > today);
              const notYet = !versionOn(s, today);
              return (
                <Table.Tr key={s.id} opacity={s.active ? 1 : 0.55}>
                  <Table.Td><Text size="sm" fw={600}>{s.siteCode}</Text><Text size="xs" c="dimmed" lineClamp={1}>{siteName(s.siteCode)}</Text></Table.Td>
                  <Table.Td><Text size="sm" fw={500}>{s.name}</Text><TagBadges tags={s.tags} /></Table.Td>
                  <Table.Td>
                    <Text size="sm">{shiftSummary(s)}</Text>
                    <Text size="xs" c="dimmed">{cur ? `${notYet ? 'Starts' : 'Since'} ${dayjs(cur.effectiveFrom).format('DD MMM YYYY')} · break ${cur.breakMinutes ?? 0} min` : ''}</Text>
                  </Table.Td>
                  <Table.Td>
                    <Text size="sm">{s.versions.length}</Text>
                    {upcoming.length > 0 && <Badge size="xs" color="blue" variant="light">Change on {dayjs(upcoming[0].effectiveFrom).format('DD MMM')}</Badge>}
                  </Table.Td>
                  <Table.Td><Badge variant="dot" color={s.active ? 'green' : 'gray'}>{s.active ? 'Active' : 'Off'}</Badge></Table.Td>
                  {canEdit && (
                    <Table.Td>
                      <Menu position="bottom-end" withinPortal>
                        <Menu.Target><ActionIcon variant="subtle" color="gray" aria-label="Actions"><IconDots size={18} /></ActionIcon></Menu.Target>
                        <Menu.Dropdown>
                          <Menu.Item leftSection={<IconCalendarTime size={16} />} onClick={() => setTimings(s)}>Change timings</Menu.Item>
                          <Menu.Item leftSection={<IconPencil size={16} />} onClick={() => setEditing(s)}>Rename / tags</Menu.Item>
                          <Menu.Item leftSection={<IconPower size={16} />} onClick={() => void toggle(s)}>{s.active ? 'Switch off' : 'Switch on'}</Menu.Item>
                        </Menu.Dropdown>
                      </Menu>
                    </Table.Td>
                  )}
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
      <TablePager paging={paging} data={shifts.data} noun="shifts" />

      <Modal opened={editing !== null} onClose={() => setEditing(null)} title={editing === 'new' ? 'Add shift' : 'Rename shift'} size={editing === 'new' ? 'xl' : 'md'}>
        {editing !== null && <ShiftForm shift={editing === 'new' ? null : editing} defaultSite={site} onDone={() => { setEditing(null); invalidate(); }} />}
      </Modal>
      <Modal opened={timings !== null} onClose={() => setTimings(null)} title={timings ? `Timings – ${timings.siteCode} ${timings.name}` : ''} size="xl">
        {timings && <TimingsForm shift={timings} onDone={() => { setTimings(null); invalidate(); }} />}
      </Modal>
      <ImportModal opened={importing} onClose={() => setImporting(false)} />
    </Card>
  );
}

function ShiftForm({ shift, onDone, defaultSite }: { shift: Shift | null; onDone: () => void; defaultSite?: string }) {
  const sites = useMaster('sites');
  const [siteCode, setSiteCode] = useState<string | null>(shift?.siteCode ?? defaultSite ?? null);
  const [name, setName] = useState(shift?.name ?? '');
  const [tags, setTags] = useState<string[]>(shift?.tags ?? []);
  const [version, setVersion] = useState<ShiftVersion>(newVersion(todayIst()));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  async function save() {
    const v = validateShift({ siteCode: siteCode ?? '', name, tags }, Boolean(shift));
    const ver = shift ? { errors: {} } : validateShiftVersion(version);
    const errs = { ...v.errors, ...ver.errors };
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      if (shift) await api(`/shifts/${shift.id}`, { method: 'PUT', body: { name, tags } });
      else await api('/shifts', { method: 'POST', body: { siteCode, name, tags, version } });
      notifications.show({ color: 'green', message: shift ? 'Shift updated' : 'Shift added' });
      onDone();
    } catch (e) {
      setErrors(fieldErrs(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Stack>
      {errors.form && <Alert color="red">{errors.form}</Alert>}
      <Group grow align="flex-start">
        <Select label="Site" data={(sites.data ?? []).filter((s) => s.active).map((s) => ({ value: s.code, label: `${s.code} – ${s.name}` }))} value={siteCode} onChange={setSiteCode} disabled={Boolean(shift)} searchable withAsterisk error={errors.siteCode} />
        <TextInput label="Shift name" placeholder="General, Night, Male…" value={name} onChange={(e) => setName(e.currentTarget.value)} withAsterisk error={errors.name} />
      </Group>
      <TagsInput
        label="Tags"
        description="Day, Night, Male, Female or anything else. Male / Female shifts are assigned by the employee's gender."
        data={['GENERAL', 'DAY', 'NIGHT', 'MALE', 'FEMALE']}
        value={tags}
        onChange={(v) => setTags(v.map(normalizeTag))}
        error={errors.tags}
      />
      {!shift && <TimingEditor value={version} onChange={setVersion} errors={errors} />}
      <Group justify="flex-end">
        <Button loading={busy} onClick={() => void save()}>{shift ? 'Save' : 'Add shift'}</Button>
      </Group>
    </Stack>
  );
}

/**
 * Revisions of one shift. Upcoming ones can be edited (date too) or deleted; the one in force today
 * can be corrected (same start date); older ones already replaced stay read-only.
 */
function TimingsForm({ shift, onDone }: { shift: Shift; onDone: () => void }) {
  const today = todayIst();
  const inForce = versionOn(shift, today);
  const base = currentVersion(shift);
  const blank = (): ShiftVersion => ({ ...(base ?? newVersion(today)), effectiveFrom: dayjs(today).add(1, 'day').format('YYYY-MM-DD'), note: '' });
  const [version, setVersion] = useState<ShiftVersion>(blank);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  /** null = list only; 'new' = new timings from a date; a date = editing that revision */
  const [mode, setMode] = useState<null | 'new' | string>(null);
  const editingInForce = mode !== null && mode !== 'new' && mode === inForce?.effectiveFrom;
  const fmt = (d: string) => dayjs(d).format('DD MMM YYYY');

  function open(next: null | 'new' | ShiftVersion) {
    setErrors({});
    if (next === null) setMode(null);
    else if (next === 'new') {
      setVersion(blank());
      setMode('new');
    } else {
      setVersion(structuredClone({ ...next, note: next.note ?? '' }));
      setMode(next.effectiveFrom);
    }
  }

  async function save() {
    const v = validateShiftVersion(version);
    setErrors(v.errors);
    if (Object.keys(v.errors).length) return;
    setBusy(true);
    try {
      if (mode === 'new') {
        await api(`/shifts/${shift.id}/versions`, { method: 'POST', body: version });
        notifications.show({ color: 'green', message: `New timings from ${fmt(version.effectiveFrom)} saved` });
      } else {
        await api(`/shifts/${shift.id}/versions/${mode}`, { method: 'PUT', body: version });
        notifications.show({ color: 'green', message: `Timings from ${fmt(version.effectiveFrom)} updated` });
      }
      onDone();
    } catch (e) {
      setErrors(fieldErrs(e));
    } finally {
      setBusy(false);
    }
  }
  async function remove(date: string) {
    try {
      await api(`/shifts/${shift.id}/versions/${date}`, { method: 'DELETE' });
      onDone();
    } catch (e) {
      notifications.show({ color: 'red', message: (e as Error).message });
    }
  }

  return (
    <Stack>
      <Table verticalSpacing="xs">
        <Table.Thead><Table.Tr><Table.Th>From</Table.Th><Table.Th>Timings</Table.Th><Table.Th>Break</Table.Th><Table.Th w={80} /></Table.Tr></Table.Thead>
        <Table.Tbody>
          {[...shift.versions].reverse().map((v) => {
            const upcoming = v.effectiveFrom > today;
            const editable = upcoming || v === inForce;
            return (
              <Table.Tr key={v.effectiveFrom} bg={mode === v.effectiveFrom ? 'var(--mantine-color-blue-0)' : undefined}>
                <Table.Td>
                  <Text size="sm" fw={500}>{fmt(v.effectiveFrom)}</Text>
                  <Badge size="xs" variant="light" color={v === inForce ? 'green' : upcoming ? 'blue' : 'gray'}>{v === inForce ? 'In force' : upcoming ? 'Upcoming' : 'Past'}</Badge>
                </Table.Td>
                <Table.Td><Text size="sm">{describeVersion(v)}</Text>{v.note && <Text size="xs" c="dimmed">{v.note}</Text>}</Table.Td>
                <Table.Td><Text size="sm">{v.breakMinutes ? `${v.breakMinutes} min` : 'None'}</Text></Table.Td>
                <Table.Td>
                  <Group gap={4} justify="flex-end" wrap="nowrap">
                    {editable && (
                      <Tooltip label={upcoming ? 'Edit timings' : 'Correct timings in force'}>
                        <ActionIcon variant="subtle" onClick={() => open(v)} aria-label={`Edit timings from ${fmt(v.effectiveFrom)}`} disabled={mode === v.effectiveFrom}>
                          <IconPencil size={16} />
                        </ActionIcon>
                      </Tooltip>
                    )}
                    {upcoming && shift.versions.length > 1 && (
                      <Tooltip label="Delete upcoming timings">
                        <ActionIcon variant="subtle" color="red" onClick={() => void remove(v.effectiveFrom)} aria-label="Delete upcoming revision"><IconTrash size={16} /></ActionIcon>
                      </Tooltip>
                    )}
                  </Group>
                </Table.Td>
              </Table.Tr>
            );
          })}
        </Table.Tbody>
      </Table>
      {mode === null ? (
        <Group justify="flex-end"><Button leftSection={<IconPlus size={16} />} onClick={() => open('new')}>New timings from a date</Button></Group>
      ) : (
        <>
          <Text fw={600} size="sm">{mode === 'new' ? 'New timings from a date' : `Edit timings from ${fmt(mode)}`}</Text>
          {editingInForce && (
            <Alert color="orange" variant="light" icon={<IconAlertTriangle size={18} />} title="Correcting timings already in force">
              This changes the timings for every day from {fmt(mode)}, including days already worked. Use it to fix a mistake. If the timings really change from a later date, cancel and add new timings from that date instead.
            </Alert>
          )}
          {errors.form && <Alert color="red">{errors.form}</Alert>}
          <TimingEditor
            value={version}
            onChange={setVersion}
            errors={errors}
            dateLocked={editingInForce}
            minDate={editingInForce ? undefined : dayjs(today).add(1, 'day').toDate()}
            dateDescription={
              editingInForce
                ? 'Stays the same for timings already in force'
                : inForce
                  ? `After ${fmt(inForce.effectiveFrom)} (in force today). Past attendance keeps the old timings.`
                  : undefined
            }
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => open(null)}>Cancel</Button>
            <Button loading={busy} onClick={() => void save()}>{mode === 'new' ? 'Save new timings' : 'Save changes'}</Button>
          </Group>
        </>
      )}
    </Stack>
  );
}

