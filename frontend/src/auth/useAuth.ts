import { useCallback } from 'react';
import type { Permission } from '@hrms/shared';
import { useAppDispatch, useAppSelector } from '../store/index.ts';
import { refreshMe, signOut } from './authSlice.ts';

/** The signed-in user and what they may do. The API enforces the same permissions. */
export function useAuth() {
  const me = useAppSelector((s) => s.auth.me);
  const dispatch = useAppDispatch();
  const can = useCallback((p: Permission) => Boolean(me?.permissions.includes(p)), [me]);
  return {
    me,
    can,
    signOut: () => dispatch(signOut()),
    refresh: () => dispatch(refreshMe()),
  };
}
