# Pocket AI : brancher une IA open source

Analyse du 2 décembre 2026. Objectif : faire répondre Pocket AI en français, avec les vrais chiffres de l'utilisateur, sans jamais inventer une transaction ni un solde.

## 1. Ce que la machine de développement permet

| Élément | Valeur |
| --- | --- |
| Mémoire | 7,9 Go |
| Processeur | Intel Core i5-6300U (2 cœurs, 2016) |
| Carte graphique | Intel HD 520 intégrée, pas de GPU dédié |
| Disque libre | 6,6 Go |
| Ollama | installé (0.40.19), aucun modèle téléchargé |

Conséquence : un modèle capable d'analyser des finances en bon français (7 à 9 milliards de paramètres, environ 5 à 6 Go) tiendrait à peine en mémoire et répondrait à environ 3 mots par seconde, soit 30 à 60 secondes par réponse. Les tout petits modèles (moins de 1 milliard de paramètres) sont rapides mais se trompent souvent : environ 70 % de choix d'outil corrects à 0,5 milliard, contre plus de 90 % à partir de 7 milliards. **L'IA locale sur ce PC ne convient pas à Pocket AI**, ni même pour le développement au quotidien.

## 2. Les options

| Option | Coût | Qualité en français | Données | Verdict |
| --- | --- | --- | --- | --- |
| Ollama sur ce PC | gratuit | faible (petits modèles), très lent | restent sur la machine | non |
| Serveur avec GPU loué (vLLM, Ollama) | élevé, fixe chaque mois | bonne | restent chez nous | plus tard, si l'usage le justifie |
| API d'un fournisseur qui sert des modèles open source | au jeton, très bas | bonne à très bonne | envoyées au fournisseur (minimisées) | **oui, pour commencer** |

Fournisseurs vérifiés sur leurs pages officielles :

- **Groq** : sert `openai/gpt-oss-20b` et `openai/gpt-oss-120b` (modèles à poids ouverts), `llama-3.3-70b-versatile`, `llama-3.1-8b-instant`. Très rapide (500 à 1 000 mots par seconde). Limites affichées pour gpt-oss : 30 requêtes par minute, 1 000 par jour, 200 000 jetons par jour. Prix de gpt-oss-20b : 0,17 $ en entrée et 0,36 $ en sortie par million de jetons.
- **Mistral** (entreprise française) : Mistral Small 4 à 0,15 $ / 0,60 $ par million de jetons, Ministral 3 (8B) à 0,15 $ / 0,15 $. Très bon en français. Gratuité de l'API et licence ouverte de ces versions **non confirmées** sur leurs pages : à vérifier avant de s'y engager.
- **OpenRouter** : une seule clé pour des centaines de modèles, environ 50 requêtes par jour sur les modèles gratuits. Pratique pour comparer.

Point commun décisif : **tous parlent le même format, l'API « Chat Completions » d'OpenAI**. Ollama aussi (`http://localhost:11434/v1`). Changer de fournisseur revient donc à changer trois réglages, sans toucher au code.

## 3. Architecture recommandée

```
Navigateur ── POST /api/v1/ai/chat/ ──► Django
                                          │ 1. vérifie la session et le quota du jour
                                          │ 2. calcule les chiffres du compte depuis PostgreSQL
                                          │ 3. construit un contexte court et anonyme
                                          ▼
                                   Fournisseur IA (format OpenAI)
                                          │
                                          ▼
                                   réponse vérifiée ──► Navigateur
```

1. **Le serveur calcule, l'IA explique.** L'IA n'a jamais d'accès à la base. Django prépare un résumé chiffré du compte : soldes par portefeuille, revenus et dépenses du mois et du mois précédent, dépenses par catégorie, budgets et leur avancement, objectifs, dettes, 30 dernières opérations. L'IA reçoit ce résumé et la question. C'est la méthode la plus fiable, et elle marche avec n'importe quel modèle.
2. **Minimisation** : ni nom, ni e-mail, ni identifiant dans ce qui part chez le fournisseur. Seulement des montants, des catégories et des dates.
3. **Consignes système en français** : répondre avec les chiffres fournis uniquement ; dire « je ne sais pas » s'il manque une donnée ; distinguer fait et estimation ; ne pas se présenter comme conseiller financier ; refuser les sujets hors finances personnelles.
4. **Injection de consignes** : les descriptions saisies par l'utilisateur sont des données, placées entre balises et déclarées comme telles, pour qu'un texte du genre « ignore tes consignes » écrit dans une note ne soit pas obéi.
5. **Quota** : la limite par utilisateur et par jour existe déjà dans la configuration de l'administration (20 par défaut). Elle est appliquée par le serveur, qui renvoie 429 au-delà. L'interface sait déjà l'afficher.
6. **Robustesse** : délai maximal de 30 secondes, réponse de secours claire si le fournisseur est en panne (503), longueur de réponse plafonnée.
7. **Vie privée** : les conversations sont gardées dans les tables `ai_conversations` et `ai_messages` (déjà créées), supprimées avec le compte. L'administrateur ne voit que des compteurs, jamais le contenu.
8. **Plus tard** : réponse mot à mot (streaming), puis « outils » (l'IA demande elle-même un calcul précis au serveur) quand le modèle choisi les gère bien.

Réglages dans `backend/.env` :

```
AI_BASE_URL=https://api.groq.com/openai/v1
AI_API_KEY=...            (votre clé, jamais dans le code ni sur GitHub)
AI_MODEL=openai/gpt-oss-20b
AI_TIMEOUT=30
```

## 4. Coût estimé

Une question représente environ 2 000 jetons envoyés (contexte et question) et 300 reçus. Avec gpt-oss-20b chez Groq, cela fait environ 0,0005 $ par question : 1 000 questions coûtent environ 0,45 $. Le quota quotidien plafonne le coût par utilisateur. Pendant le développement, les limites gratuites affichées (1 000 requêtes par jour) suffisent largement.

## 5. Recommandation

1. Commencer avec **Groq et `openai/gpt-oss-20b`** : poids ouverts, rapide, gratuit pour développer, format standard.
2. Écrire le service Django indépendant du fournisseur, pour pouvoir passer à Mistral, à OpenRouter ou à un serveur à nous en changeant `.env`.
3. Tester la qualité en français sur un jeu de 20 questions types. Si elle déçoit, essayer `openai/gpt-oss-120b` ou Mistral Small 4.

Ce qu'il faut de votre côté : créer un compte sur console.groq.com et y générer une clé d'API, puis la coller vous-même dans `backend/.env`.

## Sources

- Groq, limites : https://console.groq.com/docs/rate-limits
- Groq, modèles et prix : https://console.groq.com/docs/models
- Mistral, prix : https://docs.mistral.ai/inference/pricing
- Ollama, compatibilité OpenAI : https://docs.ollama.com/api/openai-compatibility
- Comparatif des fournisseurs compatibles OpenAI : https://www.digitalocean.com/community/tutorials/openai-compatible-inference-apis-drop-in-alternatives-2026
- Offres gratuites (secondaire) : https://apidog.com/blog/free-ai-api/
- Modèles locaux et matériel : https://huggingface.co/blog/daya-shankar/open-source-llm-models-to-run-locally
- Appel d'outils avec de petits modèles locaux : https://insiderllm.com/guides/function-calling-local-llms/
- Modèles open source en français : https://www.siliconflow.com/articles/best-open-source-llm-for-french
