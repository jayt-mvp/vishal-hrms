import { useEffect, useState } from 'react';
import { ActionIcon, Alert, Button, Group, Menu, Modal, Stack, Text, TextInput } from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { notifications } from '@mantine/notifications';
import { IconCalendarOff, IconDots, IconEye, IconLogout, IconRefresh, IconTrash } from '@tabler/icons-react';
import { useNavigate } from 'react-router';
import type { EmployeeStatus } from '@hrms/shared';
import { api, ApiError } from '../lib/api.ts';
import { useAuth } from '../auth/useAuth.ts';
import { fmtDate, todayIst, useInvalidateEmployee } from './data.ts';

/**
 * Exit and delete actions (03 Dec 2026), shared by the employee page and the ⋯ menu on each row
 * of the Employees table.
 * - Mark exit: today or earlier → Exited now; a later date → scheduled (works until then, the
 *   daily job marks Exited on that day). Change the date / cancel while it is scheduled.
 * - Delete: a draft goes for good; an exited employee is removed from every list (record kept) –
 *   Super Admin only.
 */
export interface ActionTarget {
  id: string;
  name: string;
  uin: string;
  status: EmployeeStatus;
  /** scheduled (Approved / Active) or actual (Exited) date of exit, '' if none */
  exitDate: string;
  exitReason?: string;
  removed?: boolean;
  /** a rejoin is in progress (Draft / with HO) */
  rejoining?: boolean;
}

const isWorking = (t: ActionTarget) => t.status === 'APPROVED' || t.status === 'ACTIVE';

export function useEmployeeActions() {
  const { can } = useAuth();
  return {
    canExit: (t: ActionTarget) => isWorking(t) && can('employee.edit'),
    canCancelExit: (t: ActionTarget) => isWorking(t) && Boolean(t.exitDate) && can('employee.edit'),
    canRejoin: (t: ActionTarget) => t.status === 'EXITED' && !t.removed && can('employee.create'),
    canDelete: (t: ActionTarget) => (t.status === 'DRAFT' && !t.rejoining && can('employee.edit')) || (t.status === 'EXITED' && !t.removed && can('employee.delete')),
  };
}

const fieldErrors = (err: unknown): Record<string, string> =>
  (err instanceof ApiError ? (err.details as { fields?: Record<string, string> })?.fields : undefined) ?? { form: (err as Error).message };

/** Cancels a scheduled exit (the employee stays on). */
export function useCancelExit() {
  const invalidate = useInvalidateEmployee();
  const [busy, setBusy] = useState(false);
  async function cancel(t: ActionTarget) {
    setBusy(true);
    try {
      await api(`/employees/${t.id}/exit`, { method: 'DELETE', body: {} });
      notifications.show({ color: 'green', message: `Exit cancelled – ${t.name} stays on` });
      invalidate(t.id);
    } catch (err) {
      notifications.show({ color: 'red', message: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }
  return { cancel, busy };
}

/** Mark exit / change the scheduled exit date. Open with a target, close with null. */
export function ExitModal({ target, onClose }: { target: ActionTarget | null; onClose: () => void }) {
  const invalidate = useInvalidateEmployee();
  const [date, setDate] = useState<string | null>(todayIst());
  const [reason, setReason] = useState('');
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const scheduled = target && isWorking(target) && target.exitDate ? target : null;
  useEffect(() => {
    if (!target) return;
    setErrs({});
    setDate(scheduled?.exitDate || todayIst());
    setReason(scheduled?.exitReason ?? '');
  }, [target?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const later = Boolean(date && date > todayIst());

  async function save() {
    if (!target) return;
    setBusy(true);
    try {
      await api(`/employees/${target.id}/exit`, { method: 'POST', body: { date, reason } });
      notifications.show({
        color: 'green',
        message: later ? `${target.name} will be marked exited on ${fmtDate(date!)} – working until then` : `${target.name} marked as exited`,
      });
      invalidate(target.id);
      onClose();
    } catch (err) {
      setErrs(fieldErrors(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal opened={target !== null} onClose={onClose} title={target ? (scheduled ? `Change the exit date – ${target.name}` : `Mark ${target.name} as exited`) : ''}>
      {target && (
        <Stack>
          {errs.form && <Alert color="red">{errs.form}</Alert>}
          <Text size="sm">Punches after the exit date are ignored, and the GP number is never reissued.</Text>
          <DatePickerInput
            label="Date of exit"
            description="Today or earlier: exited now. A later date: works until then and is marked Exited automatically on that day."
            value={date}
            onChange={setDate}
            valueFormat="DD MMM YYYY"
            error={errs.date}
            withAsterisk
          />
          <TextInput label="Reason" placeholder="e.g. Resigned, contract ended" value={reason} onChange={(ev) => setReason(ev.currentTarget.value)} error={errs.reason} withAsterisk />
          {later && (
            <Alert color="orange" variant="light" p="xs">
              {target.name} stays {target.status === 'ACTIVE' ? 'active' : 'approved'} until {fmtDate(date!)} and is marked Exited automatically that day.
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>Cancel</Button>
            <Button color="red" loading={busy} onClick={() => void save()}>{later ? 'Schedule exit' : 'Mark exit'}</Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}

/** Delete a draft (for good) / remove an exited employee from the lists (record kept). */
export function DeleteModal({ target, onClose, onDone }: { target: ActionTarget | null; onClose: () => void; onDone?: () => void }) {
  const invalidate = useInvalidateEmployee();
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setReason('');
    setErr('');
  }, [target?.id]);
  const draft = target?.status === 'DRAFT';

  async function remove() {
    if (!target) return;
    setBusy(true);
    setErr('');
    try {
      await api(`/employees/${target.id}`, { method: 'DELETE', body: { reason: reason.trim() } });
      notifications.show({ color: 'green', message: draft ? 'Draft deleted' : `${target.name} removed from the lists – the record is kept` });
      invalidate(target.id);
      onClose();
      onDone?.();
    } catch (e) {
      setErr(fieldErrors(e).reason ?? (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal opened={target !== null} onClose={onClose} title={target ? (draft ? 'Delete this draft?' : `Remove ${target.name} from the lists?`) : ''}>
      {target && (
        <Stack>
          {draft ? (
            <Text size="sm">
              The draft{target.name ? ` for ${target.name}` : ''}, its uploaded documents and its history are deleted for good – this cannot be undone. The same person can be registered again later. The audit trail keeps a note that it was deleted.
            </Text>
          ) : (
            <Text size="sm">
              {target.name} disappears from the Employees list (every status). The record itself is kept – labour, PF and ESIC records must be kept for years – and the GP number {target.uin} is never reused.
            </Text>
          )}
          <TextInput
            label="Reason"
            placeholder={draft ? 'e.g. Started by mistake, candidate did not join' : 'e.g. Duplicate entry'}
            value={reason}
            onChange={(ev) => setReason(ev.currentTarget.value)}
            error={err || undefined}
            withAsterisk={!draft}
            data-autofocus
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>Cancel</Button>
            <Button color="red" leftSection={<IconTrash size={16} />} loading={busy} onClick={() => void remove()}>{draft ? 'Delete for good' : 'Remove from lists'}</Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}

/**
 * ⋯ menu on a table row: open, mark / change / cancel exit, delete. The modals are rendered once
 * by the table (see EmployeesPage) and opened through `onExit` / `onDelete`.
 */
export function RowActions({ t, onExit, onDelete, onRejoin }: { t: ActionTarget; onExit: (t: ActionTarget) => void; onDelete: (t: ActionTarget) => void; onRejoin?: (t: ActionTarget) => void }) {
  const a = useEmployeeActions();
  const navigate = useNavigate();
  const { cancel } = useCancelExit();
  const items = [a.canExit(t), a.canCancelExit(t), a.canDelete(t), Boolean(onRejoin) && a.canRejoin(t)];
  return (
    <Menu position="bottom-end" withinPortal shadow="md">
      <Menu.Target>
        {/* the table cell stops the click, so the row does not open the employee */}
        <ActionIcon variant="subtle" color="gray" aria-label={`Actions for ${t.name || 'this registration'}`} title="Actions">
          <IconDots size={18} />
        </ActionIcon>
      </Menu.Target>
      <Menu.Dropdown onClick={(ev) => ev.stopPropagation()}>
        <Menu.Item leftSection={<IconEye size={16} />} onClick={() => navigate(`/employees/${t.id}`)}>Open</Menu.Item>
        {items.some(Boolean) && <Menu.Divider />}
        {a.canExit(t) && (
          <Menu.Item leftSection={<IconLogout size={16} />} color="red" onClick={() => onExit(t)}>
            {t.exitDate ? 'Change exit date' : 'Mark exit'}
          </Menu.Item>
        )}
        {a.canCancelExit(t) && (
          <Menu.Item leftSection={<IconCalendarOff size={16} />} onClick={() => void cancel(t)}>Cancel exit (leaving {fmtDate(t.exitDate)})</Menu.Item>
        )}
        {onRejoin && a.canRejoin(t) && (
          <Menu.Item leftSection={<IconRefresh size={16} />} onClick={() => onRejoin(t)}>Rejoin (same GP number)</Menu.Item>
        )}
        {a.canDelete(t) && (
          <Menu.Item leftSection={<IconTrash size={16} />} color="red" onClick={() => onDelete(t)}>
            {t.status === 'DRAFT' ? 'Delete draft' : 'Remove from lists'}
          </Menu.Item>
        )}
      </Menu.Dropdown>
    </Menu>
  );
}
