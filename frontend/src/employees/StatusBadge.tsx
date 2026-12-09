import { Badge } from '@mantine/core';
import { STATUS_COLORS, STATUS_LABELS, type EmployeeStatus } from '@hrms/shared';

export function StatusBadge({ status, size = 'sm' }: { status: EmployeeStatus; size?: 'xs' | 'sm' | 'md' | 'lg' }) {
  return (
    <Badge color={STATUS_COLORS[status]} variant="light" size={size}>
      {STATUS_LABELS[status]}
    </Badge>
  );
}
