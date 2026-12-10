import { Badge, Group, MultiSelect, Paper, Radio, Stack, Tabs, Text } from '@mantine/core';
import { IconBuildingFactory2, IconClockHour4, IconFingerprint } from '@tabler/icons-react';
import { useNavigate } from 'react-router';
import { ShiftsTab } from '../shifts/ShiftsTab.tsx';
import { shiftSummary, useShifts } from '../shifts/data.ts';
import { SITE_TYPES, SITE_TYPE_LABELS, siteCompanies, siteNeeds, type Device, type Site } from '@hrms/shared';
import { PageHeader } from '../components/PageHeader.tsx';
import { MasterCrud, useMaster, type FieldDef, type SectionDef } from '../components/MasterCrud.tsx';
import { useAuth } from '../auth/useAuth.ts';
import { useCompanies } from '../lib/companies.ts';
import { CompanyBadge } from '../components/CompanyBadge.tsx';

/** The add / edit site form, in three parts. */
const SITE_SECTIONS: SectionDef[] = [
  { key: 'details', title: 'Site details' },
  { key: 'companies', title: 'Companies', description: 'Every company with employees at this site – at least one' },
  { key: 'needs', title: 'Checks', description: 'Switched on: Site HR must fill it in before sending the employee to HO' },
  { key: 'numbers', title: 'Statutory numbers', description: 'Switched on: needed before sending to HO. Off: optional, but checked if filled in', tileCols: 3 },
];

type CompanyOpt = { value: string; label: string };

/**
 * Pick the site's companies; with more than one, choose the main one (stored first – new employees
 * at the site get it). Companies come from the Companies page; a switched-off one stays listed so
 * older sites still show theirs.
 */
function CompaniesPicker({ opts, value, onChange, error }: { opts: CompanyOpt[]; value: unknown; onChange: (v: unknown) => void; error?: string }) {
  const chosen = Array.isArray(value) ? (value as string[]) : [];
  const name = (code: string) => opts.find((o) => o.value === code)?.label ?? code;
  return (
    <Stack gap="xs">
      <MultiSelect
        aria-label="Companies"
        placeholder={chosen.length ? undefined : 'Choose one or more'}
        data={opts}
        value={chosen}
        // a newly added company goes last, so the main one stays first
        onChange={(v) => onChange([...chosen.filter((c) => v.includes(c)), ...v.filter((c) => !chosen.includes(c))])}
        searchable
        error={error}
      />
      {chosen.length > 1 ? (
        <Paper withBorder radius="md" p="sm" bg="var(--mantine-color-gray-light)">
          <Radio.Group
            label="Main company"
            description="New employees at this site get it; HR can pick another of the site's companies per employee"
            value={chosen[0]}
            onChange={(main) => onChange([main, ...chosen.filter((c) => c !== main)])}
          >
            <Group mt="xs" gap="lg">
              {/* in list order, so the buttons stay put when the main one changes */}
              {opts.filter((o) => chosen.includes(o.value)).map((o) => <Radio key={o.value} value={o.value} label={name(o.value)} />)}
            </Group>
          </Radio.Group>
        </Paper>
      ) : (
        chosen.length === 1 && <Text size="xs" c="dimmed">New employees at this site get this company. Add more if other companies also work here.</Text>
      )}
    </Stack>
  );
}

const siteFields = (companyOpts: CompanyOpt[]): FieldDef[] => [
  { section: 'details', name: 'code', label: 'Site code', kind: 'text', isId: true, upper: true, required: true, placeholder: 'SITE-A', description: 'Used on logins and employees. Cannot be changed later.' },
  { section: 'details', name: 'name', label: 'Site name', kind: 'text', required: true, placeholder: 'Dahej project site' },
  { section: 'details', name: 'type', label: 'Type', kind: 'select', options: SITE_TYPES.map((t) => ({ value: t, label: SITE_TYPE_LABELS[t] })), required: true },
  { section: 'details', name: 'state', label: 'State', kind: 'text', required: true },
  { section: 'details', name: 'city', label: 'City', kind: 'text' },
  { section: 'details', name: 'address', label: 'Address', kind: 'textarea', wide: true },
  {
    section: 'companies',
    name: 'companies',
    label: 'Companies',
    kind: 'multiselect',
    wide: true,
    render: (p) => <CompaniesPicker opts={companyOpts} {...p} />,
  },
  // what this site's client asks for – registrations at the site ask only for these (04 / 10 Dec 2026)
  { section: 'needs', name: 'needsMedical', label: 'Medical certificate', kind: 'switch', defaultOn: true, description: 'Fitness certificate dates and the document' },
  { section: 'needs', name: 'needsPolice', label: 'Police verification', kind: 'switch', defaultOn: true, description: 'Verification dates' },
  { section: 'numbers', name: 'needsPf', label: 'PF number', kind: 'switch', description: 'Member ID, 22 characters' },
  { section: 'numbers', name: 'needsUan', label: 'UAN', kind: 'switch', description: 'PF account number, 12 digits' },
  { section: 'numbers', name: 'needsEsic', label: 'ESIC number', kind: 'switch', description: 'IP number, 10 digits' },
];

function SitesTab({ canEdit }: { canEdit: boolean }) {
  const shifts = useShifts();
  const navigate = useNavigate();
  const companies = useCompanies().data ?? [];
  const companyOpts = companies.map((c) => ({ value: c.code, label: `${c.code} – ${c.name}${c.active ? '' : ' (switched off)'}` }));
  return (
    <MasterCrud
      kind="sites"
      title="Sites"
      subtitle="Click a site to see its Site HR, employees, shifts, machines and documents."
      canEdit={canEdit}
      fields={siteFields(companyOpts)}
      sections={SITE_SECTIONS}
      defaults={{ companies: companies.filter((c) => c.active).slice(0, 1).map((c) => c.code), type: 'SITE', state: 'Gujarat', active: true, needsMedical: true, needsPolice: true, needsPf: false, needsUan: false, needsEsic: false }}
      onRowClick={(s) => navigate(`/admin/sites/${encodeURIComponent(s.code)}`)}
      columns={[
        { label: 'Code', w: 120, render: (s) => <Text fw={600} size="sm">{s.code}</Text> },
        {
          label: 'Site',
          render: (s) => (
            <>
              <Text size="sm">{s.name}</Text>
              <Text size="xs" c="dimmed">{SITE_TYPE_LABELS[s.type]} · {[s.city, s.state].filter(Boolean).join(', ')}</Text>
            </>
          ),
        },
        {
          label: 'Companies',
          w: 140,
          render: (s) => (
            <Group gap={4}>
              {siteCompanies(s).map((c) => <CompanyBadge key={c} code={c} />)}
            </Group>
          ),
        },
        {
          label: 'Asks for',
          w: 180,
          render: (s) => {
            const n = siteNeeds(s);
            return n.medical || n.police || n.pf || n.uan || n.esic ? (
              <Group gap={4}>
                {n.medical && <Badge size="xs" variant="light" color="teal">Medical</Badge>}
                {n.police && <Badge size="xs" variant="light" color="grape">Police</Badge>}
                {n.pf && <Badge size="xs" variant="light" color="blue">PF</Badge>}
                {n.uan && <Badge size="xs" variant="light" color="blue">UAN</Badge>}
                {n.esic && <Badge size="xs" variant="light" color="orange">ESIC</Badge>}
              </Group>
            ) : (
              <Text size="xs" c="dimmed">Neither</Text>
            );
          },
        },
        {
          label: 'Shifts',
          render: (s) => {
            const mine = (shifts.data ?? []).filter((x) => x.siteCode === s.code && x.active);
            return mine.length ? (
              <Stack gap={2}>
                {mine.map((x) => <Text key={x.id} size="xs"><b>{x.name}</b> · {shiftSummary(x)}</Text>)}
              </Stack>
            ) : (
              <Text size="xs" c="orange">No shift yet – add one on the Shifts tab</Text>
            );
          },
        },
      ]}
    />
  );
}

/** All machines (Administration → Sites), or one site's machines with the site fixed (site page). */
export function DevicesTab({ canEdit, site, onChanged }: { canEdit: boolean; site?: string; onChanged?: () => void }) {
  const sites = useMaster('sites');
  const siteOpts = (sites.data ?? []).filter((s) => s.active || s.code === site).map((s) => ({ value: s.code, label: `${s.code} – ${s.name}` }));
  const siteName = (code: string) => sites.data?.find((s) => s.code === code)?.name ?? '';
  return (
    <MasterCrud
      kind="devices"
      title="Biometric devices"
      subtitle={
        site
          ? 'Face / fingerprint machines installed at this site. Each machine has its own serial number; punches are pulled by it.'
          : 'Face / fingerprint machines and the site each is installed at. Punches are pulled by serial number (Phase 4).'
      }
      canEdit={canEdit}
      filter={site ? { site } : undefined}
      onChanged={onChanged}
      fields={[
        { name: 'serial', label: 'Serial number', kind: 'text', isId: true, upper: true, required: true, description: 'As printed on the machine / shown in the vendor portal. Unique – one serial per machine, cannot be changed later.' },
        { name: 'name', label: 'Device name', kind: 'text', required: true, placeholder: 'Main gate' },
        { name: 'siteCode', label: 'Site', kind: 'select', options: siteOpts, required: true, locked: Boolean(site), description: site ? 'To move a machine to another site, use Administration → Sites → Biometric devices' : undefined },
        { name: 'vendor', label: 'Vendor / model', kind: 'text', placeholder: 'e.g. eSSL X990' },
      ]}
      defaults={{ active: true, ...(site ? { siteCode: site } : {}) }}
      columns={[
        { label: 'Serial', w: 160, render: (d) => <Text fw={600} size="sm">{d.serial}</Text> },
        { label: 'Name', render: (d) => <Text size="sm">{d.name}</Text> },
        ...(site ? [] : [{ label: 'Site', render: (d: Device) => <><Text size="sm">{d.siteCode}</Text><Text size="xs" c="dimmed">{siteName(d.siteCode)}</Text></> }]),
        { label: 'Vendor', render: (d) => <Text size="sm">{d.vendor || '—'}</Text> },
      ]}
    />
  );
}

export function SitesPage() {
  const { can } = useAuth();
  const canEdit = can('site.manage');
  return (
    <>
      <PageHeader title="Sites" subtitle="Where people work, the shifts and timings at each site, and the biometric machines installed there" />
      <Tabs defaultValue="sites" keepMounted={false}>
        <Tabs.List mb="md">
          <Tabs.Tab value="sites" leftSection={<IconBuildingFactory2 size={16} />}>Sites</Tabs.Tab>
          {canEdit && <Tabs.Tab value="shifts" leftSection={<IconClockHour4 size={16} />}>Shifts</Tabs.Tab>}
          {canEdit && <Tabs.Tab value="devices" leftSection={<IconFingerprint size={16} />}>Biometric devices</Tabs.Tab>}
        </Tabs.List>
        <Tabs.Panel value="sites"><SitesTab canEdit={canEdit} /></Tabs.Panel>
        <Tabs.Panel value="shifts"><ShiftsTab canEdit={canEdit} /></Tabs.Panel>
        <Tabs.Panel value="devices"><DevicesTab canEdit={canEdit} /></Tabs.Panel>
      </Tabs>
    </>
  );
}
