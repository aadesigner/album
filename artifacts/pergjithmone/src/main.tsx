import { createRoot } from 'react-dom/client';

import App from './App';

import { installImageGuard } from './lib/imageGuard';
import './index.css';

installImageGuard();

createRoot(document.getElementById('root')!).render(<App />);
