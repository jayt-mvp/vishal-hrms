import type { Permission } from '@hrms/shared';
import {
  IconLayoutDashboard,
  IconUsers,
  IconUserPlus,
  IconShieldCheck,
  IconFingerprint,
  IconCalendarStats,
  IconReportAnalytics,
  IconCash,
  IconBuildingFactory2,
  IconUserCog,
  IconNumbers,
  IconSettings,
  IconHistory,
  IconListDetails,
  IconBucket,
  type Icon,
} from '@tabler/icons-react';

export interface NavItem {
  label: string;
  path: string;
  icon: Icon;
  /** Shown only if the user has this permission – or any of them, for a list (plan.md 1.1). undefined = everyone signed in. */
  permission?: Permission | Permission[];
  /** Build phase that delivers the screen; undefined = available now. */
  phase?: string;
  description: string;
  /** other URLs that belong to this item (old links, detail pages) – for the menu highlight and breadcrumb */
  aliases?: string[];
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export const NAV: NavGroup[] = [
  {
    label: 'Overview',
    items: [{ label: 'Dashboard', path: '/', icon: IconLayoutDashboard, description: 'MIS summary for your sites' }],
  },
  {
    label: 'Onboarding',
    items: [
      { label: 'Employees', path: '/employees', icon: IconUsers, permission: 'employee.view', description: 'Employee master – opens on approved and active; every status, site, contractor and grade as filters' },
      { label: 'New registration', path: '/employees/new', icon: IconUserPlus, permission: 'employee.create', description: 'Data entry, KYC and document upload for new or existing employees' },
      // one item for everything waiting for HO (05 Dec 2026): new registrations / rejoins and change requests
      {
        label: 'Approvals',
        path: '/approvals',
        icon: IconShieldCheck,
        permission: ['kyc.approve', 'employee.change.approve', 'employee.edit'],
        description: 'New registrations and rejoins (approval issues or keeps the GP number) and changes asked for on approved employees – approve or reject with remarks',
        aliases: ['/change-requests'],
      },
    ],
  },
  {
    label: 'Attendance',
    items: [
      { label: 'Daily attendance', path: '/attendance', icon: IconCalendarStats, permission: 'attendance.view', phase: 'Phase 4', description: 'Punches synced from machines every hour, plus Sync now' },
      { label: 'Biometric mapping', path: '/attendance/mapping', icon: IconFingerprint, permission: 'biometric.map', phase: 'Phase 4', description: 'Map machine employee codes to GP numbers; unmatched punches' },
      { label: 'Reports', path: '/reports', icon: IconReportAnalytics, permission: 'report.view', phase: 'Phase 5', description: 'Daily, monthly, absentee, late entry, site-wise and contractor-wise attendance – Excel & PDF' },
      { label: 'Payroll', path: '/payroll', icon: IconCash, permission: 'payroll.view', phase: 'Phase 6', description: 'Daily-wage payroll runs, payslips and statutory deductions (Gujarat)' },
    ],
  },
  {
    label: 'Administration',
    items: [
      { label: 'Sites', path: '/admin/sites', icon: IconBuildingFactory2, permission: 'site.view', description: 'Each site with its Site HR, employees, shifts, machines and documents' },
      { label: 'Masters', path: '/admin/masters', icon: IconListDetails, permission: 'master.manage', description: 'Contractors, designations and holidays' },
      { label: 'Users', path: '/admin/users', icon: IconUserCog, permission: 'user.manage', description: 'Create logins, assign roles and sites, disable access' },
      { label: 'Companies', path: '/admin/companies', icon: IconNumbers, permission: 'serial.manage', description: 'Group companies and each one’s employee numbers (prefix, digits, next number); change log' },
      { label: 'Settings', path: '/admin/settings', icon: IconSettings, permission: 'settings.manage', description: 'Attendance rules, statutory rates, verification thresholds' },
      { label: 'Audit trail', path: '/audit', icon: IconHistory, permission: 'audit.view', description: 'Who did what, when' },
      { label: 'Storage', path: '/admin/storage', icon: IconBucket, permission: 'storage.browse', description: 'Browse the documents bucket (S3) – read only' },
    ],
  },
];

export const ALL_NAV_ITEMS = NAV.flatMap((g) => g.items);

/** Menu item for a URL: exact match, else the closest parent (/employees/abc → Employees). */
export function navItemFor(pathname: string): NavItem | undefined {
  const exact = ALL_NAV_ITEMS.find((i) => i.path === pathname || i.aliases?.includes(pathname));
  if (exact) return exact;
  const under = (p: string) => p !== '/' && pathname.startsWith(`${p}/`);
  return ALL_NAV_ITEMS.filter((i) => under(i.path) || i.aliases?.some(under)).sort((a, b) => b.path.length - a.path.length)[0];
}
