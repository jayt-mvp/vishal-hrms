import { useState } from 'react';
import { ActionIcon, Alert, Anchor, Badge, Button, Card, Center, FileButton, Group, Loader, Modal, Select, SimpleGrid, Stack, Table, Text, TextInput, Tooltip } from '@mantine/core';
import { DateInput } from '@mantine/dates';
import { notifications } from '@mantine/notifications';
import { IconEye, IconPencil, IconTrash, IconUpload } from '@tabler/icons-react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { SITE_DOC_EXPIRY_WARN_DAYS, expiryState, type DocumentDetails, type Page } from '@hrms/shared';
import { api, ApiError } from '../lib/api.ts';
import { prepareUpload, reducedNote, type PreparedFile } from '../lib/compressImage.ts';
import { fmtDate, fmtDateTime } from '../employees/data.ts';
import { TablePager, usePaging } from './TablePager.tsx';
import { RotatableImage } from './RotatableImage.tsx';
import { PdfView } from './OpenInNewTab.tsx';
import { useRotateBeforeUpload } from './RotateBeforeUpload.tsx';

/**
 * A list of stored papers with upload / view / edit details / remove – used for a site's
 * documents (work orders, licences …) and an employee's other documents (bond, salary
 * agreement …). The API under `base` follows the same shape for both:
 *   GET base (page + today) · POST base (details + upload URL) · PUT base/{id} (file arrived / edit)
 *   GET base/{id} (view URL) · DELETE base/{id}
 */
export interface StoredDoc extends DocumentDetails {
  id: string;
  fileName: string;
  size: number;
  contentType: string;
  uploadedAt: string;
  uploadedBy: string;
}

export interface DocumentsPanelProps {
  base: string;
  queryKey: unknown[];
  types: readonly { code: string; label: string }[];
  canEdit: boolean;
  intro: string;
  empty: string;
  /** what "Number" means here, e.g. "Licence, PO or policy number" */
  numberHint: string;
  titlePlaceholder: string;
  mimeTypes: readonly string[];
  maxBytes: number;
  /** what the dialog calls a new one, e.g. "Add site document" */
  addTitle: string;
  /** what the list is about, for "Remove … from {owner}?" */
  owner: string;
  pagingKey: string;
  onChanged?: () => void;
  /** may save a rotated image (default: canEdit) */
  canRotate?: boolean;
}

const EXPIRY = {
  expired: { color: 'red', label: 'Expired' },
  expiring: { color: 'orange', label: 'Expiring soon' },
  ok: { color: 'green', label: 'Valid' },
  none: { color: 'gray', label: 'No expiry' },
} as const;

const kb = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export function DocumentsPanel(p: DocumentsPanelProps) {
  const qc = useQueryClient();
  const paging = usePaging(p.pagingKey, [p.base]);
  const q = useQuery({
    queryKey: [...p.queryKey, paging.query],
    queryFn: () => api<Page<StoredDoc> & { today: string }>(p.base, { query: paging.query }),
    placeholderData: keepPreviousData,
  });
  const [editing, setEditing] = useState<StoredDoc | 'new' | null>(null);
  const [viewing, setViewing] = useState<StoredDoc | null>(null);
  const [removing, setRemoving] = useState<StoredDoc | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);
  const label = (code: string) => p.types.find((t) => t.code === code)?.label ?? code;
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: p.queryKey });
    p.onChanged?.();
  };

  async function confirmRemove() {
    if (!removing) return;
    setRemoveBusy(true);
    try {
      await api(`${p.base}/${removing.id}`, { method: 'DELETE' });
      notifications.show({ color: 'green', message: `Removed “${removing.title}”` });
      setRemoving(null);
      refresh();
    } catch (e) {
      notifications.show({ color: 'red', message: (e as Error).message });
    } finally {
      setRemoveBusy(false);
    }
  }

  const today = q.data?.today ?? '';
  return (
    <Card withBorder padding={0}>
      <Group justify="space-between" p="sm">
        <Text size="sm" c="dimmed">{p.intro}</Text>
        {p.canEdit && <Button size="xs" leftSection={<IconUpload size={14} />} onClick={() => setEditing('new')}>Add document</Button>}
      </Group>
      {q.isLoading ? (
        <Center h={160}><Loader /></Center>
      ) : q.isError ? (
        <Alert color="red" m="sm">{(q.error as Error).message}</Alert>
      ) : !q.data?.items.length ? (
        <Text size="sm" c="dimmed" p="md">{p.empty}</Text>
      ) : (
        <Table.ScrollContainer minWidth={800}>
          <Table highlightOnHover verticalSpacing={8} fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Document</Table.Th>
                <Table.Th>Type</Table.Th>
                <Table.Th>Number</Table.Th>
                <Table.Th>Issued</Table.Th>
                <Table.Th>Expiry</Table.Th>
                <Table.Th>Uploaded</Table.Th>
                <Table.Th w={110} />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {q.data.items.map((d) => {
                const ex = EXPIRY[expiryState(d.expiryDate, today)];
                return (
                  <Table.Tr key={d.id}>
                    <Table.Td>
                      <Anchor size="sm" fw={500} onClick={() => setViewing(d)}>{d.title}</Anchor>
                      <Text size="xs" c="dimmed">{d.fileName} · {kb(d.size)}</Text>
                    </Table.Td>
                    <Table.Td>{label(d.docType)}</Table.Td>
                    <Table.Td>{d.number || '—'}</Table.Td>
                    <Table.Td>{fmtDate(d.issueDate)}</Table.Td>
                    <Table.Td>
                      <Text size="sm">{d.expiryDate ? fmtDate(d.expiryDate) : '—'}</Text>
                      {d.expiryDate && <Badge size="xs" variant="light" color={ex.color}>{ex.label}</Badge>}
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs">{d.uploadedBy}</Text>
                      <Text size="xs" c="dimmed">{fmtDateTime(d.uploadedAt)}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Group gap={4} wrap="nowrap" justify="flex-end">
                        <Tooltip label="View"><ActionIcon variant="subtle" onClick={() => setViewing(d)} aria-label="View"><IconEye size={16} /></ActionIcon></Tooltip>
                        {/* Edit and Remove in plain sight, not behind a "⋯" menu (08 Dec 2026) */}
                        {p.canEdit && (
                          <>
                            <Tooltip label="Edit details"><ActionIcon variant="subtle" color="gray" onClick={() => setEditing(d)} aria-label={`Edit details of ${d.title}`}><IconPencil size={16} /></ActionIcon></Tooltip>
                            <Tooltip label="Remove"><ActionIcon variant="subtle" color="red" onClick={() => setRemoving(d)} aria-label={`Remove ${d.title}`}><IconTrash size={16} /></ActionIcon></Tooltip>
                          </>
                        )}
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      <TablePager paging={paging} data={q.data} noun="documents" />

      {editing !== null && (
        <DocumentForm
          {...p}
          doc={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            refresh();
          }}
        />
      )}
      <Modal opened={removing !== null} onClose={() => setRemoving(null)} title="Remove document" size="sm">
        <Stack>
          <Text size="sm">Remove “{removing?.title}” from {p.owner}? The audit log keeps a record of it.</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setRemoving(null)}>Cancel</Button>
            <Button color="red" loading={removeBusy} onClick={() => void confirmRemove()}>Remove</Button>
          </Group>
        </Stack>
      </Modal>
      <Modal opened={viewing !== null} onClose={() => setViewing(null)} title={viewing?.title} size="xl">
        {viewing && <DocView base={p.base} doc={viewing} canRotate={p.canRotate ?? p.canEdit} onSaved={() => void qc.invalidateQueries({ queryKey: p.queryKey })} />}
      </Modal>
    </Card>
  );
}

/**
 * Opens one stored document of a list (site / employee other documents) through a short-lived signed
 * URL. Images can be rotated; with `canRotate` the rotation can be saved (07 Dec 2026).
 */
export function DocView({ base, doc, canRotate = false, onSaved }: { base: string; doc: Pick<StoredDoc, 'id'>; canRotate?: boolean; onSaved?: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['doc-view-url', base, doc.id],
    queryFn: () => api<{ url: string; contentType: string; fileName: string }>(`${base}/${doc.id}`),
    staleTime: 60_000,
  });
  if (q.isLoading) return <Center h={300}><Loader /></Center>;
  if (q.isError || !q.data) return <Alert color="red">{(q.error as Error)?.message ?? 'Could not open the document'}</Alert>;
  return (
    <Stack gap="xs">
      {q.data.contentType === 'application/pdf' ? (
        <PdfView url={q.data.url} title={q.data.fileName} />
      ) : (
        <RotatableImage
          url={q.data.url}
          alt={q.data.fileName}
          saveTo={canRotate ? `${base}/${doc.id}/rotate` : undefined}
          onSaved={() => {
            void qc.invalidateQueries({ queryKey: ['doc-view-url', base, doc.id] });
            onSaved?.();
          }}
        />
      )}
    </Stack>
  );
}

const toDate = (s: string) => (s ? new Date(`${s}T00:00:00`) : null);
const fromDate = (d: Date | string | null) => {
  if (!d) return '';
  if (typeof d === 'string') return d.slice(0, 10);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function DocumentForm(p: DocumentsPanelProps & { doc: StoredDoc | null; onClose: () => void; onSaved: () => void }) {
  const { doc, base } = p;
  const [docType, setDocType] = useState<string | null>(doc?.docType ?? null);
  const [title, setTitle] = useState(doc?.title ?? '');
  const [number, setNumber] = useState(doc?.number ?? '');
  const [issueDate, setIssueDate] = useState(doc?.issueDate ?? '');
  const [expiryDate, setExpiryDate] = useState(doc?.expiryDate ?? '');
  const [file, setFile] = useState<PreparedFile | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [reducing, setReducing] = useState(false);
  /** a picked photo is shown first, to rotate before it is attached (08 Dec 2026) */
  const turn = useRotateBeforeUpload();
  const mb = p.maxBytes / 1024 / 1024;

  /** Photos are made smaller here (lib/compressImage.ts), so the size shown is what will be uploaded. */
  async function pick(f: File | null) {
    if (!f) return;
    const fail = (msg: string) => setErrors((x) => ({ ...x, file: msg }));
    if (!p.mimeTypes.includes(f.type)) return fail('Only PDF, JPEG or PNG files');
    const turned = await turn.check(f);
    if (!turned) return;
    f = turned;
    setReducing(true);
    try {
      const prepared = await prepareUpload(f, { pngAllowed: true });
      if (prepared.file.size > p.maxBytes) return fail(`Files must be under ${mb} MB${prepared.file.type === 'application/pdf' ? ' – scan it at a lower resolution or upload a photo instead' : ''}`);
      setErrors((x) => ({ ...x, file: '' }));
      setFile(prepared);
      if (!title) setTitle(f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 120));
    } catch (e) {
      fail((e as Error).message);
    } finally {
      setReducing(false);
    }
  }

  async function save() {
    const details = { docType, title, number, issueDate, expiryDate };
    if (!doc && !file) {
      setErrors({ file: 'Choose the file' });
      return;
    }
    setBusy(true);
    setErrors({});
    try {
      if (doc) {
        await api(`${base}/${doc.id}`, { method: 'PUT', body: details });
        notifications.show({ color: 'green', message: 'Document updated' });
      } else {
        const r = await api<{ doc: StoredDoc; upload: { url: string; method: string; headers: Record<string, string> } }>(base, {
          method: 'POST',
          body: { ...details, contentType: file!.file.type, size: file!.file.size, fileName: file!.file.name },
        });
        const res = await fetch(r.upload.url, { method: r.upload.method, headers: r.upload.headers, body: file!.file });
        if (!res.ok) throw new Error('The upload failed – try again');
        await api(`${base}/${r.doc.id}`, { method: 'PUT', body: {} });
        notifications.show({ color: 'green', message: `Uploaded “${r.doc.title}”` });
      }
      p.onSaved();
    } catch (e) {
      const fields = e instanceof ApiError ? (e.details as { fields?: Record<string, string> } | undefined)?.fields : undefined;
      setErrors(fields ?? { form: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal opened onClose={p.onClose} title={doc ? 'Edit document details' : p.addTitle} size="lg">
      <Stack>
        {errors.form && <Alert color="red">{errors.form}</Alert>}
        <Select label="Document type" required data={p.types.map((d) => ({ value: d.code, label: d.label }))} value={docType} onChange={setDocType} error={errors.docType} />
        <TextInput label="Title" required placeholder={p.titlePlaceholder} value={title} onChange={(e) => setTitle(e.currentTarget.value)} error={errors.title} />
        <TextInput label="Number" description={p.numberHint} value={number} onChange={(e) => setNumber(e.currentTarget.value)} error={errors.number} />
        <SimpleGrid cols={2}>
          <DateInput label="Issue date" valueFormat="DD MMM YYYY" clearable value={toDate(issueDate)} onChange={(d) => setIssueDate(fromDate(d))} error={errors.issueDate} />
          <DateInput label="Expiry date" valueFormat="DD MMM YYYY" clearable value={toDate(expiryDate)} onChange={(d) => setExpiryDate(fromDate(d))} error={errors.expiryDate} description={`Highlighted ${SITE_DOC_EXPIRY_WARN_DAYS} days before`} />
        </SimpleGrid>
        {!doc && (
          <Card withBorder padding="sm" bg="var(--mantine-color-gray-0)">
            <Group justify="space-between" wrap="nowrap">
              <div style={{ minWidth: 0 }}>
                <Text size="sm" fw={500} truncate>{file ? file.file.name : 'No file chosen'}</Text>
                <Text size="xs" c={errors.file ? 'red' : 'dimmed'}>
                  {errors.file ||
                    (reducing
                      ? 'Reducing photo…'
                      : file
                        ? file.reduced ? `${kb(file.file.size)} · ${reducedNote(file)}` : kb(file.file.size)
                        : `PDF, JPEG or PNG, up to ${mb} MB · photos are reduced automatically`)}
                </Text>
              </div>
              <FileButton onChange={(f) => void pick(f)} accept={p.mimeTypes.join(',')}>
                {(props) => <Button {...props} variant="default" size="xs" leftSection={<IconUpload size={14} />} loading={reducing}>{file ? 'Change file' : 'Choose file'}</Button>}
              </FileButton>
            </Group>
          </Card>
        )}
        {turn.modal}
        <Group justify="flex-end">
          <Button variant="default" onClick={p.onClose}>Cancel</Button>
          <Button loading={busy} disabled={reducing} onClick={() => void save()}>{doc ? 'Save' : 'Upload'}</Button>
        </Group>
      </Stack>
    </Modal>
  );
}
