import { Badge, Tooltip, type BadgeProps } from '@mantine/core';
import { companyColor } from '@hrms/shared';
import { companyName, useCompanies } from '../lib/companies.ts';

/** The employing company as a small tag (VE / VEPL / …); the full name shows on hover. Each company keeps one colour. */
export function CompanyBadge({ code, ...rest }: { code?: string } & Omit<BadgeProps, 'children'>) {
  const companies = useCompanies().data;
  if (!code) return null;
  return (
    <Tooltip label={companyName(companies, code)} withArrow openDelay={300}>
      <Badge variant="light" color={companyColor(code, companies ?? [])} radius="sm" {...rest}>
        {code}
      </Badge>
    </Tooltip>
  );
}
