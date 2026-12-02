// Ajoute une politique de sécurité du contenu (CSP) à chaque page HTML construite.
// Les quelques scripts en ligne (thème, classe .js) sont autorisés par leur empreinte SHA-256,
// calculée ici : aucun autre script en ligne, injecté par un attaquant, ne pourra s'exécuter.
// N'agit qu'au build : le serveur de développement de Vite a besoin de scripts en ligne.
import { createHash } from 'node:crypto'
import type { Plugin } from 'vite'

export function csp(): Plugin {
  return {
    name: 'pocketmanager-csp',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const hashes = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)]
          .map((m) => m[1])
          .filter((code) => code.trim())
          .map((code) => `'sha256-${createHash('sha256').update(code).digest('base64')}'`)
        const policy = [
          "default-src 'self'",
          `script-src 'self' ${hashes.join(' ')}`.trim(),
          "style-src 'self' https://fonts.googleapis.com 'unsafe-inline'",
          "font-src 'self' https://fonts.gstatic.com",
          "img-src 'self' data: blob:",
          "connect-src 'self'",
          "object-src 'none'",
          "base-uri 'self'",
          "form-action 'self'",
        ].join('; ')
        return html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`)
      },
    },
  }
}
