// db.js : connexion à PostgreSQL via un pool de connexions (client pg).
//
// Exigence APP-3 : aucune valeur de connexion n'est écrite en dur.
// Toute la configuration provient des variables d'environnement
// (DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD), injectées par
// Docker Compose en local ou par le ConfigMap/Secret dans Kubernetes.

const { Pool } = require("pg");

const pool = new Pool({
  host: process.env.DB_HOST,
  // Les variables d'env sont des chaînes : on convertit le port en nombre.
  port: Number(process.env.DB_PORT) || 5432,
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  // Petit pool : suffisant pour l'app et économe pour la base.
  max: 5,
  // Échoue vite (3 s) si la base est injoignable plutôt que de bloquer.
  connectionTimeoutMillis: 3000,
});

// Une connexion inactive du pool peut tomber (redémarrage de la base, coupure
// réseau...). Sans ce gestionnaire, l'erreur ferait planter le process Node :
// on se contente de la journaliser, le pool recréera une connexion au besoin.
pool.on("error", (err) => {
  console.error("Erreur inattendue sur le pool PostgreSQL :", err.message);
});

// Vérifie que la base répond (servira notamment à la readinessProbe).
async function ping() {
  await pool.query("SELECT 1");
}

module.exports = { pool, ping };
