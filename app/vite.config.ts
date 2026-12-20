import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  base: '/memoria/',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg'],
      // Par défaut, seuls js/css/html sont mis en cache : hors ligne, l'app
      // perdait ses polices. Le woff2 suffit (tous les navigateurs visés le
      // lisent) ; les .woff de repli ne sont pas embarqués.
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,woff2}'],
      },
      manifest: {
        name: 'Memoria',
        short_name: 'Memoria',
        start_url: '/memoria/',
        scope: '/memoria/',
        display: 'standalone',
        background_color: '#f6fcfc',
        theme_color: '#0891b2',
        icons: [{ src: 'favicon.svg', sizes: 'any', type: 'image/svg+xml' }],
      },
    }),
  ],
})
