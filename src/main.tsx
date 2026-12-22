import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { loadSettings, saveAndApplySettings } from './lib/settings.ts';

// Apply saved font, size, scale, and language immediately before first paint
saveAndApplySettings(loadSettings());

createRoot(document.getElementById('root')!).render(<App />);
