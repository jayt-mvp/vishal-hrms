import type { ReactNode } from 'react';
import { Anchor, Breadcrumbs, Group, Stack, Text, Title } from '@mantine/core';
import { IconLayoutDashboard } from '@tabler/icons-react';
import { Link, useLocation } from 'react-router';
import { NAV, navItemFor } from '../lib/nav.tsx';

/** Breadcrumb from the menu: Dashboard › Section › Page. */
function useCrumbs(extra?: string): { label: string; to?: string }[] {
  const { pathname } = useLocation();
  const crumbs: { label: string; to?: string }[] = [{ label: 'Dashboard', to: '/' }];
  if (pathname === '/') return crumbs;
  const item = navItemFor(pathname);
  const group = item && NAV.find((g) => g.items.includes(item));
  if (group && group.label !== 'Overview') crumbs.push({ label: group.label });
  if (item) crumbs.push({ label: item.label, to: item.path === pathname ? undefined : item.path });
  if ((!item || item.path !== pathname) && extra) crumbs.push({ label: extra });
  return crumbs;
}

/** White strip at the top of every page: breadcrumb, title, subtitle and actions. */
export function PageHeader({
  title,
  subtitle,
  actions,
  crumb,
  titleBefore,
  titleAfter,
  avatar,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  crumb?: string;
  /** Inline on the title line, before the title (e.g. the employee code). */
  titleBefore?: ReactNode;
  /** Inline on the title line, after the title (e.g. the status). */
  titleAfter?: ReactNode;
  /** Left of the title and subtitle (e.g. the employee's photo). */
  avatar?: ReactNode;
}) {
  const crumbs = useCrumbs(crumb ?? title);
  return (
    <div className="ve-page-header">
      <Breadcrumbs separator="›" separatorMargin={6} mb={6} fz="xs">
        {crumbs.map((c, i) =>
          c.to && i < crumbs.length - 1 ? (
            <Anchor key={c.label} component={Link} to={c.to} fz="xs" c="dimmed">
              <Group gap={4} wrap="nowrap">{i === 0 && <IconLayoutDashboard size={13} />}{c.label}</Group>
            </Anchor>
          ) : (
            <Text key={c.label} fz="xs" fw={i === crumbs.length - 1 ? 600 : 400} c={i === crumbs.length - 1 ? undefined : 'dimmed'}>
              <Group gap={4} wrap="nowrap" component="span">{i === 0 && <IconLayoutDashboard size={13} />}{c.label}</Group>
            </Text>
          ),
        )}
      </Breadcrumbs>
      <Group justify="space-between" align="flex-end" wrap="wrap" gap="sm">
        <Group gap="md" wrap="nowrap" align="center">
        {avatar}
        <Stack gap={2}>
          {titleBefore || titleAfter ? (
            <Group gap="sm" wrap="wrap" align="center">
              {titleBefore}
              <Title order={2} fz={{ base: 22, sm: 26 }}>{title}</Title>
              {titleAfter}
            </Group>
          ) : (
            <Title order={2} fz={{ base: 22, sm: 26 }}>{title}</Title>
          )}
          {subtitle && <Text c="dimmed" size="sm">{subtitle}</Text>}
        </Stack>
        </Group>
        {actions}
      </Group>
    </div>
  );
}
