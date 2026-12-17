import { createRoot } from 'react-dom/client';
import { currentTheme, initializeTheme, subscribeTheme, themes } from './app/theme';
import { updateWindowTheme } from './app/infrastructure/wails-runtime';
import App from './app/App';
import './styles/index.css';

initializeTheme();
function syncWindowTheme() {
  const { scheme, colors } = themes[currentTheme()];
  updateWindowTheme(scheme === 'dark', colors.panel1, colors.textPrimary, colors.border);
}
subscribeTheme(syncWindowTheme);
syncWindowTheme();
createRoot(document.getElementById('root')!).render(<App />);
