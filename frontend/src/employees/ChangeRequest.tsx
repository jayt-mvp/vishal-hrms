import { useState } from 'react';
import { Alert, Anchor, Badge, Button, Card, Grid, Group, Loader, Modal, Select, Stack, Table, Text, Textarea, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowRight, IconCheck, IconGitPullRequest, IconX } from '@tabler/icons-react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router';
import {
  DOC_TYPES,
  FIELD_LABELS,
  GENDER_LABELS,
  NOMINEE_RELATION_LABELS,
  SKILL_LABELS,
  docLabel,
  employeeDocLabel,
  requestedFieldNames,
  type ChangeRequest,
  type DocType,
  type Employee,
  type EmployeeField,
  type EmployeeSummary,
  type Page,
} from '@hrms/shared';
import { api, ApiError } from '../lib/api.ts';
import { PageHeader } from '../components/PageHeader.tsx';
import { TablePager, usePaging } from '../components/TablePager.tsx';
import { useAuth } from '../auth/useAuth.ts';
import { shiftLabel, useShifts } from '../shifts/data.ts';
import { DocumentView } from './Documents.tsx';
import { DocView, type StoredDoc } from '../components/DocumentsPanel.tsx';
import { StatusBadge } from './StatusBadge.tsx';
import { fmtDate, fmtDateTime, useEmployee, useInvalidateEmployee, useLookups } from './data.ts';
import { EmployeeAvatar } from '../components/EmployeeAvatar.tsx';

/** Site HR's change requests for approved employees, decided by HO (backend routes/changeRequests.ts). */

export const CR_STATUS: Record<ChangeRequest['status'], { label: string; color: string }> = {
  DRAFT: { label: 'Change request – draft', color: 'gray' },
  PENDING: { label: 'Change requested', color: 'orange' },
  REJECTED: { label: 'Change rejected', color: 'red' },
};

/** A value as people read it (names instead of ids, dates, ₹). */
function useFormatValue() {
  const l = useLookups();
  const shifts = useShifts().data ?? []; // every site's shifts – a request may move the employee
  return (k: string, v: unknown): string => {
    const s = v === null || v === undefined ? '' : String(v);
    if (!s) return '—';
    if (['dob', 'doj', 'medicalDate', 'medicalExpiry', 'policeDate', 'policeExpiry'].includes(k)) return fmtDate(s);
    if (k === 'designationId') return l.designation(s)?.name ?? s;
    if (k === 'contractorId') return l.contractorName(s);
    if (k === 'siteCode') return `${s} – ${l.siteName(s)}`;
    if (k === 'shiftId') {
      const sh = shifts.find((x) => x.id === s);
      return sh ? shiftLabel(sh) : s;
    }
    if (k === 'gender') return GENDER_LABELS[s as keyof typeof GENDER_LABELS] ?? s;
    if (k === 'nomineeRelation') return NOMINEE_RELATION_LABELS[s as keyof typeof NOMINEE_RELATION_LABELS] ?? s;
    if (k === 'skill') return SKILL_LABELS[s as keyof typeof SKILL_LABELS] ?? s;
    if (k === 'category') return s === 'STAFF' ? 'Staff' : s === 'LABOUR' ? 'Labour' : s;
    if (k === 'dailyWage') return `₹${s}`;
    return s;
  };
}

/** Field | current | requested, plus the replacement documents. */
export function RequestChanges({ emp, cr, onViewDoc }: { emp: Employee; cr: ChangeRequest; onViewDoc?: (doc: DocType, source: 'current' | 'request') => void }) {
  const fmt = useFormatValue();
  const fields = requestedFieldNames(cr);
  const docs = Object.keys(cr.docs) as DocType[];
  const current = (k: EmployeeField) =>
    k === 'aadhaar' ? emp.aadhaarMasked : k === 'bankAccount' ? emp.bankAccountMasked : k === 'nomineeAadhaar' ? emp.nomineeAadhaarMasked : (emp as unknown as Record<string, unknown>)[k];
  const wanted = (k: EmployeeField) =>
    k === 'aadhaar' ? cr.fields.aadhaarMasked : k === 'bankAccount' ? cr.fields.bankAccountMasked : k === 'nomineeAadhaar' ? cr.fields.nomineeAadhaarMasked : (cr.fields as Record<string, unknown>)[k];
  if (!fields.length && !docs.length) return <Text size="sm" c="dimmed">No changes yet.</Text>;
  return (
    <Table.ScrollContainer minWidth={520}>
      <Table verticalSpacing="xs" withTableBorder>
        <Table.Thead>
          <Table.Tr><Table.Th w="28%">What</Table.Th><Table.Th>Now</Table.Th><Table.Th w={24} /><Table.Th>Requested</Table.Th></Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {fields.map((k) => (
            <Table.Tr key={k}>
              <Table.Td><Text size="sm" fw={500}>{FIELD_LABELS[k]}</Text></Table.Td>
              <Table.Td><Text size="sm" c="dimmed">{fmt(k, current(k))}</Text></Table.Td>
              <Table.Td><IconArrowRight size={14} color="var(--mantine-color-gray-5)" /></Table.Td>
              <Table.Td><Text size="sm" fw={600} c="orange.9">{fmt(k, wanted(k))}</Text></Table.Td>
            </Table.Tr>
          ))}
          {docs.map((d) => (
            <Table.Tr key={d}>
              <Table.Td><Text size="sm" fw={500}>{docLabel(d)}</Text></Table.Td>
              <Table.Td>
                {emp.docs[d] ? (
                  onViewDoc ? <Anchor component="button" size="sm" onClick={() => onViewDoc(d, 'current')}>{emp.docs[d]!.fileName}</Anchor> : <Text size="sm" c="dimmed">{emp.docs[d]!.fileName}</Text>
                ) : <Text size="sm" c="dimmed">—</Text>}
              </Table.Td>
              <Table.Td><IconArrowRight size={14} color="var(--mantine-color-gray-5)" /></Table.Td>
              <Table.Td>
                {onViewDoc ? (
                  <Anchor component="button" size="sm" fw={600} onClick={() => onViewDoc(d, 'request')}>New copy: {cr.docs[d]!.fileName}</Anchor>
                ) : <Text size="sm" fw={600} c="orange.9">New copy: {cr.docs[d]!.fileName}</Text>}
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
}

type Row = EmployeeSummary & { changeRequest: ChangeRequest };

/** HO queue (and Site HR's own sites): requests waiting for a decision, oldest first. */
/** `embedded`: shown as a tab of the Approvals page (no page title of its own). */
export function ChangeRequestsPage({ embedded = false }: { embedded?: boolean } = {}) {
  const { can } = useAuth();
  const [status, setStatus] = useState<string>('PENDING');
  const paging = usePaging('change-requests', [status]);
  const q = useQuery({
    queryKey: ['change-requests', status, paging.query],
    queryFn: () => api<Page<Row>>('/change-requests', { query: { status, ...paging.query } }),
    placeholderData: keepPreviousData,
  });
  const l = useLookups();
  const items = q.data?.items ?? [];
  const approver = can('employee.change.approve');
  return (
    <>
      {!embedded && (
        <PageHeader
          title="Change requests"
          subtitle={approver ? 'Changes Site HR asked for on approved employees – check them against any new documents, then approve (applied at once) or reject with remarks' : 'Changes you asked for on approved employees and what HO decided'}
        />
      )}
      {q.isError && <Alert color="red" mb="md">{(q.error as Error).message}</Alert>}
      <Card p={0}>
        <Group px="lg" pt="md" pb="xs" justify="space-between">
          <Group gap="xs"><Text fw={600}>{status === 'PENDING' ? 'Waiting for HO' : status === 'REJECTED' ? 'Rejected' : status === 'DRAFT' ? 'Being prepared' : 'All'}</Text>{q.data && <Badge variant="light">{q.data.total}</Badge>}</Group>
          <Select
            size="xs"
            w={190}
            value={status}
            onChange={(v) => setStatus(v ?? 'PENDING')}
            allowDeselect={false}
            data={[
              { value: 'PENDING', label: 'Waiting for HO' },
              { value: 'REJECTED', label: 'Rejected' },
              { value: 'DRAFT', label: 'Being prepared (drafts)' },
              { value: 'ALL', label: 'All' },
            ]}
          />
        </Group>
        <Table.ScrollContainer minWidth={820}>
          <Table verticalSpacing="sm" highlightOnHover>
            <Table.Thead>
              <Table.Tr><Table.Th>Employee</Table.Th><Table.Th>Site</Table.Th><Table.Th>What changes</Table.Th><Table.Th>Asked by</Table.Th><Table.Th w={130} /></Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {q.isLoading && <Table.Tr><Table.Td colSpan={5}><Group justify="center" p="md"><Loader size="sm" /></Group></Table.Td></Table.Tr>}
              {q.data && !items.length && <Table.Tr><Table.Td colSpan={5}><Text ta="center" c="dimmed" p="md">{status === 'PENDING' ? 'Nothing waiting – all caught up' : 'None'}</Text></Table.Td></Table.Tr>}
              {items.map((e) => {
                const cr = e.changeRequest;
                const what = [...requestedFieldNames(cr).map((k) => FIELD_LABELS[k]), ...(Object.keys(cr.docs) as DocType[]).map((d) => `${docLabel(d)} (new copy)`)];
                return (
                  <Table.Tr key={e.id}>
                    <Table.Td>
                      <Group gap="sm" wrap="nowrap">
                        <EmployeeAvatar employee={e} size={36} />
                        <div>
                          <Text size="sm" fw={500}>{e.name}</Text>
                          <Group gap={4}><Text size="xs" c="dimmed" ff="monospace">{e.uin}</Text><Badge size="xs" variant="light" color={CR_STATUS[cr.status].color}>{CR_STATUS[cr.status].label}</Badge></Group>
                        </div>
                      </Group>
                    </Table.Td>
                    <Table.Td><Text size="sm">{e.siteCode}</Text><Text size="xs" c="dimmed">{l.siteName(e.siteCode)}</Text></Table.Td>
                    <Table.Td>
                      <Text size="sm" lineClamp={2}>{what.join(', ') || '—'}</Text>
                      {cr.reason && <Text size="xs" c="dimmed" lineClamp={1}>“{cr.reason}”</Text>}
                    </Table.Td>
                    <Table.Td><Text size="sm">{cr.requestedByName}</Text><Text size="xs" c="dimmed">{fmtDateTime(cr.submittedAt || cr.updatedAt)}</Text></Table.Td>
                    <Table.Td>
                      <Button size="xs" variant={approver && cr.status === 'PENDING' ? 'filled' : 'default'} component={Link} to={`/change-requests/${e.id}`} leftSection={<IconGitPullRequest size={14} />}>
                        {approver && cr.status === 'PENDING' ? 'Review' : 'Open'}
                      </Button>
                    </Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
        <TablePager paging={paging} data={q.data} noun="requests" />
      </Card>
    </>
  );
}

/** One request: old → new side by side, documents, and HO's decision. */
export function ChangeRequestReviewPage() {
  const { id } = useParams();
  const { can, me } = useAuth();
  const navigate = useNavigate();
  const q = useEmployee(id);
  const invalidate = useInvalidateEmployee();
  const [viewing, setViewing] = useState<{ doc: DocType; source: 'current' | 'request' } | null>(null);
  /** one of the employee's other documents (bond, agreement, letter …) – often the paper behind the request */
  const [viewingOther, setViewingOther] = useState<string | null>(null);
  const others = useQuery({
    queryKey: ['employee-other-docs', id, 'change-review'],
    queryFn: () => api<Page<StoredDoc>>(`/employees/${id}/other-documents`, { query: { page: '1', pageSize: '200' } }),
    enabled: Boolean(id),
  });
  const otherDocs = others.data?.items ?? [];
  const [deciding, setDeciding] = useState<'approve' | 'reject' | null>(null);
  const [remarks, setRemarks] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (q.isLoading) return <Loader />;
  if (q.isError || !q.data) return <Alert color="red">{(q.error as Error)?.message ?? 'Not found'}</Alert>;
  const e = q.data;
  const cr = e.changeRequest;
  const approver = can('employee.change.approve');
  const own = cr?.requestedBy === me?.sub;

  async function decide(kind: 'approve' | 'reject') {
    setBusy(true);
    setErr(null);
    try {
      await api<Employee>(`/employees/${e.id}/change-request/${kind}`, { method: 'POST', body: { remarks } });
      invalidate(e.id);
      notifications.show(
        kind === 'approve'
          ? { color: 'green', title: 'Change approved', message: `${e.name}'s record is updated` }
          : { color: 'orange', title: 'Sent back to Site HR', message: 'Rejected with your remarks' },
      );
      navigate('/approvals?tab=changes');
    } catch (x) {
      setErr(x instanceof ApiError ? x.message : String(x));
      setDeciding(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title={`Change request: ${e.name}`}
        avatar={<EmployeeAvatar employee={e} size={56} enlarge />}
        crumb="Change request"
        subtitle={`${e.uin} · ${e.siteCode} · ${e.company}`}
        actions={<Group gap="xs"><StatusBadge status={e.status} size="lg" />{cr && <Badge size="lg" variant="light" color={CR_STATUS[cr.status].color}>{CR_STATUS[cr.status].label}</Badge>}</Group>}
      />
      {!cr ? (
        <Alert color="blue" maw={640}>
          No open change request for this employee – it was approved, withdrawn or never sent. <Anchor component={Link} to={`/employees/${e.id}`}>Open the employee</Anchor> (History shows past requests).
        </Alert>
      ) : (
        <Grid gutter="lg">
          <Grid.Col span={{ base: 12, lg: 7 }}>
            <Stack>
              {err && <Alert color="red">{err}</Alert>}
              {cr.status === 'REJECTED' && cr.decision && (
                <Alert color="red" icon={<IconX />} title={`Rejected by ${cr.decision.byName} on ${fmtDateTime(cr.decision.at)}`}>“{cr.decision.remarks}”</Alert>
              )}
              <Card>
                <Group justify="space-between" mb="xs" align="flex-start">
                  <div>
                    <Title order={5}>Requested changes</Title>
                    <Text size="xs" c="dimmed">By {cr.requestedByName}{cr.submittedAt ? `, sent ${fmtDateTime(cr.submittedAt)}` : ' – still being prepared'}</Text>
                  </div>
                </Group>
                {cr.reason && <Alert color="gray" variant="light" mb="sm" title="Reason">{cr.reason}</Alert>}
                <RequestChanges emp={e} cr={cr} onViewDoc={(doc, source) => { setViewingOther(null); setViewing({ doc, source }); }} />
              </Card>
              {approver && cr.status === 'PENDING' && (
                <Card>
                  <Title order={5} mb={4}>Decision</Title>
                  <Text size="xs" c="dimmed" mb="sm">
                    {own ? 'You raised this request – someone else in HO must decide it.' : 'Approving applies the changes at once (no new KYC approval; the GP number stays). Rejecting sends it back to Site HR with your remarks.'}
                  </Text>
                  <Group>
                    <Button color="green" leftSection={<IconCheck size={16} />} disabled={own} onClick={() => { setRemarks(''); setDeciding('approve'); }}>Approve and apply</Button>
                    <Button color="red" variant="light" leftSection={<IconX size={16} />} disabled={own} onClick={() => { setRemarks(''); setDeciding('reject'); }}>Reject</Button>
                  </Group>
                </Card>
              )}
              <Group>
                <Button variant="default" component={Link} to={`/employees/${e.id}`}>Open the employee</Button>
              </Group>
            </Stack>
          </Grid.Col>
          <Grid.Col span={{ base: 12, lg: 5 }}>
            <Card>
              <Title order={5} mb="xs">Documents</Title>
              <Select
                mb="sm"
                value={viewingOther ? `other:${viewingOther}` : viewing ? `${viewing.source}:${viewing.doc}` : null}
                onChange={(v) => {
                  if (!v) return;
                  const [source, doc] = v.split(':') as ['current' | 'request' | 'other', string];
                  if (source === 'other') {
                    setViewing(null);
                    setViewingOther(doc);
                  } else {
                    setViewingOther(null);
                    setViewing({ doc: doc as DocType, source });
                  }
                }}
                placeholder="Choose a document to view"
                searchable
                nothingFoundMessage="No such document"
                data={[
                  { group: 'Requested – new copies', items: (Object.keys(cr.docs) as DocType[]).map((d) => ({ value: `request:${d}`, label: `${docLabel(d)} – new copy` })) },
                  { group: 'KYC documents on file', items: DOC_TYPES.filter((d) => e.docs[d.code]).map((d) => ({ value: `current:${d.code}`, label: d.label })) },
                  {
                    group: 'Other documents',
                    items: otherDocs.map((d) => ({ value: `other:${d.id}`, label: `${employeeDocLabel(d.docType)}${d.title ? `: ${d.title}` : ''} · ${fmtDate(d.uploadedAt)}` })),
                  },
                ].filter((g) => g.items.length)}
              />
              {otherDocs.length > 0 && !viewing && !viewingOther && (
                <Text size="xs" c="dimmed" mb="xs">{otherDocs.length === 1 ? '1 other document' : `${otherDocs.length} other documents`} (bond, agreement, letters …) on file – in the list above.</Text>
              )}
              {viewingOther ? (
                <DocView
                  key={`other:${viewingOther}`}
                  base={`/employees/${e.id}/other-documents`}
                  doc={{ id: viewingOther }}
                  canRotate={can('document.upload') || can('kyc.verify')}
                  onSaved={() => void others.refetch()}
                />
              ) : viewing ? (
                <DocumentView key={`${viewing.source}:${viewing.doc}`} employeeId={e.id} doc={viewing.doc} source={viewing.source} />
              ) : (
                <Text size="sm" c="dimmed">Pick a document to compare with the requested values.</Text>
              )}
            </Card>
          </Grid.Col>
        </Grid>
      )}

      <Modal opened={deciding !== null} onClose={() => setDeciding(null)} title={deciding === 'approve' ? 'Approve and apply the change' : 'Reject the change request'}>
        <Stack>
          <Textarea
            label={deciding === 'approve' ? 'Remarks (optional)' : 'Why is it rejected?'}
            description={deciding === 'reject' ? 'Site HR sees this and can fix and send again' : undefined}
            withAsterisk={deciding === 'reject'}
            autosize
            minRows={2}
            value={remarks}
            onChange={(x) => setRemarks(x.currentTarget.value)}
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setDeciding(null)}>Cancel</Button>
            <Button
              color={deciding === 'approve' ? 'green' : 'red'}
              loading={busy}
              disabled={deciding === 'reject' && !remarks.trim()}
              onClick={() => deciding && void decide(deciding)}
            >
              {deciding === 'approve' ? 'Approve and apply' : 'Reject'}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
