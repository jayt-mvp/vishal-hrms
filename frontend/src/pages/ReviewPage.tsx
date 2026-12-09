import { useMemo, useState } from 'react';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Checkbox,
  Grid,
  Group,
  Loader,
  Modal,
  MultiSelect,
  Progress,
  Stack,
  Switch,
  Text,
  Textarea,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCheck, IconEye, IconEyeOff, IconRefresh, IconX } from '@tabler/icons-react';
import { Link, useNavigate, useParams } from 'react-router';
import { CHECKLIST, checklistGroupsFor, checklistKeysFor, docLabel, DOC_TYPES, FIELD_LABELS, GENDER_LABELS, type DocType, type Employee, type EmployeeField } from '@hrms/shared';
import { api, ApiError } from '../lib/api.ts';
import { ExistingMatchAlert, existingOf, type ExistingMatch } from '../employees/ExistingMatch.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { DocumentView } from '../employees/Documents.tsx';
import { DocTabs } from '../employees/DocTabs.tsx';
import { Details } from './EmployeePage.tsx';
import { StatusBadge } from '../employees/StatusBadge.tsx';
import { History } from '../employees/History.tsx';
import { WorkHistory } from '../employees/WorkHistory.tsx';
import { fmtDate, fmtDateTime, useEmployee, useInvalidateEmployee } from '../employees/data.ts';
import { EmployeeAvatar } from '../components/EmployeeAvatar.tsx';

const DOC_FOR: Record<keyof typeof CHECKLIST, DocType> = { AADHAAR: 'AADHAAR', PAN: 'PAN', BANK: 'BANK', MEDICAL: 'MEDICAL', POLICE: 'POLICE' };
const TITLE: Record<keyof typeof CHECKLIST, string> = { AADHAAR: 'Aadhaar card', PAN: 'PAN card', BANK: 'Cheque / passbook', MEDICAL: 'Medical certificate (new)', POLICE: 'Police verification (new)' };
const DATE_FIELDS = ['dob', 'medicalDate', 'medicalExpiry', 'policeDate', 'policeExpiry'];
/** "ifsc" → "IFSC", "doc:BANK" → "Cancelled cheque / …" – what Site HR changed for a rejoin */
const changedLabel = (k: string) => (k.startsWith('doc:') ? `${docLabel(k.slice(4) as DocType)} (new file)` : ((FIELD_LABELS as Record<string, string>)[k] ?? k));

/** HO Team: entered data beside the documents, one tick per field, then approve or reject. */
export function ReviewPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const q = useEmployee(id);
  const invalidate = useInvalidateEmployee();
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const [picked, setDoc] = useState<DocType | null>(null);
  const [full, setFull] = useState<{ aadhaar: string; bankAccount: string } | null>(null);
  const [override, setOverride] = useState(false);
  const [remarks, setRemarks] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [rejectRemarks, setRejectRemarks] = useState('');
  const [rejectFields, setRejectFields] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [existing, setExisting] = useState<ExistingMatch | null>(null);

  const e = q.data;
  // no PAN group when no PAN was given (PAN optional, 04 Dec 2026)
  const keys = q.data ? checklistKeysFor(q.data) : [];
  const done = keys.filter((k) => ticks[k]).length;
  const flagOptions = useMemo(
    () => [
      { group: 'Documents', items: DOC_TYPES.map((d) => ({ value: d.code, label: d.label })) },
      { group: 'Fields', items: (Object.keys(FIELD_LABELS) as EmployeeField[]).filter((f) => f !== 'registrationType').map((f) => ({ value: f, label: FIELD_LABELS[f] })) },
    ],
    [],
  );

  if (q.isLoading) return <Loader />;
  if (q.isError || !e) return <Alert color="red">{(q.error as Error)?.message}</Alert>;
  // a rejoin opens on the new medical certificate – the KYC documents were checked when they first joined
  const doc: DocType = picked ?? DOC_FOR[checklistGroupsFor(e)[0] ?? 'AADHAAR'];
  const lastPeriod = e.previousService?.at(-1);
  const otherChanges = (e.rejoin?.changed ?? []).filter((k) => !['medicalDate', 'medicalExpiry', 'policeDate', 'policeExpiry', 'doc:MEDICAL', 'doc:POLICE'].includes(k));

  const shown = (field: string): string => {
    if (field === 'aadhaar') return full?.aadhaar ? full.aadhaar.replace(/(\d{4})(?=\d)/g, '$1 ') : e.aadhaarMasked;
    if (field === 'bankAccount') return full?.bankAccount ?? e.bankAccountMasked;
    if (DATE_FIELDS.includes(field)) return fmtDate(String((e as unknown as Record<string, unknown>)[field] ?? ''));
    if (field === 'gender') return e.gender ? GENDER_LABELS[e.gender as keyof typeof GENDER_LABELS] : '—';
    return String((e as unknown as Record<string, unknown>)[field] ?? '') || '—';
  };

  async function reveal() {
    try {
      setFull(await api<{ aadhaar: string; bankAccount: string }>(`/employees/${e!.id}/pii`));
    } catch (x) {
      notifications.show({ color: 'red', message: (x as Error).message });
    }
  }

  async function decide(kind: 'approve' | 'reject') {
    setBusy(true);
    setErr(null);
    setExisting(null);
    try {
      const r =
        kind === 'approve'
          ? await api<Employee>(`/employees/${e!.id}/approve`, { method: 'POST', body: { checklist: ticks, override: override && done < keys.length, remarks } })
          : await api<Employee>(`/employees/${e!.id}/reject`, { method: 'POST', body: { remarks: rejectRemarks, fields: rejectFields } });
      invalidate(e!.id);
      notifications.show(
        kind === 'reject'
          ? { color: 'orange', title: 'Sent back to Site HR', message: `${r.name} was rejected with your remarks` }
          : e!.rejoin
            ? { color: 'green', title: `Rejoin approved – ${r.uin}`, message: `${r.name} keeps ${r.uin} and joins on ${fmtDate(r.doj)}. Site HR can enrol them on the biometric machine again.`, autoClose: 8000 }
            : { color: 'green', title: `Approved – ${r.uin}`, message: `${r.name} is now employee ${r.uin}. Site HR can enrol them on the biometric machine.`, autoClose: 8000 },
      );
      navigate('/approvals');
    } catch (x) {
      setErr(x instanceof ApiError ? x.message : String(x));
      setExisting(existingOf(x));
    } finally {
      setBusy(false);
    }
  }

  const pending = e.status === 'PENDING_APPROVAL';
  const canApprove = pending && (done === keys.length || (override && remarks.trim().length > 0));

  return (
    <>
      <PageHeader
        title={`Review: ${e.name}`}
        avatar={<EmployeeAvatar employee={e} size={56} enlarge />}
        crumb="Review"
        subtitle={`${e.siteCode} · ${e.company} · submitted ${fmtDateTime(e.submittedAt)}${e.submitCount > 1 ? ` · submission ${e.submitCount}` : ''}`}
        actions={<Group gap="xs"><StatusBadge status={e.status} size="lg" />{e.registrationType === 'EXISTING' && <Badge size="lg" variant="outline">Keeps {e.existingUin}</Badge>}{e.rejoin && <Badge size="lg" color="grape" variant="light">Rejoin · keeps {e.uin}</Badge>}</Group>}
      />
      {e.rejoin && (
        <Alert color="grape" icon={<IconRefresh />} mb="md" title={`Rejoin of ${e.uin} – joining again on ${fmtDate(e.doj)}${e.siteCode !== e.rejoin.fromSite ? ` at ${e.siteCode} (was ${e.rejoin.fromSite})` : ''}`}>
          <Text size="sm">
            Worked {lastPeriod ? `${fmtDate(lastPeriod.doj)} – ${fmtDate(lastPeriod.exitDate)}` : 'here before'}
            {e.rejoin.lastExit.reason ? ` (left: ${e.rejoin.lastExit.reason})` : ''}. Check the new medical and police certificates – they must be issued after {fmtDate(e.rejoin.lastExit.date)}.
            {otherChanges.length
              ? ` Site HR also changed: ${otherChanges.map(changedLabel).join(', ')} – those checks are included below.`
              : ' Nothing else was changed; the KYC details were checked when they first joined.'}
          </Text>
        </Alert>
      )}
      {!pending && (
        <Alert color="blue" mb="md">This registration is not waiting for approval. <Anchor component={Link} to={`/employees/${e.id}`}>Open the employee</Anchor></Alert>
      )}
      {e.rejection && pending && (
        <Alert color="orange" mb="md" title={`Previously rejected by ${e.rejection.by}`}>“{e.rejection.remarks}” – check that it was fixed.</Alert>
      )}
      {existing ? <ExistingMatchAlert match={existing} /> : err && <Alert color="red" mb="md">{err}</Alert>}

      <Grid gutter="lg">
        <Grid.Col span={{ base: 12, lg: 5 }}>
          <Stack>
            <Card>
              <Group justify="space-between" mb="xs">
                <Title order={5}>Verification checklist</Title>
                <Button size="xs" variant="subtle" leftSection={full ? <IconEyeOff size={14} /> : <IconEye size={14} />} onClick={() => (full ? setFull(null) : void reveal())}>
                  {full ? 'Hide full numbers' : 'Show full numbers'}
                </Button>
              </Group>
              <Text size="xs" c="dimmed" mb="sm">Tick each value only if it matches the document on the right. Viewing full numbers is recorded in the audit trail.</Text>
              <Progress value={(done / keys.length) * 100} size="sm" mb="md" color={done === keys.length ? 'green' : 'brand'} />
              <Stack gap="md">
                {checklistGroupsFor(e).map((group) => (
                  <div key={group}>
                    <Group justify="space-between" mb={4}>
                      <Text fw={600} size="sm">{TITLE[group]}</Text>
                      <Anchor size="xs" onClick={() => setDoc(DOC_FOR[group])}>Show document</Anchor>
                    </Group>
                    {CHECKLIST[group].map((item) => {
                      const k = `${group}.${item.field}`;
                      return (
                        <Checkbox
                          key={k}
                          mb={6}
                          checked={Boolean(ticks[k])}
                          onChange={(ev) => {
                            const checked = ev.currentTarget.checked; // read now – React clears the event before the updater runs
                            setTicks((t) => ({ ...t, [k]: checked }));
                          }}
                          disabled={!pending}
                          onFocus={() => setDoc(DOC_FOR[group])}
                          label={
                            <Group gap={6} wrap="nowrap">
                              <Text size="sm" c="dimmed" w={130}>{item.label}</Text>
                              <Text size="sm" fw={500} ff={['aadhaar', 'pan', 'bankAccount', 'ifsc'].includes(item.field) ? 'monospace' : undefined}>{shown(item.field)}</Text>
                            </Group>
                          }
                        />
                      );
                    })}
                  </div>
                ))}
              </Stack>
            </Card>

            {pending && (
              <Card>
                <Title order={5} mb="sm">Decision</Title>
                <Stack gap="sm">
                  {done < keys.length && (
                    <Switch
                      label="Approve with override"
                      description={`${keys.length - done} field(s) not ticked – an override needs a remark and is flagged in reports`}
                      checked={override}
                      onChange={(ev) => setOverride(ev.currentTarget.checked)}
                    />
                  )}
                  {(override || done === keys.length) && (
                    <Textarea label={override ? 'Override remark' : 'Remark (optional)'} withAsterisk={override} autosize minRows={2} value={remarks} onChange={(ev) => setRemarks(ev.currentTarget.value)} />
                  )}
                  <Group grow>
                    <Button color="red" variant="light" leftSection={<IconX size={16} />} onClick={() => setRejecting(true)}>Reject</Button>
                    <Button color="green" leftSection={<IconCheck size={16} />} disabled={!canApprove} loading={busy} onClick={() => void decide('approve')}>
                      {e.rejoin ? `Approve rejoin (keeps ${e.uin})` : e.registrationType === 'EXISTING' ? `Approve (keeps ${e.existingUin})` : 'Approve & issue number'}
                    </Button>
                  </Group>
                </Stack>
              </Card>
            )}
          </Stack>
        </Grid.Col>

        <Grid.Col span={{ base: 12, lg: 7 }}>
          <Card style={{ position: 'sticky', top: 16 }}>
            <DocTabs value={doc} onChange={setDoc} uploaded={(d) => Boolean(e.docs[d])} />
            {e.docs[doc] ? <DocumentView key={doc} employeeId={e.id} doc={doc} /> : <Alert color="orange">Not uploaded</Alert>}
          </Card>
        </Grid.Col>
      </Grid>

      <Title order={4} mt="xl" mb="sm">All details</Title>
      <Details e={e} />
      {(e.previousService?.length ?? 0) > 0 && (
        <Card mt="md" maw={1100}>
          <Title order={5} mb="sm">Work history</Title>
          <WorkHistory e={e} />
        </Card>
      )}
      <Card mt="md" maw={1000}>
        <Title order={5} mb="sm">Activity log</Title>
        <History employeeId={e.id} />
      </Card>

      <Modal opened={rejecting} onClose={() => setRejecting(false)} title="Reject and send back to Site HR" size="lg">
        <Stack>
          <Textarea label="What needs fixing" placeholder="e.g. Name on PAN does not match Aadhaar; upload a clearer passbook page" withAsterisk autosize minRows={3} value={rejectRemarks} onChange={(ev) => setRejectRemarks(ev.currentTarget.value)} />
          <MultiSelect label="Flag fields and documents" description="Site HR sees these highlighted" data={flagOptions} value={rejectFields} onChange={setRejectFields} searchable clearable />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setRejecting(false)}>Cancel</Button>
            <Button color="red" loading={busy} disabled={!rejectRemarks.trim()} onClick={() => void decide('reject')}>Reject</Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
