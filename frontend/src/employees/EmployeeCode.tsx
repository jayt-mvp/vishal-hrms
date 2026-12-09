import { ActionIcon, CopyButton, Tooltip } from '@mantine/core';
import { IconCheck, IconCopy, IconId } from '@tabler/icons-react';

/** Employee (GP) number as a two-part tag: navy label + monospace code, with copy. */
export function EmployeeCode({ code }: { code: string }) {
  return (
    <span className="ve-emp-code">
      <span className="ve-emp-code__label">
        <IconId size={14} stroke={1.8} />
        Emp. code
      </span>
      <span className="ve-emp-code__value">{code}</span>
      <CopyButton value={code} timeout={1500}>
        {({ copied, copy }) => (
          <Tooltip label={copied ? 'Copied' : 'Copy code'} withArrow position="top">
            <ActionIcon variant="subtle" color={copied ? 'teal' : 'gray'} size="sm" onClick={copy} aria-label="Copy employee code" mr={4}>
              {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
            </ActionIcon>
          </Tooltip>
        )}
      </CopyButton>
    </span>
  );
}
