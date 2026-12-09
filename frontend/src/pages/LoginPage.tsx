/**
 * Sign-in related routes. All forms are the app's own (VE look); Amplify sends what the user
 * types to Cognito, which checks the password and issues the session. Nothing redirects to
 * the Cognito domain.
 *
 *   /login            → email + password, then any step Cognito asks for
 *                       (first-login new password, authenticator code / setup)
 *   /forgot-password  → email → code from email + new password
 *   /logout           → signs out → /signed-out
 *   /signed-out       → "You are signed out" + Sign in again
 *   /signup           → no self sign-up: email the administrator for a login
 */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Center,
  Code,
  Divider,
  Group,
  Loader,
  PasswordInput,
  PinInput,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import {
  IconAlertCircle,
  IconFingerprint,
  IconInfoCircle,
  IconKey,
  IconLock,
  IconLogin,
  IconMail,
  IconMailForward,
  IconReportMoney,
  IconShieldCheck,
} from '@tabler/icons-react';
import { Link, Navigate, useNavigate } from 'react-router';
import { QRCodeSVG } from 'qrcode.react';
import { PASSWORD_HINT, passwordProblems } from '@hrms/shared';
import { useAppDispatch, useAppSelector } from '../store/index.ts';
import {
  answerChallenge,
  finishPasswordReset,
  restartSignIn,
  signInDev,
  signInWithPassword,
  signOut,
  startPasswordReset,
} from '../auth/authSlice.ts';
import { AUTH_MODE } from '../auth/session.ts';
import logo from '../assets/ve-logo.svg';
import logoWhite from '../assets/ve-logo-white.svg';

// ---------------- shared layout ----------------

const FEATURES = [
  { icon: IconShieldCheck, title: 'KYC onboarding', text: 'Site HR registers staff; HO verifies Aadhaar, PAN and bank and issues the GP number.' },
  { icon: IconFingerprint, title: 'Biometric attendance', text: 'Punches from every site machine, synced hourly.' },
  { icon: IconReportMoney, title: 'Daily-wage payroll', text: 'Gujarat PF, ESIC, PT and LWF with client compliance reports.' },
];

function BrandPanel() {
  return (
    <aside className="ve-login-brand">
      <img src={logoWhite} alt="Vishal Enterprise" style={{ height: 72, width: 'auto', alignSelf: 'flex-start' }} />
      <Stack gap={36} maw={460}>
        <Stack gap="sm">
          <Text size="xs" fw={600} tt="uppercase" lts={1.5} c="rgba(255,255,255,0.65)">VE &amp; VEPL · HRMS</Text>
          <Title order={1} c="white" fz={36} lh={1.15}>Workforce onboarding, attendance and payroll in one place</Title>
        </Stack>
        <Stack gap="lg">
          {FEATURES.map((f) => (
            <Group key={f.title} gap="md" wrap="nowrap" align="flex-start">
              <div className="ve-login-feature-icon"><f.icon size={20} stroke={1.6} /></div>
              <div>
                <Text fw={600} c="white">{f.title}</Text>
                <Text size="sm" c="rgba(255,255,255,0.72)">{f.text}</Text>
              </div>
            </Group>
          ))}
        </Stack>
      </Stack>
      <Text size="xs" c="rgba(255,255,255,0.55)">© {new Date().getFullYear()} Vishal Enterprise · For authorised staff only</Text>
    </aside>
  );
}

/** Navy brand panel + a centred card, used by every sign-in route. */
function AuthScreen({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return (
    <div className="ve-login">
      <BrandPanel />
      <Center py="xl" px="md">
        {wide ? children : <Card w={440} maw="calc(100vw - 32px)" p={36} radius="lg" shadow="md" className="ve-login-card">{children}</Card>}
      </Center>
    </div>
  );
}

function Heading({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <Stack align="center" gap={6} mb="lg">
      <img src={logo} alt="Vishal Enterprise" className="ve-login-form-logo" style={{ height: 64, width: 'auto', marginBottom: 8 }} />
      <Title order={2} ta="center">{title}</Title>
      {subtitle && <Text c="dimmed" size="sm" ta="center">{subtitle}</Text>}
    </Stack>
  );
}

function Messages() {
  const { error, notice } = useAppSelector((s) => s.auth);
  return (
    <>
      {notice && <Alert color="blue" variant="light" icon={<IconInfoCircle />}>{notice}</Alert>}
      {error && <Alert color="red" variant="light" icon={<IconAlertCircle />}>{error}</Alert>}
    </>
  );
}

/** Spinner card shown while the browser is on its way to / back from Cognito. */
function Handover({ title, text }: { title: string; text: string }) {
  return (
    <AuthScreen>
      <Heading title={title} />
      <Stack align="center" gap="sm">
        <Loader />
        <Text size="sm" c="dimmed" ta="center">{text}</Text>
      </Stack>
    </AuthScreen>
  );
}

// ---------------- /login ----------------

/** New password + confirm, checked against the Cognito password policy before sending. */
function NewPasswordFields({ value, onChange, confirm, onConfirm }: { value: string; onChange: (v: string) => void; confirm: string; onConfirm: (v: string) => void }) {
  const problems = value ? passwordProblems(value) : [];
  return (
    <>
      <PasswordInput
        label="New password"
        description={PASSWORD_HINT}
        autoComplete="new-password"
        leftSection={<IconLock size={16} />}
        value={value}
        onChange={(e) => onChange(e.currentTarget.value)}
        error={problems.length ? `Needs ${problems.join(', ')}` : undefined}
        size="md"
        required
        autoFocus
      />
      <PasswordInput
        label="Confirm new password"
        autoComplete="new-password"
        leftSection={<IconLock size={16} />}
        value={confirm}
        onChange={(e) => onConfirm(e.currentTarget.value)}
        error={confirm && confirm !== value ? 'Passwords do not match' : undefined}
        size="md"
        required
      />
    </>
  );
}

const passwordOk = (pw: string, confirm: string) => pw === confirm && passwordProblems(pw).length === 0;

function CodeInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Center>
      <PinInput length={6} type="number" oneTimeCode autoFocus value={value} onChange={onChange} size="md" aria-label="6-digit code" />
    </Center>
  );
}

export function LoginPage() {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const { step, busy, username, totpUri, resetStep } = useAppSelector((s) => s.auth);
  const [email, setEmail] = useState(username);
  const [password, setPassword] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [code, setCode] = useState('');

  // Cognito said the admin reset this password: finish on the reset screen
  useEffect(() => {
    if (resetStep === 'confirm') navigate('/forgot-password');
  }, [resetStep, navigate]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const r =
      step === 'password'
        ? await dispatch(AUTH_MODE === 'dev' ? signInDev({ email, password }) : signInWithPassword({ email, password }))
        : await dispatch(answerChallenge(step === 'newPassword' ? newPw : code));
    setPassword('');
    setCode('');
    if (r.meta.requestStatus === 'fulfilled') {
      setNewPw('');
      setConfirm('');
    }
  }

  const back = (
    <Anchor component="button" type="button" size="sm" onClick={() => dispatch(restartSignIn())}>
      ← Back to sign in
    </Anchor>
  );

  let title = 'Welcome back';
  let subtitle = 'Sign in to VE HRMS with your email and password';
  let body: ReactNode;
  let action = 'Sign in';
  let canSubmit = Boolean(email && password);

  if (step === 'newPassword') {
    title = 'Set your password';
    subtitle = username;
    body = <NewPasswordFields value={newPw} onChange={setNewPw} confirm={confirm} onConfirm={setConfirm} />;
    action = 'Set password and sign in';
    canSubmit = passwordOk(newPw, confirm);
  } else if (step === 'totp') {
    title = 'Two-step verification';
    subtitle = 'Enter the 6-digit code from your authenticator app';
    body = <CodeInput value={code} onChange={setCode} />;
    action = 'Verify';
    canSubmit = code.length === 6;
  } else if (step === 'totpSetup') {
    title = 'Set up two-step verification';
    subtitle = 'Scan with Google or Microsoft Authenticator, then enter the code';
    body = (
      <Stack align="center" gap="xs">
        {totpUri && <QRCodeSVG value={totpUri} size={160} marginSize={2} />}
        {totpUri && <Code fz="xs">{new URL(totpUri).searchParams.get('secret')}</Code>}
        <CodeInput value={code} onChange={setCode} />
      </Stack>
    );
    action = 'Verify and sign in';
    canSubmit = code.length === 6;
  } else {
    body = (
      <>
        <TextInput
          label="Email"
          type="email"
          placeholder="you@company.in"
          autoComplete="username"
          leftSection={<IconMail size={16} />}
          value={email}
          onChange={(e) => setEmail(e.currentTarget.value)}
          size="md"
          required
          autoFocus
        />
        <PasswordInput
          label="Password"
          placeholder="Your password"
          autoComplete="current-password"
          leftSection={<IconLock size={16} />}
          value={password}
          onChange={(e) => setPassword(e.currentTarget.value)}
          size="md"
          required
        />
        <Group justify="flex-end" mt={-6}>
          <Anchor component={Link} to="/forgot-password" size="sm">Forgot password?</Anchor>
        </Group>
      </>
    );
  }

  return (
    <AuthScreen>
      <Heading title={title} subtitle={subtitle} />
      <form onSubmit={submit}>
        <Stack>
          <Messages />
          {body}
          <Button type="submit" size="md" leftSection={step === 'password' ? <IconLogin size={18} /> : undefined} loading={busy} disabled={!canSubmit} fullWidth>
            {action}
          </Button>
          {step === 'password' ? (
            <Text size="sm" c="dimmed" ta="center">
              Don't have a login? <Anchor component={Link} to="/signup" size="sm">Ask your administrator</Anchor>
            </Text>
          ) : (
            <Center>{back}</Center>
          )}
          {AUTH_MODE === 'dev' && step === 'password' && (
            <>
              <Divider />
              <Group gap={8} wrap="nowrap" align="flex-start">
                <Badge variant="light" color="yellow" radius="sm" style={{ flexShrink: 0 }}>Local</Badge>
                <Text size="xs" c="dimmed">Development copy: the password is checked locally (LOCAL_DEV_PASSWORD), not by Cognito.</Text>
              </Group>
            </>
          )}
        </Stack>
      </form>
    </AuthScreen>
  );
}

// ---------------- /forgot-password ----------------

export function ForgotPasswordPage() {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const { resetStep, username, codeDestination, busy } = useAppSelector((s) => s.auth);
  const [email, setEmail] = useState(username);
  const [code, setCode] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirm, setConfirm] = useState('');

  if (AUTH_MODE === 'dev') {
    return (
      <AuthScreen>
        <Heading title="Reset your password" />
        <Stack>
          <Alert color="yellow" variant="light">
            Passwords belong to Cognito. On this local copy every login uses LOCAL_DEV_PASSWORD from .env.
          </Alert>
          <Button component={Link} to="/login" variant="light">Back to sign in</Button>
        </Stack>
      </AuthScreen>
    );
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (resetStep === 'request') {
      await dispatch(startPasswordReset(email));
      return;
    }
    const r = await dispatch(finishPasswordReset({ code, newPassword: newPw }));
    if (r.meta.requestStatus === 'fulfilled') navigate('/login');
  }

  const confirmStep = resetStep === 'confirm';
  return (
    <AuthScreen>
      <Heading
        title={confirmStep ? 'Choose a new password' : 'Forgot your password?'}
        subtitle={confirmStep ? `Enter the code sent to ${codeDestination ?? username}` : "Enter your email and we'll send you a reset code"}
      />
      <form onSubmit={submit}>
        <Stack>
          <Messages />
          {confirmStep ? (
            <>
              <TextInput
                label="Code from email"
                inputMode="numeric"
                autoComplete="one-time-code"
                leftSection={<IconKey size={16} />}
                value={code}
                onChange={(e) => setCode(e.currentTarget.value)}
                size="md"
                required
              />
              <NewPasswordFields value={newPw} onChange={setNewPw} confirm={confirm} onConfirm={setConfirm} />
            </>
          ) : (
            <TextInput
              label="Email"
              type="email"
              placeholder="you@company.in"
              autoComplete="username"
              leftSection={<IconMail size={16} />}
              value={email}
              onChange={(e) => setEmail(e.currentTarget.value)}
              size="md"
              required
              autoFocus
            />
          )}
          <Button
            type="submit"
            size="md"
            loading={busy}
            disabled={confirmStep ? !code.trim() || !passwordOk(newPw, confirm) : !email}
            fullWidth
          >
            {confirmStep ? 'Change password' : 'Email me a code'}
          </Button>
          <Group justify="space-between">
            <Anchor component={Link} to="/login" size="sm" onClick={() => dispatch(restartSignIn())}>← Back to sign in</Anchor>
            {confirmStep && (
              <Anchor component="button" type="button" size="sm" onClick={() => dispatch(startPasswordReset(username))}>
                Send a new code
              </Anchor>
            )}
          </Group>
        </Stack>
      </form>
    </AuthScreen>
  );
}

// ---------------- /logout, /signed-out ----------------

export function LogoutPage() {
  const dispatch = useAppDispatch();
  const status = useAppSelector((s) => s.auth.status);
  const started = useRef(false);
  useEffect(() => {
    // wait for the start-up session check, or it could mark the user signed in again afterwards
    if (started.current || status === 'booting') return;
    started.current = true;
    void dispatch(signOut());
  }, [dispatch, status]);
  if (status === 'signedOut') return <Navigate to="/signed-out" replace />;
  return <Handover title="Signing out" text="Ending your session…" />;
}

export function SignedOutPage() {
  return (
    <AuthScreen>
      <Heading title="You are signed out" subtitle="Your session has ended on this device." />
      <Stack>
        <Messages />
        <Button component={Link} to="/login" size="md" leftSection={<IconLogin size={18} />} fullWidth>
          Sign in again
        </Button>
        <Group justify="center">
          <Anchor component={Link} to="/forgot-password" size="sm">Forgot password?</Anchor>
        </Group>
      </Stack>
    </AuthScreen>
  );
}

// ---------------- /signup ----------------

/** Who creates logins. Set VITE_ACCESS_REQUEST_EMAIL in .env to change it. */
const ACCESS_EMAIL = import.meta.env.VITE_ACCESS_REQUEST_EMAIL || 'mvp.itgroup+admin@gmail.com';

/** Pre-filled "please create my login" email, so the admin gets everything needed in one go. */
function accessRequestMailto(): string {
  const body = [
    'Hello,',
    '',
    'Please create a VE HRMS login for me.',
    '',
    'Full name: ',
    'Work email: ',
    'Mobile: ',
    'Company (VE / VEPL): ',
    'Site / office: ',
    'Role needed (Site HR / HO Team / HO HR-Admin / Salary): ',
    'Reporting manager: ',
    '',
    'Thank you.',
  ].join('\n');
  return `mailto:${ACCESS_EMAIL}?subject=${encodeURIComponent('HRMS login request')}&body=${encodeURIComponent(body)}`;
}

export function SignupPage() {
  return (
    <AuthScreen>
      <Heading title="Need an HRMS login?" />
      <Stack>
        <Text size="sm">
          Accounts are not self-registered. The HO administrator creates your login and assigns your role and sites; you
          then receive an email with a temporary password.
        </Text>
        <Button component="a" href={accessRequestMailto()} size="md" leftSection={<IconMailForward size={18} />} fullWidth>
          Email the administrator to create my login
        </Button>
        <Text size="xs" c="dimmed" ta="center">
          Opens your email app with a request addressed to <Anchor href={`mailto:${ACCESS_EMAIL}`} size="xs">{ACCESS_EMAIL}</Anchor>.
          Fill in your details and send.
        </Text>
        <Divider label="Already have a login?" labelPosition="center" />
        <Group grow>
          <Button component={Link} to="/login" variant="default" leftSection={<IconLogin size={16} />}>Sign in</Button>
          <Button component={Link} to="/forgot-password" variant="default" leftSection={<IconKey size={16} />}>Forgot password</Button>
        </Group>
      </Stack>
    </AuthScreen>
  );
}
