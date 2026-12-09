import { configureStore } from '@reduxjs/toolkit';
import { useDispatch, useSelector } from 'react-redux';
import { authReducer, sessionEnded } from '../auth/authSlice.ts';
import { setUnauthorizedHandler } from '../lib/api.ts';

/**
 * Redux holds client/session state (who is signed in, which sign-in step is showing).
 * Server data – users, audit, employees – stays in TanStack Query.
 */
export const store = configureStore({ reducer: { auth: authReducer } });

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
export const useAppDispatch = useDispatch.withTypes<AppDispatch>();
export const useAppSelector = useSelector.withTypes<RootState>();

setUnauthorizedHandler((e) => {
  if (store.getState().auth.me) void store.dispatch(sessionEnded(e.message));
});
