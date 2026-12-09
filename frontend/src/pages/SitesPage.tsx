import { Badge, Group, Stack, Tabs, Text } from '@mantine/core';
import { IconBuildingFactory2, IconClockHour4, IconFingerprint } from '@tabler/icons-react';
import { useNavigate } from 'react-router';
import { ShiftsTab } from '../shifts/ShiftsTab.tsx';
import { shiftSummary, useShifts } from '../shifts/data.ts';
import { SITE_TYPES, SITE_TYPE_LABELS, siteNeeds, type Device, type Site } from '@hrms/shared';
import { PageHeader } from '../components/PageHeader.tsx';
import { MasterCrud, useMaster, type FieldDef } from '../components/MasterCrud.tsx';
import { useAuth } from '../auth/useAuth.ts';
import { useCompanies } from '../lib/companies.ts';

/** Companies come from the Companies page; a switched-off one stays listed so older sites still show theirs. */
const siteFields = (companyOpts: { value: string; label: string }[]): FieldDef[] => [
  { name: 'code', label: 'Site code', kind: 'text', isId: true, upper: true, required: true, placeholder: 'SITE-A', description: 'Short code used on logins and employees. Cannot be changed later.' },
  { name: 'name', label: 'Site name', kind: 'text', required: true, placeholder: 'Dahej project site' },
  { name: 'company', label: 'Company', kind: 'select', options: companyOpts, required: true },
  { name: 'type', label: 'Type', kind: 'select', options: SITE_TYPES.map((t) => ({ value: t, label: SITE_TYPE_LABELS[t] })), required: true },
  { name: 'state', label: 'State', kind: 'text', required: true },
  { name: 'city', label: 'City', kind: 'text' },
  { name: 'address', label: 'Address', kind: 'textarea', wide: true },
  // what this site's client asks for – registrations at the site ask only for these (04 Dec 2026)
  { name: 'needsMedical', label: 'Medical certificate needed', kind: 'switch', defaultOn: true, description: 'Employees here need a medical fitness certificate (dates and the document) before they are sent to HO' },
  { name: 'needsPolice', label: 'Police verification needed', kind: 'switch', defaultOn: true, description: 'Employees here need police verification (dates) before they are sent to HO' },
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
      defaults={{ company: companies.find((c) => c.active)?.code ?? '', type: 'SITE', state: 'Gujarat', active: true, needsMedical: true, needsPolice: true }}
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
        { label: 'Company', w: 100, render: (s) => <Badge variant="light">{s.company}</Badge> },
        {
          label: 'Asks for',
          w: 150,
          render: (s) => {
            const n = siteNeeds(s);
            return n.medical || n.police ? (
              <Group gap={4}>
                {n.medical && <Badge size="xs" variant="light" color="teal">Medical</Badge>}
                {n.police && <Badge size="xs" variant="light" color="grape">Police</Badge>}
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
