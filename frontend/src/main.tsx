import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { QueryClientProvider } from '@tanstack/react-query';
import { Provider } from 'react-redux';
import { BrowserRouter } from 'react-router';
import '@mantine/core/styles.css';
import '@mantine/dates/styles.css';
import '@mantine/notifications/styles.css';
import './styles.css';
import { theme } from './theme.ts';
import { initAuth } from './auth/session.ts';
import { bootstrap } from './auth/authSlice.ts';
import { store } from './store/index.ts';
import { queryClient } from './lib/queryClient.ts';
import { installInputBehaviour } from './lib/inputBehaviour.ts';
import { installColumnResize } from './lib/columnResize.ts';
import { App } from './App.tsx';

installInputBehaviour();
installColumnResize();
await initAuth();
void store.dispatch(bootstrap());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MantineProvider theme={theme} defaultColorScheme="light">
      <Notifications position="top-right" />
      <Provider store={store}>
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            <App />
          </BrowserRouter>
        </QueryClientProvider>
      </Provider>
    </MantineProvider>
  </StrictMode>,
);
