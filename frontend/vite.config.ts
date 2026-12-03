import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import { csp } from './csp-plugin.ts'

// Deux pages : le site public (index.html, HTML statique lisible sans JavaScript)
// et l'application React (app.html).
export default defineConfig({
  plugins: [react(), csp()],
  // En développement, /api part vers Django : même origine, donc le cookie SameSite=Strict fonctionne sans CORS.
  server: { proxy: { '/api': { target: 'http://127.0.0.1:8000', changeOrigin: false } } },
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        app: resolve(__dirname, 'app.html'),
        commencer: resolve(__dirname, 'commencer.html'),
        uneJournee: resolve(__dirname, 'une-journee.html'),
        budgets: resolve(__dirname, 'budgets.html'),
        pocketAi: resolve(__dirname, 'pocket-ai.html'),
        questions: resolve(__dirname, 'questions.html'),
        inscription: resolve(__dirname, 'inscription.html'),
        connexion: resolve(__dirname, 'connexion.html'),
        motDePasseOublie: resolve(__dirname, 'mot-de-passe-oublie.html'),
        verifierEmail: resolve(__dirname, 'verifier-email.html'),
        nouveauMotDePasse: resolve(__dirname, 'nouveau-mot-de-passe.html'),
        confidentialite: resolve(__dirname, 'confidentialite.html'),
        conditions: resolve(__dirname, 'conditions.html'),
      },
    },
  },
})
