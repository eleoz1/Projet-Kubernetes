-- Script d'initialisation de la base TaskBoard (PostgreSQL 16).
-- Exécuté automatiquement au PREMIER démarrage de la base (répertoire de données vide).

-- Table des tâches (schéma du contrat commun)
CREATE TABLE IF NOT EXISTS tasks (
    id            SERIAL PRIMARY KEY,
    titre         TEXT        NOT NULL,
    terminee      BOOLEAN     NOT NULL DEFAULT false,
    date_creation TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Données d'exemple
INSERT INTO tasks (titre, terminee) VALUES
    ('Conteneuriser l''application avec Docker', true),
    ('Déployer la base de données sur Kubernetes', false),
    ('Rédiger le rapport du projet', false);