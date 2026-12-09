import { useEffect, useState } from 'react';
import { Button, Group, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconDeviceFloppy, IconRotateClockwise, IconX } from '@tabler/icons-react';
import { api } from '../lib/api.ts';
import { OpenInNewTab } from './OpenInNewTab.tsx';

/**
 * A document image with "Rotate" (07 Dec 2026): each click turns it 90° clockwise on screen.
 * With `saveTo` (the document's …/rotate address) the turned picture can be saved as the stored
 * document: drawn turned on a canvas, uploaded as a JPEG and confirmed – the server checks it is the
 * same picture turned and keeps the old file.
 */

export const turnedBlob = async (source: Blob, turns: number, quality = 0.92): Promise<Blob> => {
  const img = await createImageBitmap(source);
  const sideways = turns % 2 === 1;
  const canvas = document.createElement('canvas');
  canvas.width = sideways ? img.height : img.width;
  canvas.height = sideways ? img.width : img.height;
  const ctx = canvas.getContext('2d')!;
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((turns * Math.PI) / 2);
  ctx.drawImage(img, -img.width / 2, -img.height / 2);
  img.close();
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not turn the image'))), 'image/jpeg', quality));
};

export function RotatableImage({
  url,
  alt,
  saveTo,
  onSaved,
  maxHeight = '70vh',
}: {
  url: string;
  alt: string;
  /** e.g. /employees/<id>/documents/AADHAAR/rotate – omit to rotate on screen only */
  saveTo?: string;
  onSaved?: () => void;
  maxHeight?: string;
}) {
  const [turns, setTurns] = useState(0);
  const [original, setOriginal] = useState<Blob | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // a new document (or a fresh signed URL after saving) starts upright again
  useEffect(() => {
    setTurns(0);
    setOriginal(null);
    setShown(null);
  }, [url]);

  // the turned picture is drawn from the file itself, so what is saved is exactly what is shown
  useEffect(() => {
    if (!turns) return setShown(null);
    let objectUrl: string | null = null;
    let cancelled = false;
    void (async () => {
      try {
        const src = original ?? (await (await fetch(url)).blob());
        if (!original) setOriginal(src);
        const b = await turnedBlob(src, turns);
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
  }, [turns, url]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    if (!saveTo || !original || !turns) return;
    setBusy(true);
    try {
      const file = await turnedBlob(original, turns);
      const up = await api<{ key: string; url: string; method: string; headers: Record<string, string> }>(saveTo, { method: 'POST' });
      const res = await fetch(up.url, { method: up.method, headers: up.headers, body: file });
      if (!res.ok) throw new Error(`Upload failed (${res.status})`);
      await api(saveTo, { method: 'PUT', body: { key: up.key, turns } });
      notifications.show({ color: 'green', message: 'Rotation saved – the document is stored turned' });
      onSaved?.();
    } catch (e) {
      notifications.show({ color: 'red', title: 'Could not save the rotation', message: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  const angle = (turns % 4) * 90;
  return (
    <div>
      <Group justify="space-between" mb={6} gap="xs">
        <Group gap="xs">
          <Button size="xs" variant="default" leftSection={<IconRotateClockwise size={14} />} onClick={() => setTurns((t) => (t + 1) % 4)} disabled={busy}>
            Rotate
          </Button>
          {angle > 0 && <Text size="xs" c="dimmed">Turned {angle}°</Text>}
        </Group>
        <Group gap="xs">
          {angle > 0 && (
            <>
              <Button size="xs" variant="subtle" color="gray" leftSection={<IconX size={14} />} onClick={() => setTurns(0)} disabled={busy}>Reset</Button>
              {saveTo && (
                <Button size="xs" leftSection={<IconDeviceFloppy size={14} />} loading={busy} disabled={!shown} onClick={() => void save()}>
                  Save rotation
                </Button>
              )}
            </>
          )}
          <OpenInNewTab url={url} />
        </Group>
      </Group>
      <img src={shown ?? url} alt={alt} style={{ width: '100%', maxHeight, objectFit: 'contain', borderRadius: 8, background: '#f1f3f5' }} />
    </div>
  );
}
