import { useState, type ReactNode } from 'react';
import { Alert, Badge, Button, Card, Group, Loader, Modal, Select, SimpleGrid, Stack, Tabs, Text, TextInput, Title } from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle, IconBriefcase, IconCalendarOff, IconCalendarStats, IconClockHour4, IconEdit, IconFiles, IconGitPullRequest, IconHistory, IconId, IconLogout, IconRefresh, IconShieldCheck, IconTrash, IconX } from '@tabler/icons-react';
import { Link, useNavigate, useParams } from 'react-router';
import { CATEGORY_LABELS, CORRECTABLE_STATUSES, EDITABLE_STATUSES, EMPLOYEE_DOC_MAX_BYTES, EMPLOYEE_DOC_MIME_TYPES, EMPLOYEE_DOC_TYPES, FIELD_LABELS, GENDER_LABELS, NOMINEE_RELATION_LABELS, periodRecorded, SKILL_LABELS, docLabel, siteNeeds, type DocType, type Employee } from '@hrms/shared';
import { shiftLabel, useShifts } from '../shifts/data.ts';
import { api, ApiError } from '../lib/api.ts';
import { PageHeader } from '../components/PageHeader.tsx';
import { useAuth } from '../auth/useAuth.ts';
import { StatusBadge } from '../employees/StatusBadge.tsx';
import { CompanyBadge } from '../components/CompanyBadge.tsx';
import { EmployeeAvatar } from '../components/EmployeeAvatar.tsx';
import { AvatarWithChange } from '../kyc/ChangePhoto.tsx';
import { EmployeeCode } from '../employees/EmployeeCode.tsx';
import { DocumentList } from '../employees/Documents.tsx';
import { DocumentsPanel } from '../components/DocumentsPanel.tsx';
import { History } from '../employees/History.tsx';
import { WorkHistory } from '../employees/WorkHistory.tsx';
import { PiiValue } from '../employees/PiiReveal.tsx';
import { CR_STATUS } from '../employees/ChangeRequest.tsx';
import { ageFrom, fmtDate, fmtDateTime, todayIst, useEmployee, useInvalidateEmployee, useLookups } from '../employees/data.ts';
import { DeleteModal, ExitModal, useCancelExit, useEmployeeActions, type ActionTarget } from '../employees/EmployeeActions.tsx';
import { RejoinModal } from '../employees/Rejoin.tsx';

function Section({ title, rows }: { title: string; rows: [string, ReactNode][] }) {
  return (
    <Card>
      <Title order={5} mb="xs">{title}</Title>
      {rows.map(([k, v]) => (
        <Group key={k} gap="sm" wrap="nowrap" align="flex-start" py={4}>
          <Text size="sm" c="dimmed" w={170} style={{ flexShrink: 0 }}>{k}</Text>
          {typeof v === 'string' || v == null ? <Text size="sm">{v || '—'}</Text> : v}
        </Group>
      ))}
    </Card>
  );
}

const expiring = (d: string) => {
  if (!d) return null;
  const days = Math.round((Date.parse(d) - Date.parse(todayIst())) / 86400000);
  if (days < 0) return <Badge color="red" size="xs" ml={6}>Expired</Badge>;
  if (days <= 30) return <Badge color="orange" size="xs" ml={6}>{days} days left</Badge>;
  return null;
};

export function Details({ e }: { e: Employee }) {
  const l = useLookups();
  const d = l.designation(e.designationId);
  const shifts = useShifts(e.siteCode).data ?? [];
  const shiftText = (id: string) => {
    const s = shifts.find((x) => x.id === id);
    return s ? shiftLabel(s) : id ? 'Unknown shift' : '';
  };
  const history = e.shiftHistory ?? [];
  return (
    <SimpleGrid cols={{ base: 1, lg: 2 }}>
      <Section
        title="Personal"
        rows={[
          ['Name', e.name],
          ["Father's / spouse's name", e.fatherOrSpouseName],
          ['Gender', e.gender ? GENDER_LABELS[e.gender as keyof typeof GENDER_LABELS] : ''],
          ['Date of birth', `${fmtDate(e.dob)}${ageFrom(e.dob) !== null ? ` · ${ageFrom(e.dob)} years` : ''}`],
          ['Mobile', e.mobile],
          ['Emergency contact', `${e.emergencyName} · ${e.emergencyMobile}`],
          ['Nominee', e.nomineeName ? `${e.nomineeName}${e.nomineeRelation ? ` (${NOMINEE_RELATION_LABELS[e.nomineeRelation]})` : ''} · ${e.nomineeMobile || '—'}` : '—'],
          ["Nominee's Aadhaar", <PiiValue employeeId={e.id} field="nomineeAadhaar" masked={e.nomineeAadhaarMasked ?? ''} />],
        ]}
      />
      <Section
        title="KYC & bank"
        rows={[
          ['Aadhaar', <PiiValue employeeId={e.id} field="aadhaar" masked={e.aadhaarMasked} />],
          ['PAN', e.pan],
          ['Passport', e.passportNumber || ''],
          ['Bank account', <PiiValue employeeId={e.id} field="bankAccount" masked={e.bankAccountMasked} />],
          ['IFSC · bank', `${e.ifsc} · ${e.bankName}`],
          ['Account holder', e.accountHolderName],
          ['PF number', e.pfNumber || '—'],
          ['UAN · ESIC IP', `${e.uan || '—'} · ${e.esicIp || '—'}`],
        ]}
      />
      <Section
        title="Employment"
        rows={[
          ['Company · site', `${e.company} · ${e.siteCode} – ${l.siteName(e.siteCode)}`],
          ['Designation', d ? d.name : ''],
          ['Category · skill', `${e.category ? CATEGORY_LABELS[e.category] : '—'} · ${e.skill ? SKILL_LABELS[e.skill as keyof typeof SKILL_LABELS] : '—'}`],
          ['Contractor', l.contractorName(e.contractorId)],
          ['Shift', shiftText(e.shiftId)],
          ...(history.length > 1
            ? ([['Shift history', <>{history.map((h) => <Text key={h.from} size="sm">From {fmtDate(h.from)}: {shifts.find((x) => x.id === h.shiftId)?.name ?? '—'}</Text>)}</>]] as [string, ReactNode][])
            : []),
          ['Date of joining', fmtDate(e.doj)],
          ['Daily wage', e.dailyWage ? `₹${e.dailyWage}` : ''],
          ...(e.exit ? ([[e.status === 'EXITED' ? 'Date of exit' : 'Leaving on', `${fmtDate(e.exit.date)} – ${e.exit.reason}`]] as [string, ReactNode][]) : []),
        ]}
      />
      <Section
        title="Compliance & address"
        rows={[
          ['Medical certificate', <>{fmtDate(e.medicalDate)} → {fmtDate(e.medicalExpiry)}{expiring(e.medicalExpiry)}</>],
          ['Police verification', <>{fmtDate(e.policeDate)} → {fmtDate(e.policeExpiry)}{expiring(e.policeExpiry)}</>],
          ['Current address', e.currentAddress],
          ['Permanent address', e.permanentAddress],
        ]}
      />
    </SimpleGrid>
  );
}

export function EmployeePage() {
  const { id } = useParams();
  const { can } = useAuth();
  const q = useEmployee(id);
  const invalidate = useInvalidateEmployee();
  const [exitFor, setExitFor] = useState<ActionTarget | null>(null);
  const [deleteFor, setDeleteFor] = useState<ActionTarget | null>(null);
  const actions = useEmployeeActions();
  const { cancel: cancelExit, busy } = useCancelExit();
  const sites = useLookups().sites.data;
  const navigate = useNavigate();
  const [shiftOpen, setShiftOpen] = useState(false);
  const [newShift, setNewShift] = useState<string | null>(null);
  const [shiftFrom, setShiftFrom] = useState<string | null>(null);
  const [shiftErr, setShiftErr] = useState<Record<string, string>>({});
  const [rejoinOpen, setRejoinOpen] = useState(false);
  const [cancelRejoinOpen, setCancelRejoinOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelBusy, setCancelBusy] = useState(false);
  const siteShifts = (useShifts(q.data?.siteCode).data ?? []).filter((x) => x.siteCode === q.data?.siteCode && x.active);

  if (q.isLoading) return <Loader />;
  if (q.isError || !q.data) return <Alert color="red">{(q.error as Error)?.message}</Alert>;
  const e = q.data;
  const editable = EDITABLE_STATUSES.includes(e.status) && can('employee.edit');

  async function changeShift() {
    try {
      await api(`/employees/${e.id}/shift`, { method: 'POST', body: { shiftId: newShift, from: shiftFrom } });
      notifications.show({ color: 'green', message: 'Shift changed' });
      setShiftOpen(false);
      invalidate(e.id);
    } catch (err) {
      setShiftErr((err instanceof ApiError ? (err.details as { fields?: Record<string, string> })?.fields : undefined) ?? { form: (err as Error).message });
    }
  }

  async function cancelRejoin() {
    setCancelBusy(true);
    try {
      await api(`/employees/${e.id}/rejoin/cancel`, { method: 'POST', body: { reason: cancelReason.trim() } });
      notifications.show({ color: 'green', message: `Rejoin cancelled – ${e.name} is back to Exited as before` });
      setCancelRejoinOpen(false);
      invalidate(e.id);
    } catch (err) {
      notifications.show({ color: 'red', message: (err as Error).message });
    } finally {
      setCancelBusy(false);
    }
  }

  /** periods in the Work history tab: finished ones + the record's own when not written yet */
  const periods = (e.previousService?.length ?? 0) + (e.doj && !periodRecorded(e) ? 1 : 0);
  const working = e.status === 'APPROVED' || e.status === 'ACTIVE';
  const scheduledExit = working && e.exit ? e.exit : null;
  const target: ActionTarget = { id: e.id, name: e.name || 'Unnamed draft', uin: e.uin, status: e.status, exitDate: e.exit?.date ?? '', exitReason: e.exit?.reason, removed: Boolean(e.removed), rejoining: Boolean(e.rejoin) };

  return (
    <>
      <PageHeader
        title={e.name || 'Unnamed draft'}
        crumb="Employee"
        subtitle={`${e.siteCode}${sites?.find((x) => x.code === e.siteCode)?.name ? ` – ${sites.find((x) => x.code === e.siteCode)!.name}` : ''}${e.submittedAt ? ` · submitted ${fmtDateTime(e.submittedAt)}` : ''}`}
        avatar={<AvatarWithChange employee={e}><EmployeeAvatar employee={e} size={56} enlarge /></AvatarWithChange>}
        titleBefore={e.uin ? <EmployeeCode code={e.uin} /> : undefined}
        titleAfter={
          <Group gap={6} wrap="nowrap">
            <StatusBadge status={e.status} size="lg" />
            <CompanyBadge code={e.company} size="lg" />
          </Group>
        }
        actions={
          <Group gap="xs">
            {editable && <Button component={Link} to={`/employees/${e.id}/edit`} leftSection={<IconEdit size={16} />}>{e.status === 'REJECTED' ? 'Fix & resubmit' : e.rejoin ? 'Continue rejoin' : 'Continue registration'}</Button>}
            {actions.canRejoin(target) && (
              <Button leftSection={<IconRefresh size={16} />} onClick={() => setRejoinOpen(true)}>Rejoin</Button>
            )}
            {e.changeRequest && <Badge size="lg" variant="light" color={CR_STATUS[e.changeRequest.status].color}>{CR_STATUS[e.changeRequest.status].label}</Badge>}
            {CORRECTABLE_STATUSES.includes(e.status) && can('employee.correct') && (
              <Button component={Link} to={`/employees/${e.id}/edit?step=2`} variant="default" leftSection={<IconEdit size={16} />}>Edit details</Button>
            )}
            {CORRECTABLE_STATUSES.includes(e.status) && can('employee.edit') && !can('employee.correct') && (
              <Button
                component={Link}
                to={e.changeRequest?.status === 'PENDING' ? `/change-requests/${e.id}` : `/employees/${e.id}/edit?step=2`}
                variant="default"
                leftSection={<IconGitPullRequest size={16} />}
              >
                {e.changeRequest?.status === 'PENDING' ? 'View change request' : e.changeRequest?.status === 'DRAFT' ? 'Continue change request' : 'Request a change'}
              </Button>
            )}
            {e.status === 'PENDING_APPROVAL' && can('kyc.approve') && <Button component={Link} to={`/approvals/${e.id}`} leftSection={<IconShieldCheck size={16} />}>Review</Button>}
            {(e.status === 'APPROVED' || e.status === 'ACTIVE') && can('employee.edit') && siteShifts.length > 1 && (
              <Button variant="default" leftSection={<IconClockHour4 size={16} />} onClick={() => { setShiftErr({}); setShiftOpen(true); }}>Change shift</Button>
            )}
            {actions.canExit(target) && (
              <Button variant="default" color="red" leftSection={<IconLogout size={16} />} onClick={() => setExitFor(target)}>{scheduledExit ? 'Change exit date' : 'Mark exit'}</Button>
            )}
            {actions.canDelete(target) && (
              <Button variant="default" color="red" leftSection={<IconTrash size={16} />} onClick={() => setDeleteFor(target)}>
                {e.status === 'DRAFT' ? 'Delete draft' : 'Remove from lists'}
              </Button>
            )}
          </Group>
        }
      />
      {e.rejoin && (
        <Alert color="grape" icon={<IconRefresh />} mb="md" title={`Rejoining – joining again on ${fmtDate(e.doj)}${e.siteCode !== e.rejoin.fromSite ? ` at ${e.siteCode} (was ${e.rejoin.fromSite})` : ''}`}>
          <Group justify="space-between" wrap="nowrap" align="flex-start">
            <Text size="sm">
              Left on {fmtDate(e.rejoin.lastExit.date)}{e.rejoin.lastExit.reason ? ` (${e.rejoin.lastExit.reason})` : ''}. Same GP number {e.uin} and documents. Needs new medical and police verification certificates (those the site asks for), issued after{' '}
              {fmtDate(e.rejoin.lastExit.date)}; other details only if something changed. HO approves the rejoin. Started by {e.rejoin.byName}, {fmtDateTime(e.rejoin.startedAt)}.
            </Text>
            {EDITABLE_STATUSES.includes(e.status) && can('employee.edit') && (
              <Button size="xs" style={{ flexShrink: 0 }} variant="default" leftSection={<IconX size={14} />} onClick={() => { setCancelReason(''); setCancelRejoinOpen(true); }}>Cancel rejoin</Button>
            )}
          </Group>
        </Alert>
      )}
      {e.status === 'REJECTED' && e.rejection && (
        <Alert color="red" icon={<IconAlertTriangle />} title={`Rejected by ${e.rejection.by} · ${fmtDateTime(e.rejection.at)}`} mb="md">
          {e.rejection.remarks}
          {e.rejection.fields.length > 0 && <Text size="sm" mt={4}>Check: {e.rejection.fields.map((f) => (FIELD_LABELS as Record<string, string>)[f] ?? docLabel(f as DocType)).join(', ')}</Text>}
        </Alert>
      )}
      {e.changeRequest?.status === 'PENDING' && can('employee.change.approve') && (
        <Alert color="orange" icon={<IconGitPullRequest />} mb="md" title={`Change requested by ${e.changeRequest.requestedByName} · ${fmtDateTime(e.changeRequest.submittedAt)}`}>
          <Group justify="space-between" wrap="nowrap" align="flex-start">
            <Text size="sm">“{e.changeRequest.reason}”</Text>
            <Button size="xs" component={Link} to={`/change-requests/${e.id}`} leftSection={<IconGitPullRequest size={14} />}>Review</Button>
          </Group>
        </Alert>
      )}
      {e.changeRequest?.status === 'REJECTED' && can('employee.edit') && e.changeRequest.decision && (
        <Alert color="red" icon={<IconX />} mb="md" title={`Change request rejected by ${e.changeRequest.decision.byName} · ${fmtDateTime(e.changeRequest.decision.at)}`}>
          “{e.changeRequest.decision.remarks}” – use Request a change to fix and send it again.
        </Alert>
      )}
      {scheduledExit && (
        <Alert color="orange" icon={<IconLogout />} mb="md" title={`Leaving on ${fmtDate(scheduledExit.date)}`}>
          <Group justify="space-between" wrap="nowrap" align="flex-start">
            <Text size="sm">
              Works until then and is marked Exited automatically on that day (checked every 24 hours, just after midnight). “{scheduledExit.reason}” – set by {scheduledExit.by}, {fmtDateTime(scheduledExit.at)}.
            </Text>
            {can('employee.edit') && (
              <Button size="xs" variant="default" leftSection={<IconCalendarOff size={14} />} loading={busy} onClick={() => void cancelExit(target)}>Cancel exit</Button>
            )}
          </Group>
        </Alert>
      )}
      {e.removed && (
        <Alert color="gray" icon={<IconTrash />} mb="md" title={`Removed from the lists by ${e.removed.by} · ${fmtDateTime(e.removed.at)}`}>
          “{e.removed.reason}” – the record is kept for statutory retention and no longer appears in the Employees list.
        </Alert>
      )}
      {e.approval?.override && (
        <Alert color="orange" mb="md" title="Approved with override">{e.approval.remarks}</Alert>
      )}
      <Tabs defaultValue="details" keepMounted={false}>
        <Tabs.List mb="md">
          <Tabs.Tab value="details" leftSection={<IconId size={16} />}>Details</Tabs.Tab>
          <Tabs.Tab value="documents" leftSection={<IconFiles size={16} />}>Documents</Tabs.Tab>
          <Tabs.Tab value="work" leftSection={<IconBriefcase size={16} />}>Work history{periods > 1 ? ` (${periods})` : ''}</Tabs.Tab>
          {/* every change to the record, who made it and when (was "History") */}
          <Tabs.Tab value="history" leftSection={<IconHistory size={16} />}>Activity log</Tabs.Tab>
          <Tabs.Tab value="attendance" leftSection={<IconCalendarStats size={16} />}>Attendance</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="details"><Details e={e} /></Tabs.Panel>
        <Tabs.Panel value="documents">
          <Stack maw={1000}>
            <Card maw={820}>
              <Title order={5} mb="xs">KYC documents</Title>
              <DocumentList grouped employee={e} editable={editable} needs={siteNeeds(sites?.find((s) => s.code === e.siteCode))} />
            </Card>
            <div>
              <Title order={5} mb="xs">Other documents</Title>
              <DocumentsPanel
                base={`/employees/${e.id}/other-documents`}
                queryKey={['employee-other-docs', e.id]}
                pagingKey="employee-other-documents"
                types={EMPLOYEE_DOC_TYPES}
                canEdit={can('document.upload') && !e.removed}
                canRotate={(can('document.upload') || can('kyc.verify')) && !e.removed}
                intro="Bond, salary agreement, appointment letter and any other papers for this employee – any number, at any time."
                empty="No other documents yet."
                numberHint="Bond / agreement / certificate number, if any"
                titlePlaceholder="e.g. Salary agreement 2026"
                mimeTypes={EMPLOYEE_DOC_MIME_TYPES}
                maxBytes={EMPLOYEE_DOC_MAX_BYTES}
                addTitle="Add employee document"
                owner={e.name || 'this employee'}
                onChanged={() => invalidate(e.id)}
              />
            </div>
          </Stack>
        </Tabs.Panel>
        <Tabs.Panel value="work">
          <Card maw={1100}>
            <Text size="sm" c="dimmed" mb="sm">Every period worked with the group – written when the employee is marked exited, so it stays when they come back.</Text>
            <WorkHistory e={e} />
          </Card>
        </Tabs.Panel>
        <Tabs.Panel value="history"><Card maw={1000}><History employeeId={e.id} maxHeight="max(360px, calc(100dvh - 320px))" /></Card></Tabs.Panel>
        <Tabs.Panel value="attendance">
          <Alert color="gray" maw={640}>Daily punches from the biometric machines show here once attendance sync is built (Phase 4).</Alert>
        </Tabs.Panel>
      </Tabs>

      <Modal opened={shiftOpen} onClose={() => setShiftOpen(false)} title={`Change shift – ${e.name}`}>
        <Stack>
          {shiftErr.form && <Alert color="red">{shiftErr.form}</Alert>}
          <Select
            label="New shift"
            data={siteShifts.filter((x) => x.id !== e.shiftId).map((x) => ({ value: x.id, label: shiftLabel(x) }))}
            value={newShift}
            onChange={setNewShift}
            error={shiftErr.shiftId}
            withAsterisk
          />
          <DatePickerInput label="From" description="Attendance before this date keeps the current shift" value={shiftFrom} onChange={setShiftFrom} valueFormat="DD MMM YYYY" error={shiftErr.from} withAsterisk />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setShiftOpen(false)}>Cancel</Button>
            <Button disabled={!newShift || !shiftFrom} onClick={() => void changeShift()}>Change shift</Button>
          </Group>
        </Stack>
      </Modal>

      <Modal opened={cancelRejoinOpen} onClose={() => setCancelRejoinOpen(false)} title={`Cancel the rejoin of ${e.name}?`}>
        <Stack>
          <Text size="sm">
            The record goes back to Exited exactly as it was before the rejoin started – the old joining and exit dates, site and certificates. Anything changed for the rejoin is undone (it stays in the history).
          </Text>
          <TextInput label="Reason (optional)" placeholder="e.g. Did not report for the shutdown" value={cancelReason} onChange={(ev) => setCancelReason(ev.currentTarget.value)} data-autofocus />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setCancelRejoinOpen(false)}>Keep the rejoin</Button>
            <Button color="red" loading={cancelBusy} onClick={() => void cancelRejoin()}>Cancel rejoin</Button>
          </Group>
        </Stack>
      </Modal>
      <RejoinModal opened={rejoinOpen} people={[{ id: e.id, name: e.name, uin: e.uin }]} onClose={() => setRejoinOpen(false)} />

      <ExitModal target={exitFor} onClose={() => setExitFor(null)} />
      <DeleteModal target={deleteFor} onClose={() => setDeleteFor(null)} onDone={() => navigate('/employees')} />
    </>
  );
}
