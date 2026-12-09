import { useEffect, useState } from 'react';
import { Alert, Badge, Button, Group, Modal, Select, Stack, Table, Text } from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { notifications } from '@mantine/notifications';
import { IconUserCheck } from '@tabler/icons-react';
import { useNavigate } from 'react-router';
import { MAX_REJOIN_BATCH } from '@hrms/shared';
import { api, ApiError } from '../lib/api.ts';
import { useAuth } from '../auth/useAuth.ts';
import { useShifts } from '../shifts/data.ts';
import { fmtDate, useInvalidateEmployee, useLookups } from './data.ts';
import { EmployeeAvatar } from '../components/EmployeeAvatar.tsx';

/**
 * Rejoin (05 Dec 2026): exited employees called back – one person or a shutdown crew of up to 300.
 * Pick them in the Employees list (Exited) or on one employee's page, give the new joining
 * date (and the site and shift if they go somewhere else), check the list, then start. Each one
 * goes back to Draft with the same GP number; only new medical and police certificates are
 * needed, everything else is already filled in.
 * (A list of GP numbers from an Excel sheet is for the planned import – the API already accepts `uins`.)
 */

export interface RejoinPerson {
  id: string;
  name: string;
  uin: string;
}

interface Result {
  ref: string;
  id?: string;
  uin?: string;
  name?: string;
  siteCode?: string;
  photo?: string;
  ok: boolean;
  error?: string;
}
interface Reply {
  dryRun: boolean;
  started: number;
  ok: number;
  failed: number;
  results: Result[];
}

export function RejoinModal({ opened, people, onClose, onStarted }: { opened: boolean; people: RejoinPerson[]; onClose: () => void; onStarted?: () => void }) {
  const { me } = useAuth();
  const navigate = useNavigate();
  const invalidate = useInvalidateEmployee();
  const lookups = useLookups();
  const [doj, setDoj] = useState<string | null>(null);
  const [site, setSite] = useState<string | null>(null);
  const [shift, setShift] = useState<string | null>(null);
  const [checked, setChecked] = useState<Reply | null>(null);
  const [done, setDone] = useState<Reply | null>(null);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const shifts = useShifts(site ?? undefined);

  useEffect(() => {
    if (!opened) return;
    setDoj(null);
    setSite(null);
    setShift(null);
    setChecked(null);
    setDone(null);
    setErrs({});
  }, [opened]);
  // anything changed after the check → check again
  useEffect(() => setChecked(null), [doj, site, shift]);
  useEffect(() => setShift(null), [site]);

  const count = people.length;
  const siteOpts = (lookups.sites.data ?? []).filter((s) => s.active && (me?.allSites || me?.sites.includes(s.code))).map((s) => ({ value: s.code, label: `${s.code} – ${s.name}` }));
  const shiftOpts = (shifts.data ?? []).filter((s) => s.active && s.siteCode === site).map((s) => ({ value: s.id, label: s.name }));

  async function send(dryRun: boolean) {
    setBusy(true);
    setErrs({});
    try {
      const r = await api<Reply>('/employees/rejoin', {
        method: 'POST',
        body: { ids: people.map((p) => p.id), doj: doj ?? '', siteCode: site ?? '', shiftId: shift ?? '', dryRun },
      });
      if (dryRun) setChecked(r);
      else {
        setDone(r);
        invalidate();
        for (const x of r.results) if (x.ok && x.id) invalidate(x.id);
        onStarted?.();
        notifications.show({ color: r.started ? 'green' : 'red', message: r.started ? `Rejoin started for ${r.started} ${r.started === 1 ? 'person' : 'people'}` : 'Nobody could be started' });
      }
    } catch (err) {
      setErrs((err instanceof ApiError ? (err.details as { fields?: Record<string, string> })?.fields : undefined) ?? { form: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  const shown = done ?? checked;
  const okCount = shown?.results.filter((r) => r.ok).length ?? 0;
  const single = done && done.started === 1 ? done.results.find((r) => r.ok) : undefined;

  return (
    <Modal opened={opened} onClose={onClose} size="lg" title={done ? 'Rejoin started' : count === 1 ? `Rejoin – ${people[0].name}` : `Rejoin ${count} exited employees`}>
      <Stack>
        {!done && (
          <>
            <Text size="sm">
              Each person keeps their record, documents and GP number and goes back to Draft. Only <b>new medical and police verification certificates</b> are needed – those the site asks for, issued after they left; everything else is
              already filled in and can be corrected if something changed. HO approves each rejoin.
            </Text>
            {errs.form && <Alert color="red">{errs.form}</Alert>}
            <Text size="sm">
              <b>{count === 1 ? 'Employee' : `${count} employees`}:</b> {people.slice(0, 8).map((p) => `${p.name} (${p.uin})`).join(', ')}
              {count > 8 ? ` and ${count - 8} more` : ''}
            </Text>
            {errs.people && <Alert color="red" variant="light" p="xs">{errs.people}</Alert>}
            <Group grow align="flex-start">
              <DatePickerInput label="New date of joining" value={doj} onChange={setDoj} valueFormat="DD MMM YYYY" error={errs.doj} withAsterisk />
              <Select label="Site" placeholder="Same site as before" description="Only if they go to another site" data={siteOpts} value={site} onChange={setSite} clearable searchable error={errs.siteCode} />
            </Group>
            {site && <Select label="Shift" placeholder="Choose on the form later" data={shiftOpts} value={shift} onChange={setShift} clearable error={errs.shiftId} />}
            {count > MAX_REJOIN_BATCH && <Alert color="orange" variant="light">At most {MAX_REJOIN_BATCH} people at a time ({count} picked).</Alert>}
          </>
        )}

        {shown && (
          <>
            <Group gap="xs">
              <Badge color="green" variant="light">{okCount} {done ? 'started' : 'ready'}</Badge>
              {shown.results.length - okCount > 0 && <Badge color="red" variant="light">{shown.results.length - okCount} cannot rejoin</Badge>}
            </Group>
            <Table.ScrollContainer minWidth={420} mah={280}>
              <Table verticalSpacing={4} fz="sm">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Employee</Table.Th>
                    <Table.Th>Site</Table.Th>
                    <Table.Th />
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {[...shown.results].sort((a, b) => Number(a.ok) - Number(b.ok)).map((r) => (
                    <Table.Tr key={r.ref}>
                      <Table.Td>
                        <Group gap="xs" wrap="nowrap">
                          <EmployeeAvatar employee={{ id: r.id, name: r.name, photo: r.photo ?? '' }} size={26} />
                          <span>{r.name ?? '—'} <Text span ff="monospace" c="dimmed" size="xs">{r.uin || r.ref}</Text></span>
                        </Group>
                      </Table.Td>
                      <Table.Td>{r.siteCode ?? ''}</Table.Td>
                      <Table.Td>{r.ok ? <Text size="xs" c="green">{done ? 'Back to Draft' : 'Ready'}</Text> : <Text size="xs" c="red">{r.error}</Text>}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          </>
        )}

        {done ? (
          <>
            {done.started > 0 && (
              <Alert color="blue" variant="light" p="xs">
                Next, for each one: open the registration, upload the new medical and police certificates with their dates, check the details and send to HO. They are listed under Draft with a “Rejoining” badge
                {doj ? `, joining ${fmtDate(doj)}` : ''}.
              </Alert>
            )}
            <Group justify="flex-end">
              <Button variant="default" onClick={onClose}>Close</Button>
              {single?.id && <Button onClick={() => { onClose(); navigate(`/employees/${single.id}/edit`); }}>Open {single.name}'s form</Button>}
            </Group>
          </>
        ) : (
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>Cancel</Button>
            <Button variant={checked ? 'default' : 'filled'} loading={busy && !checked} disabled={!count || count > MAX_REJOIN_BATCH} onClick={() => void send(true)}>Check list</Button>
            <Button leftSection={<IconUserCheck size={16} />} loading={busy && Boolean(checked)} disabled={!checked || !okCount || !doj} onClick={() => void send(false)}>
              Start rejoin{checked ? ` (${okCount})` : ''}
            </Button>
          </Group>
        )}
      </Stack>
    </Modal>
  );
}
