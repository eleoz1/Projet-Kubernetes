# TaskBoard - Conteneurisation et orchestration (Docker & Kubernetes)

Équipe : Adam, Léo, Soubikcha, Rayan.

## 1. Prérequis et versions

## 2. Arborescence

## 3. Lancement local (Docker Compose)

## 4. Déploiement Kubernetes

## 5. Scénarios de validation T1 à T9

## 6. Nettoyage

## 7. Application (Adam)

### Rôle

TaskBoard est une petite application web de gestion de tâches : une API REST (JSON) et une page HTML, en **Node.js 20 + Express 4**, qui stocke les tâches dans **PostgreSQL 16** via le client `pg`. Le code est dans `app/` :

| Fichier | Contenu |
|---|---|
| `app/server.js` | Point d'entrée : routes de l'API, page d'accueil, sondes, gestionnaire d'erreurs, arrêt propre |
| `app/db.js` | Pool de connexions PostgreSQL (5 connexions max, délai de connexion 3 s) et fonction `ping()` (`SELECT 1`) |
| `app/package.json`, `app/package-lock.json` | Dépendances : `express`, `pg` ; `nodemon` en développement |

Lancement hors conteneur (pour développer) : `cd app && npm install && npm start`, après avoir défini les variables d'environnement ci-dessous.

### Routes

Dans les exemples, `URL` vaut `http://localhost:3000` en local, ou `http://<IP du nœud>:30080` dans Kubernetes (NodePort).

| Méthode | Route | Rôle | Réponses |
|---|---|---|---|
| GET | `/` | Page HTML : liste des tâches, formulaire d'ajout, boutons Terminer/Rouvrir et Supprimer, nom du Pod | 200, 500 si base injoignable |
| GET | `/api/tasks` | Liste des tâches (`id`, `titre`, `terminee`, `date_creation`), les plus récentes en premier | 200, 500 |
| POST | `/api/tasks` | Crée une tâche à partir de `{"titre": "..."}` | 201 + tâche créée, 400 |
| PUT | `/api/tasks/:id` | Modifie `terminee` et/ou `titre` | 200 + tâche modifiée, 400, 404 |
| DELETE | `/api/tasks/:id` | Supprime une tâche | 204, 400, 404 |
| GET | `/healthz` | Sonde de vie (livenessProbe) | toujours 200 `{"status":"ok"}` |
| GET | `/readyz` | Sonde de disponibilité (readinessProbe) | 200 `{"status":"ready"}` ou 503 `{"status":"not ready"}` |

```bash
URL=http://localhost:3000

# Page d'accueil (ou ouvrir l'URL dans un navigateur)
curl -i $URL/

# Lister les tâches
curl $URL/api/tasks

# Créer une tâche
curl -X POST -H "Content-Type: application/json" -d '{"titre":"Préparer la soutenance"}' $URL/api/tasks

# Marquer la tâche 1 comme terminée (on peut aussi envoyer "titre")
curl -X PUT -H "Content-Type: application/json" -d '{"terminee":true}' $URL/api/tasks/1

# Supprimer la tâche 1
curl -i -X DELETE $URL/api/tasks/1

# Sondes
curl -i $URL/healthz
curl -i $URL/readyz
```

> Sous Windows PowerShell, utiliser `curl.exe` (et non l'alias `curl`), ou `Invoke-RestMethod`.

### Validations et codes d'erreur

- **400** si :
  - le `titre` est absent ou vide (après suppression des espaces), en création ou en modification ;
  - `terminee` est fourni mais n'est pas un booléen (`true`/`false`) ;
  - un `PUT` ne contient ni `titre` ni `terminee` ;
  - l'`id` n'est pas un entier positif (`abc`, `0`, `-1`, `1.5`, ou trop grand pour la colonne `SERIAL`) ;
  - le body n'est pas du JSON valide (réponse `{"error":"body JSON invalide"}`, sans pile d'appels).
- **404** si la tâche n'existe pas (`PUT` ou `DELETE`).
- **500** si la base est injoignable, avec le message d'erreur en JSON (par exemple `{"error":"ECONNREFUSED"}`).

Toutes les requêtes SQL sont **paramétrées** (`$1`, `$2`…), ce qui empêche les injections SQL. Sur la page HTML, tout texte venant de la base est **échappé** (`escapeHtml`), ce qui empêche les attaques XSS.

### `/healthz` et `/readyz` : pourquoi deux sondes

- **`/healthz` → livenessProbe.** Elle répond 200 **sans interroger la base** (exigence APP-4). Elle indique seulement que le processus Node répond. Si elle échoue, Kubernetes **redémarre** le conteneur.
- **`/readyz` → readinessProbe.** Elle exécute `SELECT 1` sur la base (exigence APP-5). Si la base est injoignable, elle renvoie **503** : Kubernetes retire alors le Pod des endpoints du Service `web`, qui ne lui envoie plus de trafic, **sans le redémarrer**. Quand la base revient, `/readyz` repasse à 200 et le Pod revient dans le Service tout seul (**scénario T6**).

Si la livenessProbe testait la base, une panne de PostgreSQL ferait redémarrer en boucle tous les Pods web (CrashLoopBackOff), alors que le problème ne vient pas d'eux.

### Variables d'environnement

L'application ne lit **que** ces 6 variables, et aucune valeur n'est écrite en dur dans le code (exigence APP-3). Dans Kubernetes, elles viennent du ConfigMap `web-config` et du Secret `db-credentials`.

| Variable | Exemple | Source dans Kubernetes |
|---|---|---|
| `DB_HOST` | `db` (nom DNS du Service) | ConfigMap `web-config` |
| `DB_PORT` | `5432` (valeur par défaut si absente) | ConfigMap `web-config` |
| `DB_NAME` | `taskboard` | ConfigMap `web-config` |
| `DB_USER` | `taskboard` | ConfigMap `web-config` |
| `DB_PASSWORD` | *(jamais commité)* | Secret `db-credentials` |
| `APP_PORT` | `3000` (valeur par défaut si absente) | ConfigMap `web-config` |

### Nom du Pod (APP-6, bonus)

La page d'accueil affiche « Servi par le Pod : … » à partir de la variable `HOSTNAME`, que Kubernetes remplit automatiquement avec le nom du Pod (`os.hostname()` sert de secours). Avec les 2 réplicas du Deployment `web`, recharger la page plusieurs fois montre le Service qui répartit les requêtes entre les Pods.

### Arrêt propre (SIGTERM)

Avant de supprimer un Pod (mise à jour progressive, réduction du nombre de réplicas, suppression : **scénarios T5 et T9**), Kubernetes envoie `SIGTERM` au conteneur. À la réception de `SIGTERM` (ou de `SIGINT` / Ctrl+C en local), l'application :

1. arrête d'accepter de nouvelles connexions et laisse finir les requêtes en cours (`server.close()`) ;
2. ferme les connexions PostgreSQL (`pool.end()`) ;
3. s'arrête avec le code 0.

Si l'arrêt bloque, une sortie forcée (code 1) a lieu au bout de 10 s, avant les 30 s par défaut après lesquelles Kubernetes envoie `SIGKILL`.

## 8. Docker (Léo)

## 9. Base de données (Soubikcha)

## 10. Déploiement web et sécurité (Rayan)

## 11. Répartition du travail
