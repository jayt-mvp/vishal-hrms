import { useState } from 'react';
import { useDebouncedValue } from '@mantine/hooks';
import { keepPreviousData } from '@tanstack/react-query';
import type { Page } from '@hrms/shared';
import { TablePager, usePaging } from '../components/TablePager.tsx';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Group,
  Loader,
  Menu,
  Modal,
  Select,
  Stack,
  Table,
  MultiSelect,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconDots,
  IconInfoCircle,
  IconKey,
  IconPencil,
  IconPlus,
  IconSearch,
  IconUserCheck,
  IconUserOff,
} from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ROLES,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
  formatPhone,
  needsSites,
  validateUserInput,
  type FieldErrors,
  type HrmsUser,
  type Role,
  type UserInput,
} from '@hrms/shared';
import { api, ApiError } from '../lib/api.ts';
import { MobileInput } from '../components/MobileInput.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { useAuth } from '../auth/useAuth.ts';
import { useMaster } from '../components/MasterCrud.tsx';
import { AUTH_MODE } from '../auth/session.ts';

const STATUS: Record<string, { label: string; color: string }> = {
  CONFIRMED: { label: 'Active', color: 'green' },
  FORCE_CHANGE_PASSWORD: { label: 'Invited', color: 'blue' },
  RESET_REQUIRED: { label: 'Reset pending', color: 'orange' },
  UNKNOWN: { label: 'Unknown', color: 'gray' },
};

function statusOf(u: HrmsUser) {
  return u.enabled ? STATUS[u.status] ?? STATUS.UNKNOWN : { label: 'Disabled', color: 'red' };
}

const fmtDate = (iso: string) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '—');

/** Create or edit a login: role = Cognito group, sites = custom:sites. */
function UserForm({ user, onClose }: { user: HrmsUser | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [form, setForm] = useState<UserInput>({
    email: user?.email ?? '',
    name: user?.name ?? '',
    phone: user?.phone ?? '',
    roles: user?.roles ?? [],
    sites: user?.sites ?? [],
  });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const sitesNeeded = needsSites(form.roles);
  const emailChanged = Boolean(user && form.email.trim().toLowerCase() !== user.email);
  const sites = useMaster('sites');
  // active sites, plus any the user already has (so an old, switched-off site still shows)
  const siteOpts = [
    ...(sites.data ?? []).filter((s) => s.active || form.sites.includes(s.code)).map((s) => ({ value: s.code, label: `${s.code} – ${s.name}${s.active ? '' : ' (switched off)'}` })),
    ...form.sites.filter((c) => !sites.data?.some((s) => s.code === c)).map((c) => ({ value: c, label: c })),
  ];

  const save = useMutation({
    mutationFn: (body: Partial<UserInput>) =>
      user ? api<HrmsUser>(`/users/${user.sub}`, { method: 'PATCH', body }) : api<HrmsUser>('/users', { method: 'POST', body }),
    onSuccess: (u) => {
      void qc.invalidateQueries({ queryKey: ['users'] });
      notifications.show({
        color: 'green',
        title: user ? 'Login updated' : 'Login created',
        message: user
          ? u.email !== user.email
            ? `${u.name} now signs in with ${u.email} (same password). They have been signed out.`
            : `${u.name}'s changes are saved. If role or sites changed, they will be asked to sign in again.`
          : AUTH_MODE === 'cognito'
            ? `Cognito has emailed ${u.email} a temporary password.`
            : `${u.name} can now be picked on the local sign-in screen.`,
      });
      onClose();
    },
    onError: (e) => {
      const fields = e instanceof ApiError ? (e.details as { fields?: FieldErrors } | undefined)?.fields : undefined;
      if (fields) setErrors(fields);
      setServerError(e.message);
    },
  });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setServerError(null);
    // an older login with no number may be saved without one; once given it can't be blanked
    const keepEmpty = Boolean(user && !user.phone && !form.phone.trim());
    const { value, errors: errs } = validateUserInput({ ...form, ...(keepEmpty ? { phone: undefined } : {}) }, { partial: keepEmpty });
    if (sitesNeeded && !form.sites.length) errs.sites = 'Site HR needs at least one site';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    const body = { name: value.name, phone: value.phone, roles: value.roles, sites: sitesNeeded ? value.sites : [] };
    // send the email on edit only when it changed (it signs the person out)
    save.mutate(user && value.email === user.email ? body : { ...body, email: value.email });
  }

  return (
    <form onSubmit={submit}>
      <Stack>
        {serverError && <Alert color="red">{serverError}</Alert>}
        <TextInput
          label="Email"
          description={
            !user ? 'Cognito sends the temporary password here'
            : emailChanged ? 'Saving signs them out. They sign in with this new email and their same password.'
            : 'Their sign-in email. You can change it; their records and history stay with them.'
          }
          type="email"
          value={form.email}
          onChange={(e) => setForm({ ...form, email: e.currentTarget.value })}
          error={errors.email}
          required
          data-autofocus={!user || undefined}
        />
        <TextInput label="Full name" value={form.name} onChange={(e) => setForm({ ...form, name: e.currentTarget.value })} error={errors.name} required />
        <MobileInput
          label="Mobile"
          description={user && !user.phone ? 'Not added yet – they can also add it themselves under My account' : 'They can also change it themselves under My account'}
          autoComplete="off"
          value={form.phone}
          onChange={(phone) => setForm({ ...form, phone })}
          error={errors.phone}
          required={!user || Boolean(user.phone)}
        />
        <Checkbox.Group
          label="Roles"
          description="Each role is a Cognito group. Most people need one."
          value={form.roles}
          onChange={(v) => setForm({ ...form, roles: v as Role[] })}
          error={errors.roles}
          withAsterisk
        >
          <Stack gap="xs" mt="xs">
            {ROLES.map((r) => (
              <Checkbox key={r} value={r} label={ROLE_LABELS[r]} description={ROLE_DESCRIPTIONS[r]} />
            ))}
          </Stack>
        </Checkbox.Group>
        {sitesNeeded ? (
          <MultiSelect
            label="Sites"
            description={siteOpts.length ? 'Sites this Site HR works for' : 'No sites yet – add them under Administration → Sites first'}
            placeholder="Choose sites"
            data={siteOpts}
            value={form.sites}
            onChange={(v) => setForm({ ...form, sites: v })}
            error={errors.sites}
            searchable
            withAsterisk
            clearable
          />
        ) : (
          form.roles.length > 0 && <Text size="sm" c="dimmed">These roles see every site.</Text>
        )}
        <Group justify="flex-end" mt="xs">
          <Button variant="default" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={save.isPending}>{user ? 'Save changes' : 'Create login'}</Button>
        </Group>
      </Stack>
    </form>
  );
}

type Confirm = { user: HrmsUser; action: 'disable' | 'enable' | 'reset-password' };

const CONFIRM_TEXT: Record<Confirm['action'], { title: string; body: (u: HrmsUser) => string; button: string; color: string }> = {
  disable: {
    title: 'Disable login',
    body: (u) => `${u.name} will be signed out at once and cannot sign in until enabled again. Their records stay as they are.`,
    button: 'Disable',
    color: 'red',
  },
  enable: { title: 'Enable login', body: (u) => `${u.name} will be able to sign in again with their existing password.`, button: 'Enable', color: 'green' },
  'reset-password': {
    title: 'Reset password',
    body: (u) =>
      u.status === 'FORCE_CHANGE_PASSWORD'
        ? `${u.name} has not signed in yet. A new invitation with a fresh temporary password will be emailed to ${u.email}.`
        : `${u.name} will be signed out and emailed a code to ${u.email}. They set a new password at the sign-in screen.` +
          (u.emailVerified === false ? ' Their email will be marked verified first.' : ''),
    button: 'Send',
    color: 'orange',
  },
};

export function UsersPage() {
  const qc = useQueryClient();
  const { me } = useAuth();
  const [search, setSearch] = useState('');
  const [role, setRole] = useState<string | null>(null);
  const [editing, setEditing] = useState<HrmsUser | 'new' | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);

  const [debounced] = useDebouncedValue(search.trim(), 250);
  const paging = usePaging('users', [debounced, role]);
  const q = useQuery({
    queryKey: ['users', debounced, role, paging.query],
    queryFn: () => api<Page<HrmsUser> & { all: number }>('/users', { query: { ...paging.query, q: debounced || undefined, role: role ?? undefined } }),
    placeholderData: keepPreviousData,
  });

  const act = useMutation({
    mutationFn: (c: Confirm) => api<{ outcome?: string }>(`/users/${c.user.sub}/${c.action}`, { method: 'POST' }),
    onSuccess: (r, c) => {
      void qc.invalidateQueries({ queryKey: ['users'] });
      const msg =
        c.action === 'disable' ? `${c.user.name} is disabled and signed out.`
        : c.action === 'enable' ? `${c.user.name} can sign in again.`
        : r.outcome === 'invite_resent' ? `Invitation re-sent to ${c.user.email}.`
        : `Reset code sent to ${c.user.email}.`;
      notifications.show({ color: 'green', message: msg });
      setConfirm(null);
    },
    onError: (e) => notifications.show({ color: 'red', title: 'Could not complete', message: e.message }),
  });

  const rows = q.data?.items ?? [];

  return (
    <>
      <PageHeader
        title="Users"
        subtitle="Sign-in accounts for Site HR, HO and admin staff. Roles are Cognito groups; sites limit what Site HR can see."
        actions={<Button leftSection={<IconPlus size={16} />} onClick={() => setEditing('new')}>New login</Button>}
      />

      <Alert variant="light" color="gray" icon={<IconInfoCircle size={18} />} mb="md">
        Sign-up is closed – logins can only be created here, and Cognito emails a temporary password. Roles are Cognito
        groups set by the server, so nobody can change their own access. Disable people who leave instead of deleting
        them: their past records keep pointing to them.
      </Alert>

      <Group mb="md" gap="sm" wrap="wrap">
        <TextInput
          placeholder="Search name, email, mobile or site"
          leftSection={<IconSearch size={16} />}
          value={search}
          onChange={(e) => setSearch(e.currentTarget.value)}
          w={{ base: '100%', xs: 280 }}
        />
        <Select
          placeholder="All roles"
          data={ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] }))}
          value={role}
          onChange={setRole}
          clearable
          w={{ base: '100%', xs: 200 }}
        />
        {q.data && q.data.total !== q.data.all && <Text size="sm" c="dimmed">{q.data.total} of {q.data.all} match</Text>}
      </Group>

      {q.isError && <Alert color="red" mb="md">{(q.error as Error).message}</Alert>}

      <Card p={0}>
        <Group justify="space-between" px="lg" pt="md" pb="xs">
          <div>
            <Text fw={600}>People with access</Text>
            <Text size="xs" c="dimmed">Site HR see only their sites; HO, Salary and Super Admin see every site.</Text>
          </div>
          {q.data && <Badge variant="light" color="gray" size="lg">{q.data.all}</Badge>}
        </Group>
        <Table.ScrollContainer minWidth={780}>
          <Table highlightOnHover verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Name</Table.Th>
                <Table.Th>Roles</Table.Th>
                <Table.Th>Sites</Table.Th>
                <Table.Th>Status</Table.Th>
                <Table.Th>Created</Table.Th>
                <Table.Th w={48} />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {q.isLoading && (
                <Table.Tr><Table.Td colSpan={6}><Group justify="center" p="md"><Loader size="sm" /></Group></Table.Td></Table.Tr>
              )}
              {!q.isLoading && !rows.length && (
                <Table.Tr><Table.Td colSpan={6}><Text c="dimmed" ta="center" p="md">No logins match</Text></Table.Td></Table.Tr>
              )}
              {rows.map((u) => {
                const st = statusOf(u);
                const self = u.sub === me?.sub;
                return (
                  <Table.Tr key={u.sub} opacity={u.enabled ? 1 : 0.6}>
                    <Table.Td>
                      <Text fw={500} size="sm">{u.name}{self && <Text span c="dimmed" size="xs"> (you)</Text>}</Text>
                      <Group gap={6} wrap="nowrap">
                        <Text size="xs" c="dimmed">{u.email}</Text>
                        {u.phone ? <Text size="xs" c="dimmed">· {formatPhone(u.phone)}</Text> : <Text size="xs" c="orange">· no mobile</Text>}
                        {u.emailVerified === false && (
                          <Tooltip label="Made outside the app. Password reset won't work until verified – use Reset password here, which verifies it.">
                            <Badge size="xs" color="orange" variant="light">Email not verified</Badge>
                          </Tooltip>
                        )}
                      </Group>
                    </Table.Td>
                    <Table.Td>
                      <Group gap={4}>{u.roles.map((r) => <Badge key={r} variant="light" size="sm">{ROLE_LABELS[r]}</Badge>)}</Group>
                    </Table.Td>
                    <Table.Td><Text size="sm">{u.sites.length ? u.sites.join(', ') : <Text span c="dimmed" size="sm">All sites</Text>}</Text></Table.Td>
                    <Table.Td><Badge color={st.color} variant="dot">{st.label}</Badge></Table.Td>
                    <Table.Td><Text size="sm">{fmtDate(u.createdAt)}</Text></Table.Td>
                    <Table.Td>
                      <Menu position="bottom-end" withinPortal>
                        <Menu.Target>
                          <ActionIcon variant="subtle" color="gray" aria-label={`Actions for ${u.name}`}><IconDots size={18} /></ActionIcon>
                        </Menu.Target>
                        <Menu.Dropdown>
                          <Menu.Item leftSection={<IconPencil size={16} />} onClick={() => setEditing(u)}>Edit login</Menu.Item>
                          {u.enabled && (
                            <Menu.Item leftSection={<IconKey size={16} />} onClick={() => setConfirm({ user: u, action: 'reset-password' })}>
                              {u.status === 'FORCE_CHANGE_PASSWORD' ? 'Resend invitation' : 'Reset password'}
                            </Menu.Item>
                          )}
                          {u.enabled ? (
                            <Menu.Item color="red" leftSection={<IconUserOff size={16} />} disabled={self} onClick={() => setConfirm({ user: u, action: 'disable' })}>
                              Disable login
                            </Menu.Item>
                          ) : (
                            <Menu.Item leftSection={<IconUserCheck size={16} />} onClick={() => setConfirm({ user: u, action: 'enable' })}>Enable login</Menu.Item>
                          )}
                        </Menu.Dropdown>
                      </Menu>
                    </Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
        <TablePager paging={paging} data={q.data} noun="logins" />
      </Card>

      <Modal opened={editing !== null} onClose={() => setEditing(null)} title={editing === 'new' ? 'New login' : 'Edit login'} size="lg">
        {editing !== null && <UserForm key={editing === 'new' ? 'new' : editing.sub} user={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      </Modal>

      <Modal opened={confirm !== null} onClose={() => setConfirm(null)} title={confirm ? CONFIRM_TEXT[confirm.action].title : ''}>
        {confirm && (
          <Stack>
            <Text size="sm">{CONFIRM_TEXT[confirm.action].body(confirm.user)}</Text>
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setConfirm(null)}>Cancel</Button>
              <Button color={CONFIRM_TEXT[confirm.action].color} loading={act.isPending} onClick={() => act.mutate(confirm)}>
                {CONFIRM_TEXT[confirm.action].button}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </>
  );
}
