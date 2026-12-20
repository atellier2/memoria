import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
// Fraunces (titres, axe « soft » arrondi) et Figtree (texte) : polices
// variables, un seul fichier par sous-ensemble de caractères.
import '@fontsource-variable/fraunces/soft.css';
import '@fontsource-variable/figtree/wght.css';
import './index.css';
import App from './App.tsx';
import { AuthProvider } from './context/AuthContext';
import { registerSW } from 'virtual:pwa-register';

// Vérifie la présence d'une nouvelle version au démarrage, puis toutes les
// heures tant que l'app reste ouverte (utile sur iPhone où l'app est rarement
// vraiment fermée) ; en cas de mise à jour, elle se recharge automatiquement.
registerSW({
  immediate: true,
  onRegisteredSW(_swUrl, registration) {
    if (!registration) return;
    window.setInterval(() => {
      if (registration.installing || !navigator.onLine) return;
      registration.update();
    }, 60 * 60 * 1000);
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
);
