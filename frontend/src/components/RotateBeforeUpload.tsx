import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Button, Group, Modal, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconRotateClockwise, IconUpload, IconX } from '@tabler/icons-react';
import { turnedBlob } from './RotatableImage.tsx';

/**
 * "Check the picture, rotate if needed, then upload" (08 Dec 2026). `check(file)` shows a picked
 * photo with a Rotate button (90° clockwise per click) and resolves with the file to upload –
 * the original when it was not turned, a turned JPEG when it was – or null on Cancel.
 * PDFs and other files are passed through at once. Render `modal` once in the component.
 */
export function useRotateBeforeUpload(): { check: (file: File, what?: string) => Promise<File | null>; modal: ReactNode } {
  const [pending, setPending] = useState<{ file: File; what?: string; resolve: (f: File | null) => void } | null>(null);

  const check = useCallback(
    (file: File, what?: string) =>
      file.type === 'image/jpeg' || file.type === 'image/png'
        ? new Promise<File | null>((resolve) => setPending({ file, what, resolve }))
        : Promise.resolve(file),
    [],
  );

  const modal = pending ? (
    <RotateModal
      key={`${pending.file.name}-${pending.file.lastModified}-${pending.file.size}`}
      file={pending.file}
      what={pending.what}
      onDone={(f) => {
        pending.resolve(f);
        setPending(null);
      }}
    />
  ) : null;
  return { check, modal };
}

const jpgName = (name: string) => `${name.replace(/\.[^.]+$/, '') || 'picture'}.jpg`;

function RotateModal({ file, what, onDone }: { file: File; what?: string; onDone: (f: File | null) => void }) {
  const [turns, setTurns] = useState(0);
  const [shown, setShown] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // the preview is drawn from the file itself, turned – exactly what will be uploaded
  useEffect(() => {
    let objectUrl: string | null = null;
    let cancelled = false;
    void (async () => {
      try {
        const b = turns ? await turnedBlob(file, turns, 0.95) : file;
        if (cancelled) return;
        objectUrl = URL.createObjectURL(b);
        setShown(objectUrl);
      } catch (e) {
        if (!cancelled) notifications.show({ color: 'red', message: `Could not rotate: ${(e as Error).message}` });
      }
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [file, turns]);

  async function upload() {
    if (!turns) return onDone(file);
    setBusy(true);
    try {
      const b = await turnedBlob(file, turns, 0.95);
      onDone(new File([b], jpgName(file.name), { type: 'image/jpeg', lastModified: Date.now() }));
    } catch (e) {
      notifications.show({ color: 'red', title: 'Could not rotate', message: (e as Error).message });
      setBusy(false);
    }
  }

  const angle = turns * 90;
  return (
    <Modal opened onClose={() => onDone(null)} title={what ? `Check the picture – ${what}` : 'Check the picture'} size="lg" centered>
      <Stack gap="sm">
        <Group justify="space-between" gap="xs">
          <Group gap="xs">
            <Button size="xs" variant="default" leftSection={<IconRotateClockwise size={14} />} onClick={() => setTurns((t) => (t + 1) % 4)} disabled={busy}>
              Rotate
            </Button>
            {angle > 0 && (
              <Button size="xs" variant="subtle" color="gray" leftSection={<IconX size={14} />} onClick={() => setTurns(0)} disabled={busy}>
                Reset
              </Button>
            )}
          </Group>
          <Text size="xs" c="dimmed">{angle > 0 ? `Turned ${angle}°` : 'Turn it until the text reads upright'}</Text>
        </Group>
        <div style={{ minHeight: 200, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f1f3f5', borderRadius: 8 }}>
          {shown && <img src={shown} alt={file.name} style={{ maxWidth: '100%', maxHeight: '60vh', objectFit: 'contain', borderRadius: 8 }} />}
        </div>
        <Group justify="flex-end">
          <Button variant="default" onClick={() => onDone(null)} disabled={busy}>Cancel</Button>
          <Button leftSection={<IconUpload size={16} />} loading={busy} disabled={!shown} onClick={() => void upload()}>
            {angle > 0 ? 'Upload turned picture' : 'Upload'}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
