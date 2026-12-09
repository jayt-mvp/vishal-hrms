import { useEffect, useRef, useState } from 'react';
import { Alert, Badge, Button, Card, FileButton, Group, Loader, Modal, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCamera, IconCheck, IconUpload } from '@tabler/icons-react';
import { type Employee } from '@hrms/shared';
import { EmployeeAvatar } from '../components/EmployeeAvatar.tsx';
import { useRotateBeforeUpload } from '../components/RotateBeforeUpload.tsx';
import { uploadDocument } from '../employees/Documents.tsx';
import { useInvalidateEmployee } from '../employees/data.ts';
import { reducedNote } from '../lib/compressImage.ts';

/** a photo only – a PDF cannot be shown as the profile picture */
export const PHOTO_TYPES = ['image/jpeg', 'image/png'];

/**
 * Passport photograph on the "Documents & photo" step (07 Dec 2026): every document is collected on
 * one step, the photo included. "Take photo" uses the computer's / phone's camera on the spot;
 * "Upload" takes a photo file (a scanned passport-size photo). The photo is saved as the PHOTO
 * document and becomes the employee's profile picture.
 */
export function PhotoCard({ employee, disabled }: { employee: Employee; disabled?: boolean }) {
  const invalidate = useInvalidateEmployee();
  const stored = employee.docs.PHOTO;
  const [busy, setBusy] = useState(false);
  const [camera, setCamera] = useState(false);
  /** a picked file is shown first, to rotate before it is uploaded (08 Dec 2026) */
  const turn = useRotateBeforeUpload();

  async function save(file: File | null, picked = false) {
    if (!file) return;
    if (!PHOTO_TYPES.includes(file.type)) {
      notifications.show({ color: 'red', message: 'The photograph must be a JPEG or PNG picture' });
      return;
    }
    if (picked) {
      file = await turn.check(file, 'Passport photograph');
      if (!file) return;
    }
    setBusy(true);
    try {
      const prepared = await uploadDocument(employee.id, 'PHOTO', file);
      invalidate(employee.id);
      notifications.show({ color: 'green', message: `Passport photograph saved${prepared.reduced ? ` · ${reducedNote(prepared)}` : ''}` });
      setCamera(false);
    } catch (e) {
      notifications.show({ color: 'red', title: 'Photograph not saved', message: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card withBorder padding="md">
      <Group wrap="nowrap" align="center" gap="md">
        <EmployeeAvatar employee={employee} size={84} radius="md" enlarge />
        <Stack gap={6} style={{ minWidth: 0, flex: 1 }}>
          <Group gap={6}>
            <Text fw={600} size="sm">Passport photograph</Text>
            {stored ? (
              <Badge size="xs" variant="light" color="green" leftSection={<IconCheck size={10} />}>Uploaded</Badge>
            ) : (
              <Badge size="xs" variant="light" color="orange">Needed</Badge>
            )}
          </Group>
          <Text size="xs" c="dimmed">
            Face the camera, plain light background, no cap or dark glasses. It is the employee’s profile picture and HO checks it against the Aadhaar photo.
          </Text>
          <Group gap={6}>
            <Button size="xs" variant={stored ? 'default' : 'filled'} leftSection={<IconCamera size={14} />} disabled={disabled || busy} onClick={() => setCamera(true)}>
              {stored ? 'Retake photo' : 'Take photo'}
            </Button>
            <FileButton onChange={(f) => void save(f, true)} accept={PHOTO_TYPES.join(',')} disabled={disabled || busy}>
              {(props) => (
                <Button {...props} size="xs" variant="default" leftSection={<IconUpload size={14} />} loading={busy && !camera} disabled={disabled || busy}>
                  {stored ? 'Replace with a file' : 'Upload a photo'}
                </Button>
              )}
            </FileButton>
          </Group>
        </Stack>
      </Group>
      {turn.modal}
      <CameraModal opened={camera} onClose={() => setCamera(false)} onCapture={(f) => void save(f)} saving={busy} />
    </Card>
  );
}

/**
 * Live camera preview with a "Capture" button (getUserMedia). Where the camera cannot be opened
 * (no camera, permission refused, page not on https) it falls back to the phone's own camera app
 * through a file picker with `capture`.
 */
export function CameraModal({ opened, onClose, onCapture, saving }: { opened: boolean; onClose: () => void; onCapture: (f: File) => void; saving: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [state, setState] = useState<'starting' | 'live' | 'failed'>('starting');
  const [shot, setShot] = useState<{ file: File; url: string } | null>(null);

  const stop = () => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  };

  useEffect(() => {
    if (!opened || shot) return;
    let cancelled = false;
    setState('starting');
    if (!navigator.mediaDevices?.getUserMedia) {
      setState('failed');
      return;
    }
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false })
      .then((s) => {
        if (cancelled) return s.getTracks().forEach((t) => t.stop());
        stream.current = s;
        if (video.current) video.current.srcObject = s;
        setState('live');
      })
      .catch(() => !cancelled && setState('failed'));
    return () => {
      cancelled = true;
      stop();
    };
  }, [opened, shot]);

  // a fresh start every time the window opens
  useEffect(() => {
    if (!opened) setShot((s) => (s && URL.revokeObjectURL(s.url), null));
  }, [opened]);

  function capture() {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const c = document.createElement('canvas');
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext('2d')!.drawImage(v, 0, 0);
    c.toBlob((b) => {
      if (!b) return;
      stop();
      setShot({ file: new File([b], `photo-${Date.now()}.jpg`, { type: 'image/jpeg' }), url: URL.createObjectURL(b) });
    }, 'image/jpeg', 0.92);
  }

  const retake = () => setShot((s) => (s && URL.revokeObjectURL(s.url), null));

  return (
    <Modal opened={opened} onClose={onClose} title="Take the passport photograph" size="md" centered>
      <Stack>
        {shot ? (
          <img src={shot.url} alt="Captured photograph" style={{ width: '100%', borderRadius: 8, background: '#f1f3f5' }} />
        ) : state === 'failed' ? (
          <Alert color="orange" variant="light">
            The camera could not be opened here (no camera, or camera access was not allowed). Use the device’s camera instead, or upload a photo file.
          </Alert>
        ) : (
          <div style={{ position: 'relative', width: '100%', aspectRatio: '4 / 3', background: '#000', borderRadius: 8, overflow: 'hidden' }}>
            {/* mirrored like a mirror while framing; the saved photo is not mirrored */}
            <video ref={video} autoPlay playsInline muted style={{ width: '100%', height: '100%', objectFit: 'cover', transform: 'scaleX(-1)' }} />
            {state === 'starting' && (
              <Group justify="center" style={{ position: 'absolute', inset: 0 }}>
                <Loader color="white" />
              </Group>
            )}
          </div>
        )}
        <Text size="xs" c="dimmed">Face and shoulders in the frame, facing straight ahead, in good light.</Text>
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose} disabled={saving}>Cancel</Button>
          {shot ? (
            <>
              <Button variant="default" onClick={retake} disabled={saving}>Retake</Button>
              <Button leftSection={<IconCheck size={16} />} loading={saving} onClick={() => onCapture(shot.file)}>Use this photo</Button>
            </>
          ) : state === 'failed' ? (
            <FileButton onChange={(f) => f && onCapture(f)} accept="image/*" capture="user">
              {(props) => <Button {...props} leftSection={<IconCamera size={16} />} loading={saving}>Open the camera</Button>}
            </FileButton>
          ) : (
            <Button leftSection={<IconCamera size={16} />} disabled={state !== 'live'} onClick={capture}>Capture</Button>
          )}
        </Group>
      </Stack>
    </Modal>
  );
}
