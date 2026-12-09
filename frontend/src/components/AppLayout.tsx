import { useEffect, useState, type ReactNode } from 'react';
import {
  ActionIcon,
  AppShell,
  Avatar,
  Badge,
  Box,
  Burger,
  Collapse,
  Group,
  Menu,
  NavLink,
  ScrollArea,
  Stack,
  Text,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import { useDisclosure, useLocalStorage, useMediaQuery } from '@mantine/hooks';
import {
  IconChevronDown,
  IconChevronRight,
  IconKey,
  IconLayoutSidebarLeftCollapse,
  IconLayoutSidebarLeftExpand,
  IconLogout,
  IconSelector,
  IconUserCircle,
} from '@tabler/icons-react';
import { NavLink as RouterLink, Outlet, useLocation } from 'react-router';
import { ROLE_LABELS } from '@hrms/shared';
import { useAuth } from '../auth/useAuth.ts';
import { NAV, navItemFor, type NavGroup, type NavItem } from '../lib/nav.tsx';
import { AUTH_MODE } from '../auth/session.ts';
import logoWhite from '../assets/ve-logo-white.svg';
import mark from '../assets/ve-mark.svg';
import markWhite from '../assets/ve-mark-white.svg';

const NAV_WIDTH = 248;
const RAIL_WIDTH = 72;

const isActive = (pathname: string, path: string) => navItemFor(pathname)?.path === path;

/** Collapsed sidebar: icon only, name on hover. */
function RailLink({ item, active }: { item: NavItem; active: boolean }) {
  return (
    <Tooltip label={item.phase ? `${item.label} · ${item.phase}` : item.label} position="right" withArrow offset={12}>
      <UnstyledButton component={RouterLink} to={item.path} className="ve-nav-rail-link" data-active={active || undefined} aria-label={item.label}>
        <item.icon size={20} stroke={1.6} />
      </UnstyledButton>
    </Tooltip>
  );
}

/** One sidebar section. "Overview" has no header; the others open one at a time (accordion). */
function Section({
  group,
  pathname,
  onNavigate,
  rail,
  open,
  onToggle,
}: {
  group: NavGroup;
  pathname: string;
  onNavigate: () => void;
  rail: boolean;
  open: boolean;
  onToggle: () => void;
}) {
  const alwaysOpen = group.label === 'Overview';

  if (rail) {
    return (
      <Stack gap={4} align="center" pb={8} mb={8} className={alwaysOpen ? undefined : 've-nav-rail-group'}>
        {group.items.map((i) => <RailLink key={i.path} item={i} active={isActive(pathname, i.path)} />)}
      </Stack>
    );
  }

  const links = group.items.map((i) => (
    <NavLink
      key={i.path}
      component={RouterLink}
      to={i.path}
      label={i.label}
      className="ve-nav-link"
      leftSection={<i.icon size={18} stroke={1.6} />}
      rightSection={i.phase ? <Badge size="xs" radius="sm" className="ve-nav-phase">{i.phase.replace('Phase ', 'P')}</Badge> : null}
      active={isActive(pathname, i.path)}
      onClick={onNavigate}
    />
  ));
  if (alwaysOpen) return <Stack gap={2} mb={6}>{links}</Stack>;
  const holdsActive = group.items.some((i) => isActive(pathname, i.path));
  return (
    <div>
      <UnstyledButton className="ve-nav-section" data-current={holdsActive || undefined} onClick={onToggle} aria-expanded={open}>
        {group.label}
        {open ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
      </UnstyledButton>
      <Collapse in={open}>
        <Stack gap={2} pb={6}>{links}</Stack>
      </Collapse>
    </div>
  );
}

/** Section holding the current page (null on Dashboard / My account). */
const groupOf = (pathname: string) => NAV.find((g) => g.label !== 'Overview' && g.items.some((i) => isActive(pathname, i.path)))?.label ?? null;

export function AppLayout() {
  const [opened, { toggle, close }] = useDisclosure();
  // Desktop only; remembered per browser
  const [collapsed, setCollapsed] = useLocalStorage({ key: 've.nav.collapsed', defaultValue: false, getInitialValueInEffect: false });
  const isPhone = useMediaQuery('(max-width: 47.99em)', false, { getInitialValueInEffect: false });
  const { me, can } = useAuth();
  const { pathname } = useLocation();
  // Accordion: one section open – the one holding the current page, or the one last clicked
  const [openGroup, setOpenGroup] = useState<string | null>(() => groupOf(pathname));
  useEffect(() => {
    setOpenGroup(groupOf(pathname));
  }, [pathname]);
  if (!me) return null;

  const rail = collapsed && !isPhone;
  const groups = NAV.map((g) => ({ ...g, items: g.items.filter((i) => !i.permission || (Array.isArray(i.permission) ? i.permission.some(can) : can(i.permission))) })).filter((g) => g.items.length);
  const roleLabel = me.roles.map((r) => ROLE_LABELS[r]).join(', ');
  const toggleLabel = rail ? 'Expand sidebar' : 'Collapse sidebar';

  const accountMenu = (target: ReactNode) => (
    <Menu position={rail ? 'right-end' : 'top-start'} width={240} withinPortal offset={rail ? 12 : 8}>
      <Menu.Target>{target}</Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>{me.name} · {me.email}</Menu.Label>
        {rail && <Menu.Label>{roleLabel} · {me.allSites ? 'All sites' : me.sites.join(', ') || 'No site'}</Menu.Label>}
        <Menu.Item leftSection={<IconUserCircle size={16} />} component={RouterLink} to="/account" onClick={close}>My account</Menu.Item>
        {AUTH_MODE === 'cognito' && (
          <Menu.Item leftSection={<IconKey size={16} />} component={RouterLink} to="/account/password" onClick={close}>Change password</Menu.Item>
        )}
        <Menu.Divider />
        <Menu.Item color="red" leftSection={<IconLogout size={16} />} component={RouterLink} to="/logout">Sign out</Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );

  return (
    <AppShell
      // The sidebar carries the logo; a top bar only appears on phones for the menu button
      header={{ height: { base: 56, sm: 0 } }}
      navbar={{ width: { base: NAV_WIDTH, sm: rail ? RAIL_WIDTH : NAV_WIDTH }, breakpoint: 'sm', collapsed: { mobile: !opened } }}
      padding={0}
    >
      <AppShell.Header hiddenFrom="sm">
        <Group h="100%" px="md" justify="space-between" wrap="nowrap">
          <Group gap="sm" wrap="nowrap">
            <Burger opened={opened} onClick={toggle} size="sm" aria-label="Toggle navigation" />
            <img src={mark} alt="VE" height={22} />
            <Text fw={600}>HRMS</Text>
          </Group>
          <Avatar color="brand" radius="xl" size="sm">{me.name.slice(0, 1)}</Avatar>
        </Group>
      </AppShell.Header>

      <AppShell.Navbar className="ve-nav">
        {/* Top: logo + collapse / expand button (desktop) */}
        {rail ? (
          <Stack align="center" gap={10} pt="md" pb="sm" visibleFrom="sm">
            <Tooltip label={toggleLabel} position="right" withArrow offset={12}>
              <ActionIcon variant="subtle" color="white" size="lg" className="ve-nav-toggle" onClick={() => setCollapsed(false)} aria-label={toggleLabel}>
                <IconLayoutSidebarLeftExpand size={20} stroke={1.6} />
              </ActionIcon>
            </Tooltip>
            <img src={markWhite} alt="VE" style={{ width: 40, height: 'auto' }} />
          </Stack>
        ) : (
          <Group justify="space-between" align="flex-start" wrap="nowrap" px="lg" pt="lg" pb="md" visibleFrom="sm">
            <div>
              <img src={logoWhite} alt="Vishal Enterprise" className="ve-nav-logo" />
              <Text size="xs" mt={6} c="rgba(255,255,255,0.7)" fw={500} lts={0.4}>HRMS · VE &amp; VEPL</Text>
            </div>
            <Tooltip label={toggleLabel} position="right" withArrow>
              <ActionIcon variant="subtle" color="white" size="lg" className="ve-nav-toggle" mr={-8} mt={-4} onClick={() => setCollapsed(true)} aria-label={toggleLabel}>
                <IconLayoutSidebarLeftCollapse size={20} stroke={1.6} />
              </ActionIcon>
            </Tooltip>
          </Group>
        )}
        <div className="ve-nav-divider" />

        <AppShell.Section grow component={ScrollArea} px={rail ? 0 : 'xs'} py="sm" type="never">
          {groups.map((g) => (
            <Section
              key={g.label}
              group={g}
              pathname={pathname}
              onNavigate={close}
              rail={rail}
              open={openGroup === g.label}
              onToggle={() => setOpenGroup((cur) => (cur === g.label ? null : g.label))}
            />
          ))}
        </AppShell.Section>

        <AppShell.Section className="ve-nav-divider" p="sm">
          {rail ? (
            <Stack align="center">
              {accountMenu(
                <UnstyledButton aria-label="Account menu">
                  <Avatar variant="white" color="brand" radius="xl" size="md">{me.name.slice(0, 1)}</Avatar>
                </UnstyledButton>,
              )}
            </Stack>
          ) : (
            <>
              <Badge size="sm" radius="sm" variant="white" color="brand" mb={8} ml={4}>{roleLabel}</Badge>
              {accountMenu(
                <UnstyledButton w="100%" p={6} style={{ borderRadius: 6, color: '#fff' }} aria-label="Account menu">
                  <Group gap="sm" wrap="nowrap">
                    <Avatar variant="white" color="brand" radius="xl" size="sm">{me.name.slice(0, 1)}</Avatar>
                    <Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
                      <Text size="sm" fw={600} truncate>{me.name}</Text>
                      <Text size="xs" c="rgba(255,255,255,0.7)" truncate>{me.allSites ? 'All sites' : me.sites.join(', ') || 'No site'}</Text>
                    </Stack>
                    <IconSelector size={16} opacity={0.7} />
                  </Group>
                </UnstyledButton>,
              )}
              {AUTH_MODE === 'dev' && <Text size="10px" c="rgba(255,255,255,0.55)" ml={6} mt={4}>Local dev sign-in</Text>}
            </>
          )}
        </AppShell.Section>
      </AppShell.Navbar>

      <AppShell.Main>
        <Box className="ve-content">
          <Outlet />
        </Box>
      </AppShell.Main>
    </AppShell>
  );
}
