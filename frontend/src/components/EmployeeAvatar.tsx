import { useState } from 'react';
import { Avatar, Modal, UnstyledButton, type AvatarProps } from '@mantine/core';
import { IconUser } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { employeePhoto, type Employee } from '@hrms/shared';
import { api } from '../lib/api.ts';
import { OpenInNewTab } from './OpenInNewTab.tsx';

/**
 * The employee's profile picture (05 Dec 2026), used wherever an employee is shown: the passport
 * photograph when one is uploaded as a picture, otherwise a plain profile icon. Pass the employee
 * (a list row with `photo`, or the full record with its documents). The picture comes through the
 * same short-lived signed URL as the document viewer; the upload time in the cache key brings a
 * replaced photo in at once. `enlarge`: click to see it full size (page headers).
 */
export function EmployeeAvatar({
  employee,
  enlarge = false,
  ...rest
}: { employee: { id?: string; name?: string; photo?: string; docs?: Employee['docs'] }; enlarge?: boolean } & Omit<AvatarProps, 'src' | 'name' | 'children'>) {
  const [open, setOpen] = useState(false);
  const { id = '', name = '' } = employee;
  const photo = employeePhoto(employee);
  const q = useQuery({
    queryKey: ['employee-photo', id, photo],
    queryFn: () => api<{ url: string }>(`/employees/${id}/documents/PHOTO`),
    enabled: Boolean(id && photo),
    staleTime: 4 * 60_000, // signed URLs live 5 minutes
    retry: false,
  });
  const src = photo ? q.data?.url : undefined;
  const size = typeof rest.size === 'number' ? rest.size : 38;
  const avatar = (
    <Avatar src={src} color="gray" variant="light" alt={name ? `Photo of ${name}` : 'Photo'} style={{ flexShrink: 0 }} {...rest}>
      <IconUser size={Math.round(size * 0.55)} stroke={1.6} />
    </Avatar>
  );
  if (!enlarge || !src) return avatar;
  return (
    <>
      <UnstyledButton onClick={() => setOpen(true)} aria-label={`Show the photo of ${name}`} style={{ borderRadius: '50%', flexShrink: 0 }}>
        {avatar}
      </UnstyledButton>
      <Modal opened={open} onClose={() => setOpen(false)} title={name || 'Photo'} size="sm" centered>
        <img src={src} alt={`Photo of ${name}`} style={{ width: '100%', borderRadius: 8, background: '#f1f3f5' }} />
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
          <OpenInNewTab url={src} />
        </div>
      </Modal>
    </>
  );
}
