import { useState } from 'react';
import { ActionIcon, Alert, Anchor, Badge, Button, Card, Center, FileButton, Group, Loader, Modal, Stack, Text, Tooltip } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCheck, IconEye, IconFileTypePdf, IconPhoto, IconTrash, IconUpload } from '@tabler/icons-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DOC_MAX_BYTES, DOC_MIME_TYPES, DOC_TYPES, OPTIONAL_DOCS, requiredDocsFor, type DocType, type Employee, type SiteNeeds } from '@hrms/shared';
import { api } from '../lib/api.ts';
import { fmtDateTime, useInvalidateEmployee } from './data.ts';
import { prepareUpload, reducedNote, type PreparedFile } from '../lib/compressImage.ts';
import { CorrectionReasonModal } from './CorrectionReason.tsx';
import { RotatableImage } from '../components/RotatableImage.tsx';
import { PdfView } from '../components/OpenInNewTab.tsx';
import { useRotateBeforeUpload } from '../components/RotateBeforeUpload.tsx';
import { useAuth } from '../auth/useAuth.ts';

/** Accepted in the picker: PNG is turned into JPEG before upload (the server keeps PDF / JPEG only). */
export const PICK_TYPES = [...DOC_MIME_TYPES, 'image/png'];
export const DOC_HINT = 'PDF or photo (JPEG / PNG), up to 5 MB · photos are reduced automatically';

const kb = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/**
 * Opens a document through a short-lived signed URL (the current one, or the copy in a change request).
 * Images can be rotated; the current document's rotation can be saved by those who upload documents
 * and by HO's KYC checkers (07 Dec 2026).
 */
export function DocumentView({ employeeId, doc, source = 'current' }: { employeeId: string; doc: DocType; source?: 'current' | 'request' }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const invalidate = useInvalidateEmployee();
  const canSave = source === 'current' && (can('document.upload') || can('kyc.verify'));
  const q = useQuery({
    queryKey: ['doc-url', employeeId, doc, source],
    queryFn: () => api<{ url: string; contentType: string; fileName: string }>(`/employees/${employeeId}/${source === 'request' ? 'change-request/documents' : 'documents'}/${doc}`),
    staleTime: 60_000, // URLs live 5 minutes
  });
  if (q.isLoading) return <Center h={300}><Loader /></Center>;
  if (q.isError || !q.data) return <Alert color="red">{(q.error as Error)?.message ?? 'Could not open the document'}</Alert>;
  return q.data.contentType === 'application/pdf' ? (
    <PdfView url={q.data.url} title={q.data.fileName} />
  ) : (
    <RotatableImage
      url={q.data.url}
      alt={q.data.fileName}
      saveTo={canSave ? `/employees/${employeeId}/documents/${doc}/rotate` : undefined}
      onSaved={() => {
        invalidate(employeeId);
        void qc.invalidateQueries({ queryKey: ['doc-url', employeeId, doc] });
      }}
    />
  );
}

/**
 * Uploads one document: photos are made smaller first (lib/compressImage.ts), then the file goes
 * straight to storage through a signed URL and is recorded on the employee (or, for Site HR's
 * change request, as a new copy in the request). Throws with a message Site HR can act on.
 */
export async function uploadDocument(
  employeeId: string,
  doc: DocType,
  picked: File,
  o: { request?: boolean; reason?: string } = {},
): Promise<PreparedFile> {
  if (!PICK_TYPES.includes(picked.type)) throw new Error('Only PDF, JPEG or PNG files are allowed');
  const base = o.request ? `/employees/${employeeId}/change-request/documents` : `/employees/${employeeId}/documents`;
  const reason = o.reason ? { reason: o.reason } : {};
  const prepared = await prepareUpload(picked, { maxEdge: doc === 'PHOTO' ? 1200 : 2000 });
  const file = prepared.file;
  if (file.size > DOC_MAX_BYTES) {
    throw new Error(
      file.type === 'application/pdf'
        ? `This PDF is ${kb(file.size)} – the limit is 5 MB. Scan it at a lower resolution, or upload a photo of the document instead (photos are reduced automatically).`
        : `File is ${kb(file.size)} – the limit is 5 MB`,
    );
  }
  const up = await api<{ key: string; url: string; method: string; headers: Record<string, string> }>(base, {
    method: 'POST',
    body: { docType: doc, contentType: file.type, size: file.size, fileName: file.name, ...reason },
  });
  const res = await fetch(up.url, { method: up.method, headers: up.headers, body: file });
  if (!res.ok) throw new Error(`Upload failed (${res.status})`);
  await api(`${base}/${doc}`, { method: 'PUT', body: { key: up.key, fileName: file.name, ...reason } });
  return prepared;
}

/** The stored file itself (for reading its details again), through the same short-lived signed URL. */
export async function downloadDocument(employeeId: string, doc: DocType): Promise<Blob> {
  const r = await api<{ url: string; contentType: string }>(`/employees/${employeeId}/documents/${doc}`);
  const res = await fetch(r.url);
  if (!res.ok) throw new Error(`Could not open the stored document (${res.status})`);
  const blob = await res.blob();
  return blob.type ? blob : new Blob([blob], { type: r.contentType });
}

/** One row per required document: upload / replace / view. */
export function DocumentList({
  employee,
  editable,
  flagged = [],
  correction,
  request,
  needs,
  grouped = false,
  missingFirst = false,
}: {
  employee: Employee;
  /** employee page: two sections – documents on file, and those still to upload (needed first) */
  grouped?: boolean;
  /** with `grouped`: "Not uploaded yet" above "Uploaded" (the registration's Checklist step) */
  missingFirst?: boolean;
  /** what the employee's site asks for (medical certificate) – omitted = everything */
  needs?: SiteNeeds;
  editable: boolean;
  flagged?: string[];
  /** set when the Super Admin corrects an approved employee: the API needs a reason with every upload – asked after the file is picked */
  correction?: { reason: string; onReason: (reason: string) => void };
  /** Site HR's change request: uploads go into the request as new copies; the current ones stay until HO approves */
  request?: { editable: boolean };
}) {
  const invalidate = useInvalidateEmployee();
  const [busy, setBusy] = useState<DocType | null>(null);
  const [viewing, setViewing] = useState<{ doc: DocType; source: 'current' | 'request' } | null>(null);
  /** an optional document (PAN card, passport, nominee's Aadhaar) about to be removed – asks first (08 Dec 2026) */
  const [removing, setRemoving] = useState<DocType | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);

  async function remove(doc: DocType, reason?: string) {
    setRemoveBusy(true);
    try {
      await api(`/employees/${employee.id}/documents/${doc}`, { method: 'DELETE', body: reason ? { reason } : {} });
      if (correction && reason) correction.onReason(reason);
      notifications.show({ color: 'green', message: `${DOC_TYPES.find((d) => d.code === doc)?.label} removed` });
      setRemoving(null);
      invalidate(employee.id);
    } catch (e) {
      notifications.show({ color: 'red', title: 'Could not remove', message: (e as Error).message });
    } finally {
      setRemoveBusy(false);
    }
  }
  const requested = employee.changeRequest?.docs ?? {};
  // PAN card, passport and nominee's Aadhaar are optional (07 Dec 2026)
  const required = requiredDocsFor(employee, needs);

  /** correcting: the file picked, waiting for the reason */
  const [askReason, setAskReason] = useState<{ doc: DocType; file: File } | null>(null);
  /** a picked photo is shown first, to rotate before it is uploaded (08 Dec 2026) */
  const turn = useRotateBeforeUpload();

  async function upload(doc: DocType, picked: File | null, reason?: string) {
    if (!picked) return;
    if (reason === undefined) {
      picked = await turn.check(picked, DOC_TYPES.find((d) => d.code === doc)?.label);
      if (!picked) return;
    }
    if (correction && reason === undefined) return setAskReason({ doc, file: picked });
    setBusy(doc);
    try {
      const prepared = await uploadDocument(employee.id, doc, picked, { request: Boolean(request), reason });
      if (correction && reason) correction.onReason(reason);
      setAskReason(null);
      const what = DOC_TYPES.find((d) => d.code === doc)?.label;
      notifications.show({ color: 'green', message: `${request ? `New ${what} added to the request` : `${what} uploaded`}${prepared.reduced ? ` · ${reducedNote(prepared)}` : ''}` });
      invalidate(employee.id);
    } catch (e) {
      notifications.show({ color: 'red', title: 'Upload failed', message: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  const row = (d: (typeof DOC_TYPES)[number]) => {
    const stored = employee.docs[d.code];
    const isFlagged = flagged.includes(d.code);
    const newCopy = request ? requested[d.code] : undefined;
    const canUpload = request ? request.editable : editable;
    return (
      <Card key={d.code} p="sm" withBorder style={isFlagged ? { borderColor: 'var(--mantine-color-red-5)' } : undefined}>
        <Group justify="space-between" wrap="nowrap">
          <Group gap="sm" wrap="nowrap" style={{ minWidth: 0 }}>
            {stored?.contentType === 'application/pdf' ? <IconFileTypePdf size={22} color="var(--mantine-color-red-6)" /> : <IconPhoto size={22} color="var(--mantine-color-brand-6)" />}
            <div style={{ minWidth: 0 }}>
              <Group gap={6}>
                <Text fw={500} size="sm">{d.label}</Text>
                {stored ? (
                  <Badge size="xs" color="green" variant="light" leftSection={<IconCheck size={10} />}>Uploaded</Badge>
                ) : required.includes(d.code) ? (
                  <Badge size="xs" color="orange" variant="light">Needed</Badge>
                ) : (
                  <Badge size="xs" color="gray" variant="light">{d.code === 'AADHAAR_BACK' ? 'Not needed – the front is the e-Aadhaar PDF' : d.code === 'MEDICAL' || d.code === 'POLICE' ? 'Not needed at this site' : 'Optional'}</Badge>
                )}
                {isFlagged && <Badge size="xs" color="red">Flagged by HO</Badge>}
              </Group>
              <Text size="xs" c="dimmed" truncate>
                {stored ? `${stored.fileName} · ${kb(stored.size)} · ${stored.uploadedBy}, ${fmtDateTime(stored.uploadedAt)}` : DOC_HINT}
              </Text>
              {newCopy && (
                <Group gap={6} mt={2} wrap="nowrap">
                  <Badge size="xs" color="orange" variant="light">New copy in request</Badge>
                  <Text size="xs" truncate>{newCopy.fileName} · {kb(newCopy.size)}</Text>
                  <Anchor component="button" size="xs" onClick={() => setViewing({ doc: d.code, source: 'request' })}>View</Anchor>
                </Group>
              )}
            </div>
          </Group>
          <Group gap={6} wrap="nowrap">
            {stored && (
              <Tooltip label="View">
                <ActionIcon variant="light" onClick={() => setViewing({ doc: d.code, source: 'current' })} aria-label={`View ${d.label}`}><IconEye size={16} /></ActionIcon>
              </Tooltip>
            )}
            {stored && editable && !request && OPTIONAL_DOCS.includes(d.code) && (
              <Tooltip label="Remove – optional document">
                <ActionIcon variant="light" color="red" onClick={() => setRemoving(d.code)} aria-label={`Remove ${d.label}`} disabled={busy === d.code}>
                  <IconTrash size={16} />
                </ActionIcon>
              </Tooltip>
            )}
            {canUpload && (
              <FileButton onChange={(f) => void upload(d.code, f)} accept={PICK_TYPES.join(',')}>
                {(props) => (
                  <Button {...props} size="xs" variant={stored ? 'default' : 'filled'} leftSection={<IconUpload size={14} />} loading={busy === d.code}>
                    {request ? (newCopy ? 'Change new copy' : 'Add new copy') : stored ? 'Replace' : 'Upload'}
                  </Button>
                )}
              </FileButton>
            )}
          </Group>
        </Group>
      </Card>
    );
  };

  const onFile = DOC_TYPES.filter((d) => employee.docs[d.code]);
  // still to upload: only what is needed; the optional ones (PAN card, passport, nominee's Aadhaar …) in their own group
  const missing = DOC_TYPES.filter((d) => !employee.docs[d.code] && required.includes(d.code));
  const optional = DOC_TYPES.filter((d) => !employee.docs[d.code] && !required.includes(d.code));

  return (
    <Stack gap="sm">
      {grouped ? (
        (() => {
          const uploaded = (
            <>
              <Group gap="xs" mt={missingFirst ? 'md' : undefined}>
                <Text fw={600} size="sm">Uploaded</Text>
                <Badge size="sm" color="green" variant="light">{onFile.length}</Badge>
              </Group>
              {onFile.length ? onFile.map(row) : <Text size="sm" c="dimmed">No KYC documents uploaded yet.</Text>}
            </>
          );
          const notYet = (
            <>
              <Group gap="xs" mt={missingFirst ? undefined : 'md'}>
                <Text fw={600} size="sm">Needed – not uploaded yet</Text>
                <Badge size="sm" color={missing.length ? 'orange' : 'gray'} variant="light">{missing.length}</Badge>
              </Group>
              {missing.length ? missing.map(row) : <Text size="sm" c="dimmed">Every needed document is on file.</Text>}
            </>
          );
          const optionalList = optional.length > 0 && (
            <>
              <Group gap="xs" mt="md">
                <Text fw={600} size="sm">Optional</Text>
                <Badge size="sm" color="gray" variant="light">{optional.length}</Badge>
                <Text size="xs" c="dimmed">Upload if the employee has them – not needed to submit</Text>
              </Group>
              {optional.map(row)}
            </>
          );
          return missingFirst ? <>{notYet}{optionalList}{uploaded}</> : <>{uploaded}{notYet}{optionalList}</>;
        })()
      ) : (
        DOC_TYPES.map(row)
      )}
      {turn.modal}
      {correction ? (
        <CorrectionReasonModal
          opened={removing !== null}
          changes={removing ? [`${DOC_TYPES.find((d) => d.code === removing)?.label} – removed (${employee.docs[removing]?.fileName ?? ''})`] : []}
          initial={correction.reason}
          saving={removeBusy}
          onCancel={() => setRemoving(null)}
          onConfirm={(r) => removing && void remove(removing, r)}
        />
      ) : (
        <Modal opened={removing !== null} onClose={() => setRemoving(null)} title={`Remove ${DOC_TYPES.find((d) => d.code === removing)?.label ?? ''}?`} size="sm" centered>
          <Stack>
            <Text size="sm">
              “{removing ? employee.docs[removing]?.fileName : ''}” is taken off the registration. It is optional, so nothing else is needed – upload it again any time. The activity log keeps a note of it.
            </Text>
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setRemoving(null)} disabled={removeBusy}>Cancel</Button>
              <Button color="red" leftSection={<IconTrash size={14} />} loading={removeBusy} onClick={() => removing && void remove(removing)}>Remove</Button>
            </Group>
          </Stack>
        </Modal>
      )}
      {correction && (
        <CorrectionReasonModal
          opened={askReason !== null}
          changes={askReason ? [`${DOC_TYPES.find((d) => d.code === askReason.doc)?.label} – new copy (${askReason.file.name})`] : []}
          initial={correction.reason}
          saving={busy !== null}
          onCancel={() => setAskReason(null)}
          onConfirm={(r) => askReason && void upload(askReason.doc, askReason.file, r)}
        />
      )}
      <Modal
        opened={viewing !== null}
        onClose={() => setViewing(null)}
        title={`${DOC_TYPES.find((d) => d.code === viewing?.doc)?.label ?? ''}${viewing?.source === 'request' ? ' – new copy in the change request' : ''}`}
        size="xl"
      >
        {viewing && <DocumentView employeeId={employee.id} doc={viewing.doc} source={viewing.source} />}
      </Modal>
    </Stack>
  );
}
