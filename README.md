# PocketManager

Application SaaS (PWA) de gestion financière personnelle, gratuite, pensée pour le Cameroun (FCFA, Orange Money, MTN MoMo).

## Structure

```
pocket manager/
├── brand/       Logo et éléments d'identité
├── frontend/    Site public + application (React, TypeScript, Vite)
└── backend/     API Django REST (à venir)
```

## Démarrer le frontend

```bash
cd frontend
npm install
npm run dev
```

## L'application (`frontend/app.html`)

Ouvrir `http://localhost:5173/app.html` après `npm run dev`.

- **Espace utilisateur** : tableau de bord, transactions, portefeuilles, budgets, épargne, dettes et créances, rapports, Pocket AI, notifications, paramètres.
- **Espace administrateur** (`app.html#/admin`) : vue d'ensemble, utilisateurs, activité, Pocket AI, état du système, journal d'audit, catégories, configuration. Aucune donnée financière personnelle n'y est visible.
- **Moteur financier** : `src/app/engine.ts`. Toutes les règles métier (soldes recalculés, transferts atomiques, épargne sans double comptage, remboursements plafonnés) sont des fonctions pures, à reprendre côté Django.
- **Données** : tant que l'API n'est pas branchée, un compte de démonstration est enregistré dans le navigateur (`localStorage`). Paramètres > « Réinitialiser la démo » le remet à zéro.
