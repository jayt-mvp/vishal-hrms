import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { Alert, Anchor, Badge, Button, Card, Code, Group, Paper, PasswordInput, PinInput, SimpleGrid, Stack, Text, TextInput, ThemeIcon, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconDeviceMobile, IconInfoCircle, IconPencil, IconPlus, IconShieldCheck } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchMFAPreference, setUpTOTP, signOut as amplifySignOut, updateMFAPreference, updatePassword, verifyTOTPSetup } from 'aws-amplify/auth';
import { QRCodeSVG } from 'qrcode.react';
import { PASSWORD_HINT, ROLE_DESCRIPTIONS, ROLE_LABELS, formatPhone, passwordProblems, validatePhone, type HrmsUser } from '@hrms/shared';
import { api, ApiError } from '../lib/api.ts';
import { MobileInput } from '../components/MobileInput.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { useAuth } from '../auth/useAuth.ts';
import { APP_NAME, AUTH_MODE } from '../auth/session.ts';

/** Mobile number on My account – the one profile field people change themselves (any role). */
function MobileNumber() {
  const qc = useQueryClient();
  const account = useQuery({ queryKey: ['account'], queryFn: () => api<HrmsUser>('/account') });
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (phone: string) => api<HrmsUser>('/account', { method: 'PUT', body: { phone } }),
    onSuccess: (u) => {
      qc.setQueryData(['account'], u);
      void qc.invalidateQueries({ queryKey: ['users'] });
      setDraft(null);
      notifications.show({ color: 'green', message: `Mobile number saved: ${formatPhone(u.phone)}` });
    },
    onError: (e) => setError((e instanceof ApiError && (e.details as { fields?: { phone?: string } } | undefined)?.fields?.phone) || e.message),
  });
  const phone = account.data?.phone ?? '';

  if (draft !== null) {
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const p = validatePhone(draft);
          setError(p.error ?? null);
          if (p.phone) save.mutate(p.phone);
        }}
      >
        <Stack gap="xs">
          <MobileInput
            label="Mobile"
            value={draft}
            onChange={setDraft}
            error={error}
            autoFocus
          />
          <Group gap="xs" justify="flex-end">
            <Button variant="default" onClick={() => { setDraft(null); setError(null); }}>Cancel</Button>
            <Button type="submit" loading={save.isPending}>Save</Button>
          </Group>
        </Stack>
      </form>
    );
  }
  return (
    <div>
      <Text size="xs" c="dimmed">Mobile</Text>
      {account.isLoading ? (
        <Text c="dimmed">…</Text>
      ) : phone ? (
        <Group gap="sm" justify="space-between">
          <Text>{formatPhone(phone)}</Text>
          <Button variant="default" leftSection={<IconPencil size={16} />} onClick={() => setDraft(phone)}>Change</Button>
        </Group>
      ) : (
        <Paper withBorder radius="md" p="sm" mt={4} bg="var(--mantine-color-orange-light)" style={{ borderColor: 'var(--mantine-color-orange-3)' }}>
          <Group justify="space-between" gap="sm" wrap="wrap">
            <Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
              <ThemeIcon variant="light" color="orange" radius="xl" size="md"><IconDeviceMobile size={16} /></ThemeIcon>
              <div style={{ minWidth: 0 }}>
                <Text size="sm" fw={500}>No mobile number yet</Text>
                <Text size="xs" c="dimmed">Add it so your team can reach you by phone.</Text>
              </div>
            </Group>
            <Button leftSection={<IconPlus size={16} />} onClick={() => setDraft('')}>Add mobile number</Button>
          </Group>
        </Paper>
      )}
      {account.isError && <Text size="xs" c="red">{account.error.message}</Text>}
    </div>
  );
}

function Profile() {
  const { me } = useAuth();
  if (!me) return null;
  return (
    <Card>
      <Title order={4} mb="sm">Profile</Title>
      <Stack gap="xs">
        <div><Text size="xs" c="dimmed">Name</Text><Text>{me.name}</Text></div>
        <div><Text size="xs" c="dimmed">Email</Text><Text>{me.email}</Text></div>
        <MobileNumber />
        <div>
          <Text size="xs" c="dimmed">Sites</Text>
          <Text>{me.allSites ? 'All sites' : me.sites.join(', ') || 'None assigned'}</Text>
        </div>
        <div>
          <Text size="xs" c="dimmed" mb={4}>Roles</Text>
          <Stack gap={6}>
            {me.roles.map((r) => (
              <Group key={r} gap="xs" wrap="nowrap" align="flex-start">
                <Badge variant="light" style={{ flexShrink: 0 }}>{ROLE_LABELS[r]}</Badge>
                <Text size="sm" c="dimmed">{ROLE_DESCRIPTIONS[r]}</Text>
              </Group>
            ))}
          </Stack>
        </div>
        <Text size="xs" c="dimmed" mt="xs">You can change your mobile number here. Name, email, roles and sites are managed by the Super Admin.</Text>
      </Stack>
    </Card>
  );
}

export function ChangePassword() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const problems = next ? passwordProblems(next) : [];
  const m = useMutation({
    mutationFn: () => updatePassword({ oldPassword: current, newPassword: next }),
    onSuccess: () => {
      setCurrent('');
      setNext('');
      setConfirm('');
      notifications.show({ color: 'green', message: 'Password changed' });
    },
  });
  return (
    <Card id="password" style={{ scrollMarginTop: 80 }}>
      <Title order={4} mb="sm">Change password</Title>
      <form onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
        <Stack>
          {m.isError && <Alert color="red">{m.error.message}</Alert>}
          <PasswordInput label="Current password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.currentTarget.value)} required />
          <PasswordInput
            label="New password"
            description={PASSWORD_HINT}
            autoComplete="new-password"
            value={next}
            onChange={(e) => setNext(e.currentTarget.value)}
            error={problems.length ? `Needs ${problems.join(', ')}` : undefined}
            required
          />
          <PasswordInput
            label="Confirm new password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.currentTarget.value)}
            error={confirm && confirm !== next ? 'Passwords do not match' : undefined}
            required
          />
          <Group justify="flex-end">
            <Button type="submit" loading={m.isPending} disabled={!current || problems.length > 0 || next !== confirm}>Change password</Button>
          </Group>
        </Stack>
      </form>
    </Card>
  );
}

/** Optional TOTP (authenticator app). Cognito asks for the code at every sign-in once on. */
function TwoStep() {
  const { me } = useAuth();
  const qc = useQueryClient();
  const pref = useQuery({ queryKey: ['mfa'], queryFn: fetchMFAPreference });
  const [setup, setSetup] = useState<{ uri: string; secret: string } | null>(null);
  const [code, setCode] = useState('');
  const on = Boolean(pref.data?.enabled?.includes('TOTP'));

  const start = useMutation({
    mutationFn: async () => {
      const d = await setUpTOTP();
      return { uri: d.getSetupUri(APP_NAME, me?.email).toString(), secret: d.sharedSecret };
    },
    onSuccess: setSetup,
  });
  const verify = useMutation({
    mutationFn: async () => {
      await verifyTOTPSetup({ code });
      await updateMFAPreference({ totp: 'PREFERRED' });
    },
    onSuccess: () => {
      setSetup(null);
      setCode('');
      void qc.invalidateQueries({ queryKey: ['mfa'] });
      notifications.show({ color: 'green', message: 'Two-step verification is on' });
    },
    onError: () => setCode(''),
  });
  const turnOff = useMutation({
    mutationFn: () => updateMFAPreference({ totp: 'DISABLED' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['mfa'] });
      notifications.show({ message: 'Two-step verification is off' });
    },
  });
  const err = start.error ?? verify.error ?? turnOff.error ?? pref.error;

  return (
    <Card>
      <Group justify="space-between" mb="sm">
        <Title order={4}>Two-step verification</Title>
        {pref.data && <Badge color={on ? 'green' : 'gray'} variant="light">{on ? 'On' : 'Off'}</Badge>}
      </Group>
      <Stack>
        {err && <Alert color="red">{err.message}</Alert>}
        <Text size="sm" c="dimmed">
          After your password, ask for a 6-digit code from an authenticator app (Google Authenticator, Microsoft Authenticator).
          Recommended for HO and admin logins, which can see Aadhaar and bank details.
        </Text>
        {setup ? (
          <form onSubmit={(e) => { e.preventDefault(); verify.mutate(); }}>
            <Stack align="center" gap="xs">
              <QRCodeSVG value={setup.uri} size={168} marginSize={2} />
              <Text size="xs" c="dimmed">Can't scan? Enter this key:</Text>
              <Code fz="xs">{setup.secret}</Code>
              <PinInput length={6} type="number" oneTimeCode value={code} onChange={setCode} aria-label="Authenticator code" />
              <Group>
                <Button variant="default" onClick={() => setSetup(null)}>Cancel</Button>
                <Button type="submit" loading={verify.isPending} disabled={code.length !== 6}>Verify and turn on</Button>
              </Group>
            </Stack>
          </form>
        ) : on ? (
          <Group justify="flex-end">
            <Button variant="default" color="red" loading={turnOff.isPending} onClick={() => turnOff.mutate()}>Turn off</Button>
          </Group>
        ) : (
          <Group justify="flex-end">
            <Button leftSection={<IconShieldCheck size={16} />} loading={start.isPending} onClick={() => start.mutate()}>Set up authenticator app</Button>
          </Group>
        )}
      </Stack>
    </Card>
  );
}

function Devices() {
  const m = useMutation({ mutationFn: () => amplifySignOut({ global: true }), onSuccess: () => window.location.assign('/') });
  return (
    <Card>
      <Title order={4} mb="sm">Signed-in devices</Title>
      <Stack>
        <Text size="sm" c="dimmed">Signs you out on every browser and phone, including this one. Use it if you signed in on a shared computer.</Text>
        {m.isError && <Alert color="red">{m.error.message}</Alert>}
        <Group justify="flex-end">
          <Button variant="default" loading={m.isPending} onClick={() => m.mutate()}>Sign out everywhere</Button>
        </Group>
      </Stack>
    </Card>
  );
}

export function AccountPage() {
  const { hash } = useLocation();
  // "Change password" in the user menu links to #password
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: 'smooth' });
  }, [hash]);
  return (
    <>
      <PageHeader
        title="My account"
        subtitle="Your profile, password and sign-in security. Forgot your password? Sign out and use “Forgot your password?” on the sign-in page."
      />
      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="lg">
        <Stack gap="lg">
          <Profile />
          {AUTH_MODE === 'cognito' && <Devices />}
        </Stack>
        {AUTH_MODE === 'cognito' ? (
          <Stack gap="lg">
            <ChangePassword />
            <TwoStep />
          </Stack>
        ) : (
          <Alert color="yellow" variant="light" icon={<IconInfoCircle />} title="Local development sign-in">
            Password change, two-step verification and sign-out-everywhere come from Cognito. They appear here when the
            app runs with VITE_AUTH_MODE=cognito or in AWS.
          </Alert>
        )}
      </SimpleGrid>
    </>
  );
}

/** /account/password – change password while signed in (Cognito has no hosted page for this). */
export function ChangePasswordPage() {
  return (
    <>
      <PageHeader title="Change password" subtitle="Choose a new password for your HRMS login" crumb="Change password" />
      <Stack maw={560} gap="md">
        {AUTH_MODE === 'cognito' ? (
          <>
            <ChangePassword />
            <Text size="sm" c="dimmed">
              Forgot your current password? <Anchor component={Link} to="/forgot-password">Reset it by email</Anchor>.
            </Text>
          </>
        ) : (
          <Alert color="yellow" variant="light" icon={<IconInfoCircle />}>
            Passwords belong to Cognito and are not used with the local dev sign-in.
          </Alert>
        )}
      </Stack>
    </>
  );
}
