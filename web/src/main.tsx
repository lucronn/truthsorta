import React from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import App from './App';
import { PassageProvider } from './PassageReview';
import './styles.css';
import './passages.css';
import './editorial.css';
import './theme.css';

createRoot(document.getElementById('root')!).render(<React.StrictMode><PassageProvider><App /></PassageProvider></React.StrictMode>);
