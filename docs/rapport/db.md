# Rapport : base de données (Soubikcha)

## 1. Pourquoi un StatefulSet plutôt qu'un Deployment

La base de données est un composant **avec état**. Un Deployment crée des Pods
interchangeables, avec des noms aléatoires, et ne gère pas le stockage de façon individuelle.
Un StatefulSet apporte ce dont une base a besoin :

- **une identité stable** : le Pod s'appelle toujours `db-0`, même après recréation ;
- **un volume dédié** : chaque Pod a son propre PVC, rattaché au même Pod après recréation ;
- **un ordre de démarrage et d'arrêt maîtrisé**, utile si l'on passe plus tard à plusieurs réplicas.

Nous utilisons 1 réplica : PostgreSQL ne se réplique pas tout seul, et une réplication
demanderait une configuration spécifique (primaire/secondaire) hors du périmètre du projet.

## 2. Le PersistentVolumeClaim

Le stockage est déclaré par un `volumeClaimTemplates` (`db-data`, `ReadWriteOnce`, 1 Gi).
Kubernetes crée le PVC `db-data-db-0` pour le Pod `db-0`. Ce PVC **survit à la suppression
du Pod** : quand `db-0` est recréé, il récupère le même volume et retrouve ses données
(scénario T4).

Le volume est monté sur `/var/lib/postgresql/data`. La variable `PGDATA` pointe vers un
sous-dossier (`/var/lib/postgresql/data/pgdata`) : un volume fraîchement formaté peut contenir
un dossier `lost+found` à sa racine, qui empêche PostgreSQL d'initialiser son répertoire.

## 3. Initialisation par ConfigMap

Le schéma et les données d'exemple sont dans `scripts/init.sql`. Son contenu est copié dans la
ConfigMap `db-init` (clé `init.sql`), montée en lecture seule dans
`/docker-entrypoint-initdb.d`. L'image officielle exécute les scripts de ce dossier
**uniquement au premier démarrage**, quand le répertoire de données est vide. Les démarrages
suivants ne rejouent donc pas le script et ne dupliquent pas les tâches.

Limite : si `init.sql` change, il faut aussi mettre à jour la ConfigMap, et le changement
n'est pris en compte que sur un volume vierge.

## 4. Isolation de la base

- **ClusterIP** : le Service `db` n'est joignable que depuis l'intérieur du cluster, par son
  nom DNS. Il n'a aucun NodePort et n'est jamais exposé à l'extérieur (DB-6, scénario T7).
- **NetworkPolicy** (bonus SEC-3) : elle n'autorise l'entrée sur le port 5432 qu'aux Pods
  `tier: web`. Elle n'a d'effet qu'avec un plugin réseau compatible, ici Calico
  (`minikube start --cni=calico`).

## 5. Les Secrets Kubernetes

Un Secret n'est **pas chiffré** : ses valeurs sont seulement encodées en base64, ce qui se
décode en une commande par toute personne ayant accès à l'objet. C'est pourquoi le Secret
`db-credentials` est créé à la main avec `kubectl create secret generic` et n'est jamais
versionné. Le dépôt ne contient qu'un modèle sans valeur (`11-secret.example.yaml`).

Protections à prévoir en production :

- **chiffrement au repos d'etcd** (`EncryptionConfiguration`), pour que les Secrets ne soient
  pas stockés en clair dans etcd ;
- **RBAC strict**, pour limiter qui peut lire les Secrets du namespace ;
- **Sealed Secrets** : le Secret est chiffré avec une clé propre au cluster, et seule la
  version chiffrée est commitée dans Git ;
- **coffre externe** (HashiCorp Vault, ou le gestionnaire de secrets du cloud) avec un
  opérateur comme External Secrets, qui synchronise les valeurs vers le cluster.

## 6. Paramètres à adapter pour un autre environnement

- La **StorageClass** et la taille du PVC (1 Gi suffit pour le test, pas pour la production).
- Les **requests et limits** (100m / 128Mi et 500m / 512Mi ici) selon la charge réelle.
- La **sauvegarde** de la base, absente de ce projet : un PVC n'est pas une sauvegarde.

## 7. Difficultés rencontrées

- `kubectl` refusait la connexion : minikube n'était pas démarré. Résolu avec Docker Desktop
  lancé puis `minikube start`.
- Création du Secret en échec : un espace s'était glissé dans `--from-literal`. Résolu en
  retapant la commande sur une seule ligne.
- Erreur `Permission denied` lors d'un `git fetch`, puis merge resté en cours à cause de
  l'éditeur Vim. Résolu en terminant le merge avec `git commit`.
- <à compléter avec vos autres difficultés réelles, puis supprimer cette ligne>