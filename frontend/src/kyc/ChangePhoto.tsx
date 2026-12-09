import { useRef, useState, type ReactNode } from 'react';
import { ActionIcon, Menu, Tooltip } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCamera, IconUpload } from '@tabler/icons-react';
import { CORRECTABLE_STATUSES, EDITABLE_STATUSES, type Employee } from '@hrms/shared';
import { useAuth } from '../auth/useAuth.ts';
import { uploadDocument } from '../employees/Documents.tsx';
import { useInvalidateEmployee } from '../employees/data.ts';
import { CorrectionReasonModal } from '../employees/CorrectionReason.tsx';
import { useRotateBeforeUpload } from '../components/RotateBeforeUpload.tsx';
import { reducedNote } from '../lib/compressImage.ts';
import { CameraModal, PHOTO_TYPES } from './PhotoCapture.tsx';
import { api } from '../lib/api.ts';

/**
 * "Change photo" on the employee's profile picture (08 Dec 2026): take it with the camera or pick a
 * file (checked and rotated first), then it goes the way any change to that employee goes –
 *  - registration still a draft / sent back: saved at once (Site HR, Super Admin)
 *  - approved, Super Admin: a correction – asks the reason, saved at once
 *  - approved, Site HR: a change request – sent to HO with a reason (or added to the request being prepared)
 * Renders nothing for anyone who may not change it.
 */
type Mode = 'direct' | 'correct' | 'request';

export function ChangePhoto({ employee: e }: { employee: Employee }) {
  const { can } = useAuth();
  const invalidate = useInvalidateEmployee();
  const turn = useRotateBeforeUpload();
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState(false);
  /** the file picker lives outside the menu – a closing menu would take it away before a file is chosen */
  const fileInput = useRef<HTMLInputElement>(null);
  /** the photo waiting for a reason: Super Admin's correction (before upload) or Site HR's request (already added) */
  const [ask, setAsk] = useState<{ kind: 'correction'; file: File } | { kind: 'request' } | null>(null);

  const mode: Mode | null = e.removed || !can('document.upload')
    ? null
    : EDITABLE_STATUSES.includes(e.status) && can('employee.edit')
      ? 'direct'
      : CORRECTABLE_STATUSES.includes(e.status) && can('employee.correct')
        ? 'correct'
        : CORRECTABLE_STATUSES.includes(e.status) && can('employee.edit')
          ? 'request'
          : null;
  if (!mode) return null;
  const waitingForHo = mode === 'request' && e.changeRequest?.status === 'PENDING';
  const hasPhoto = Boolean(e.docs.PHOTO);

  const done = (msg: string) => {
    invalidate(e.id);
    setCamera(false);
    notifications.show({ color: 'green', message: msg });
  };

  async function upload(file: File, reason?: string) {
    setBusy(true);
    try {
      if (mode === 'request') {
        // other changes already in the draft request? then only add the photo – they are sent together from the request
        const others = Object.keys(e.changeRequest?.fields ?? {}).length + Object.keys(e.changeRequest?.docs ?? {}).filter((d) => d !== 'PHOTO').length;
        const prepared = await uploadDocument(e.id, 'PHOTO', file, { request: true });
        invalidate(e.id);
        setCamera(false);
        if (others > 0) notifications.show({ color: 'green', title: 'Photo added to the change request', message: `Send the request to HO from “Continue change request”.${prepared.reduced ? ` ${reducedNote(prepared)}` : ''}` });
        else setAsk({ kind: 'request' });
        return;
      }
      const prepared = await uploadDocument(e.id, 'PHOTO', file, reason ? { reason } : {});
      setAsk(null);
      done(`Photo ${hasPhoto ? 'changed' : 'added'}${prepared.reduced ? ` · ${reducedNote(prepared)}` : ''}`);
    } catch (err) {
      notifications.show({ color: 'red', title: 'Photo not saved', message: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function picked(file: File | null, fromCamera: boolean) {
    if (!file) return;
    if (!PHOTO_TYPES.includes(file.type)) {
      notifications.show({ color: 'red', message: 'The photograph must be a JPEG or PNG picture' });
      return;
    }
    if (!fromCamera) {
      const checked = await turn.check(file, 'Passport photograph');
      if (!checked) return;
      file = checked;
    }
    if (mode === 'correct') setAsk({ kind: 'correction', file });
    else await upload(file);
  }

  async function sendRequest(reason: string) {
    setBusy(true);
    try {
      await api(`/employees/${e.id}/change-request/submit`, { method: 'POST', body: { reason } });
      setAsk(null);
      done('Photo sent to HO – it changes once HO approves');
    } catch (err) {
      notifications.show({ color: 'red', title: 'Could not send', message: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  const label = waitingForHo ? 'A change request is with HO – wait for it, or withdraw it to change the photo' : hasPhoto ? 'Change photo' : 'Add photo';
  return (
    <>
      <Menu position="bottom-start" withinPortal disabled={waitingForHo || busy}>
        <Menu.Target>
          <Tooltip label={label}>
            <ActionIcon
              size={24}
              radius="xl"
              variant="filled"
              color={waitingForHo ? 'gray' : 'brand'}
              aria-label={label}
              loading={busy}
              style={{ position: 'absolute', right: -4, bottom: -4, border: '2px solid var(--mantine-color-body)' }}
            >
              <IconCamera size={13} />
            </ActionIcon>
          </Tooltip>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Label>
            {mode === 'direct' ? 'Saved at once' : mode === 'correct' ? 'Correction – you give a reason' : 'Change request – HO approves'}
          </Menu.Label>
          <Menu.Item leftSection={<IconCamera size={14} />} onClick={() => setCamera(true)}>Take photo</Menu.Item>
          <Menu.Item leftSection={<IconUpload size={14} />} onClick={() => fileInput.current?.click()}>Upload a photo</Menu.Item>
        </Menu.Dropdown>
      </Menu>
      <input
        ref={fileInput}
        type="file"
        hidden
        accept={PHOTO_TYPES.join(',')}
        onChange={(ev) => {
          const f = ev.currentTarget.files?.[0] ?? null;
          ev.currentTarget.value = ''; // the same file can be picked again
          void picked(f, false);
        }}
      />

      {turn.modal}
      <CameraModal opened={camera} onClose={() => setCamera(false)} onCapture={(f) => void picked(f, true)} saving={busy} />
      <CorrectionReasonModal
        kind={ask?.kind ?? 'correction'}
        opened={ask !== null}
        changes={['Passport photograph – new photo']}
        saving={busy}
        onCancel={() => {
          if (ask?.kind === 'request') notifications.show({ message: 'The photo is kept in a draft change request – send it from “Continue change request”.' });
          setAsk(null);
          setCamera(false);
        }}
        onConfirm={(reason) => {
          if (ask?.kind === 'correction') void upload(ask.file, reason);
          else if (ask?.kind === 'request') void sendRequest(reason);
        }}
      />
    </>
  );
}

/** The profile picture with the "Change photo" button on its corner. */
export function AvatarWithChange({ employee, children }: { employee: Employee; children: ReactNode }) {
  return (
    <div style={{ position: 'relative', display: 'inline-flex', flexShrink: 0 }}>
      {children}
      <ChangePhoto employee={employee} />
    </div>
  );
}
