import { QueryClient } from '@tanstack/react-query';

/** Server data (TanStack Query). Session state lives in the Redux store. */
export const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false, staleTime: 30_000 } },
});
