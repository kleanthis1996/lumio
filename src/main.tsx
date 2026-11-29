import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { CrashBoundary } from './app/CrashScreen';
import { installRouter } from './app/router';
import { installPerformance } from './stores/performance';
// Registers the built-in demo transport (lumio-demo://).
import './integrations/stremio/demo/demoAddon';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/screens.css';
import './styles/player.css';
import './styles/performance.css';
import './styles/compat.css';

// Detect the device and apply its performance budget before the first render.
installPerformance();
installRouter();

const root = document.getElementById('root');
if (!root) throw new Error('LUMIO: #root element missing');

createRoot(root).render(
  <StrictMode>
    <CrashBoundary>
      <App />
    </CrashBoundary>
  </StrictMode>,
);
