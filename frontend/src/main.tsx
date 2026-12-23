import { createRoot } from 'react-dom/client';
import App from './App';
import { normalizeAddress } from './address';
import { releaseWorkspace } from './api';
import '../style.css';

normalizeAddress();
window.addEventListener('hashchange', normalizeAddress);
window.addEventListener('popstate', normalizeAddress);
window.addEventListener('pagehide', releaseWorkspace);

const root = document.getElementById('root');
if (!root) throw new Error('Не найден корневой элемент приложения.');
createRoot(root).render(<App />);
