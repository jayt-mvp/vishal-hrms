import { useEffect, useState } from 'react';
import { Button, Group, List, Modal, Stack, Text, Textarea } from '@mantine/core';
import { IconDeviceFloppy, IconSend } from '@tabler/icons-react';

/**
 * The reason for changing an approved employee is asked after the changes are made (07 Dec 2026),
 * in one dialog listing what is about to change:
 *  - Super Admin's correction – when Save is clicked (`kind="correction"`)
 *  - Site HR's change request – when it is sent to HO (`kind="request"`)
 */
const TEXT = {
  correction: {
    title: 'Reason for the correction',
    note: 'Changes apply straight away, without a new HO approval. They are recorded in the employee’s history and the audit trail with this reason.',
    placeholder: 'e.g. Bank changed account – new passbook received',
    confirm: 'Save correction',
  },
  request: {
    title: 'Send the change to HO',
    note: 'HO checks the request with this reason. Nothing changes on the employee until HO approves it.',
    placeholder: 'e.g. Employee changed bank – new passbook attached',
    confirm: 'Send to HO for approval',
  },
} as const;

export function CorrectionReasonModal({
  kind = 'correction',
  opened,
  changes,
  initial = '',
  saving = false,
  onCancel,
  onConfirm,
}: {
  kind?: keyof typeof TEXT;
  opened: boolean;
  /** what is about to change, e.g. field labels or "PAN card (new copy)" */
  changes: string[];
  /** the last reason given on this page – usually the same for every save of one correction */
  initial?: string;
  saving?: boolean;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (opened) {
      setReason(initial);
      setError(null);
    }
  }, [opened, initial]);

  const t = TEXT[kind];
  const confirm = () => {
    const r = reason.trim();
    if (!r) return setError(`Give the reason for this ${kind === 'request' ? 'change' : 'correction'}`);
    onConfirm(r);
  };

  return (
    <Modal opened={opened} onClose={onCancel} title={t.title} size="md">
      <Stack gap="sm">
        {changes.length > 0 && (
          <div>
            <Text size="sm" fw={500} mb={4}>What is changing</Text>
            <List size="sm" spacing={2}>
              {changes.map((c) => <List.Item key={c}>{c}</List.Item>)}
            </List>
          </div>
        )}
        <Text size="sm" c="dimmed">{t.note}</Text>
        <Textarea
          label={kind === 'request' ? 'Reason for the change' : 'Reason'}
          placeholder={t.placeholder}
          withAsterisk
          autosize
          minRows={2}
          maxLength={300}
          data-autofocus
          value={reason}
          onChange={(e) => {
            setReason(e.currentTarget.value);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              confirm();
            }
          }}
          error={error}
        />
        <Group justify="flex-end" gap="sm">
          <Button variant="default" onClick={onCancel} disabled={saving}>Cancel</Button>
          <Button leftSection={kind === 'request' ? <IconSend size={16} /> : <IconDeviceFloppy size={16} />} loading={saving} onClick={confirm}>{t.confirm}</Button>
        </Group>
      </Stack>
    </Modal>
  );
}
