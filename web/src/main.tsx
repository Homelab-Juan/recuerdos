import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import '@mantine/core/styles.css';
import './theme.css';
import { rzCssVariablesResolver, theme } from './theme';
import App from './App';

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('Missing #root element');

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  // Slice-2 demonstrator: registers /sw.js so offline PWA launches can
  // restore persisted rows. The worker never caches /api responses.
  void navigator.serviceWorker.register('/sw.js').catch(() => {
    /* SW unavailable: app still works online; offline start is degraded */
  });
}

createRoot(rootEl).render(
  <StrictMode>
    <MantineProvider theme={theme} cssVariablesResolver={rzCssVariablesResolver} defaultColorScheme="auto">
      <App />
    </MantineProvider>
  </StrictMode>,
);
