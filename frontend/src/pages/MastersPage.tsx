import { useState } from 'react';
import { Badge, Group, Select, Tabs, Text } from '@mantine/core';
import { IconBriefcase, IconCalendarEvent, IconUsersGroup } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { CATEGORY_LABELS, EMPLOYEE_CATEGORIES, designationGroups, HOLIDAY_TYPES, SKILL_LABELS, SKILL_LEVELS, type Contractor, type Designation, type Holiday } from '@hrms/shared';
import { PageHeader } from '../components/PageHeader.tsx';
import { MasterCrud, useMaster } from '../components/MasterCrud.tsx';
import { useAuth } from '../auth/useAuth.ts';

const cap = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ');

function ContractorsTab({ canEdit }: { canEdit: boolean }) {
  return (
    <MasterCrud
      kind="contractors"
      title="Contractors"
      subtitle="Labour contractors. Each employee can be tagged to one; used in the contractor-wise attendance report."
      canEdit={canEdit}
      fields={[
        { name: 'name', label: 'Contractor / firm name', kind: 'text', required: true, wide: true },
        { name: 'contactPerson', label: 'Contact person', kind: 'text' },
        { name: 'mobile', label: 'Mobile', kind: 'mobile' },
        { name: 'pan', label: 'PAN', kind: 'text', upper: true },
        { name: 'gstin', label: 'GSTIN', kind: 'text', upper: true },
      ]}
      defaults={{ active: true }}
      columns={[
        { label: 'Contractor', render: (c) => <Text size="sm" fw={500}>{c.name}</Text> },
        { label: 'Contact', render: (c) => <><Text size="sm">{c.contactPerson || '—'}</Text><Text size="xs" c="dimmed">{c.mobile}</Text></> },
        { label: 'PAN / GSTIN', render: (c) => <Text size="xs" c="dimmed">{[c.pan, c.gstin].filter(Boolean).join(' · ') || '—'}</Text> },
      ]}
    />
  );
}

const GRADE_COLOR: Record<string, string> = { STAFF: 'brand', LABOUR: 'gray', MANAGEMENT: 'grape' };

function DesignationsTab({ canEdit }: { canEdit: boolean }) {
  const all = useMaster('designations');
  const groups = designationGroups(all.data);
  const [category, setCategory] = useState<string | null>(null);
  const [skill, setSkill] = useState<string | null>(null);
  const [group, setGroup] = useState<string | null>(null);
  const filter = Object.fromEntries(Object.entries({ category, skill, group }).filter(([, v]) => v)) as Record<string, string>;
  return (
    <MasterCrud
      kind="designations"
      title="Designations"
      subtitle="Job titles with their category grade and category. The skill level decides which Gujarat minimum wage applies (Settings → Statutory rates)."
      canEdit={canEdit}
      filter={Object.keys(filter).length ? filter : undefined}
      toolbar={
        <>
          <Select placeholder="All grades" data={EMPLOYEE_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABELS[c] }))} value={category} onChange={setCategory} clearable w={140} />
          <Select placeholder="All skill levels" data={SKILL_LEVELS.map((s) => ({ value: s, label: SKILL_LABELS[s] }))} value={skill} onChange={setSkill} clearable w={150} />
          <Select placeholder="All categories" data={groups} value={group} onChange={setGroup} clearable searchable w={190} />
        </>
      }
      fields={[
        { name: 'name', label: 'Designation', kind: 'text', required: true, placeholder: 'WELDER', wide: true },
        { name: 'category', label: 'Category grade', kind: 'select', options: EMPLOYEE_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABELS[c] })), required: true },
        { name: 'skill', label: 'Skill level', kind: 'select', options: SKILL_LEVELS.map((s) => ({ value: s, label: SKILL_LABELS[s] })), required: true },
        { name: 'group', label: 'Category', kind: 'autocomplete', suggestions: groups, placeholder: 'Welding', description: 'Trade or department – pick one already used or type a new one', wide: true },
      ]}
      defaults={{ category: 'LABOUR', skill: 'SKILLED', group: '', active: true }}
      columns={[
        { label: 'Designation', render: (d) => <Text size="sm" fw={500}>{d.name}</Text> },
        { label: 'Category grade', w: 210, render: (d) => <Group gap={6} wrap="nowrap"><Badge variant="light" color={GRADE_COLOR[d.category] ?? 'gray'}>{CATEGORY_LABELS[d.category] ?? d.category}</Badge><Text size="sm">{SKILL_LABELS[d.skill]}</Text></Group> },
        { label: 'Category', w: 200, render: (d) => <Text size="sm" c={d.group ? undefined : 'dimmed'}>{d.group || '—'}</Text> },
      ]}
    />
  );
}

function HolidaysTab({ canEdit }: { canEdit: boolean }) {
  const sites = useMaster('sites');
  const siteOpts = (sites.data ?? []).filter((s) => s.active).map((s) => ({ value: s.code, label: `${s.code} – ${s.name}` }));
  return (
    <MasterCrud
      kind="holidays"
      title="Holidays"
      subtitle="Paid holidays count as paid days in payroll. Leave Sites empty for a holiday at every site."
      canEdit={canEdit}
      allowDelete
      fields={[
        { name: 'date', label: 'Date', kind: 'date', required: true },
        { name: 'name', label: 'Holiday', kind: 'text', required: true, placeholder: 'Diwali' },
        { name: 'type', label: 'Type', kind: 'select', options: HOLIDAY_TYPES.map((t) => ({ value: t, label: cap(t) })), required: true },
        { name: 'paid', label: 'Paid holiday', kind: 'switch' },
        { name: 'sites', label: 'Sites', kind: 'multiselect', options: siteOpts, placeholder: 'All sites', wide: true },
      ]}
      defaults={{ type: 'FESTIVAL', paid: true, sites: [], active: true }}
      columns={[
        { label: 'Date', w: 150, render: (h) => <><Text size="sm" fw={500}>{dayjs(h.date).format('DD MMM YYYY')}</Text><Text size="xs" c="dimmed">{dayjs(h.date).format('dddd')}</Text></> },
        { label: 'Holiday', render: (h) => <Text size="sm">{h.name}</Text> },
        { label: 'Type', w: 120, render: (h) => <Group gap={4}><Badge variant="light" color="gray">{cap(h.type)}</Badge>{!h.paid && <Badge variant="outline" color="orange">Unpaid</Badge>}</Group> },
        { label: 'Sites', render: (h) => <Text size="sm">{h.sites.length ? h.sites.join(', ') : 'All sites'}</Text> },
      ]}
    />
  );
}

export function MastersPage() {
  const { can } = useAuth();
  const canEdit = can('master.manage');
  return (
    <>
      <PageHeader title="Masters" subtitle="Lists used by registration, attendance and payroll. Switch items off instead of deleting them." />
      <Tabs defaultValue="contractors" keepMounted={false}>
        <Tabs.List mb="md">
          <Tabs.Tab value="contractors" leftSection={<IconUsersGroup size={16} />}>Contractors</Tabs.Tab>
          <Tabs.Tab value="designations" leftSection={<IconBriefcase size={16} />}>Designations</Tabs.Tab>
          <Tabs.Tab value="holidays" leftSection={<IconCalendarEvent size={16} />}>Holidays</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="contractors"><ContractorsTab canEdit={canEdit} /></Tabs.Panel>
        <Tabs.Panel value="designations"><DesignationsTab canEdit={canEdit} /></Tabs.Panel>
        <Tabs.Panel value="holidays"><HolidaysTab canEdit={canEdit} /></Tabs.Panel>
      </Tabs>
    </>
  );
}
