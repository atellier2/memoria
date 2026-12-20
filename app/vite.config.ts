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
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      // Par défaut, seuls js/css/html sont mis en cache : hors ligne, l'app
      // perdait ses polices. Le woff2 suffit (tous les navigateurs visés le
      // lisent) ; les .woff de repli ne sont pas embarqués.
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
      },
      manifest: {
        name: 'Memoria',
        short_name: 'Memoria',
        start_url: '/memoria/',
        scope: '/memoria/',
        display: 'standalone',
        description: 'Apprenez par cœur, une carte à la fois : associations et récitations.',
        lang: 'fr',
        orientation: 'portrait',
        background_color: '#f5f1e8',
        theme_color: '#f5f1e8',
        icons: [
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' },
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
})
