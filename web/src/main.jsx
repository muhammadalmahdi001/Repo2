import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';

// Old laptop addresses now open the matching page of the main app.
if (location.hash.startsWith('#/laptop')) location.replace(location.hash === '#/laptop/solver' ? '#/solver' : '#/autodraw');

createRoot(document.getElementById('root')).render(<App />);
