// server.js : point d'entrée de l'application TaskBoard (API Express).
//
// Le port d'écoute vient de la variable d'environnement APP_PORT (exigence
// APP-3) ; 3000 n'est qu'une valeur de repli.

const express = require("express");
const { pool } = require("./db");

const APP_PORT = process.env.APP_PORT || 3000;

const app = express();
app.use(express.json());

// Exigence APP-4 : sonde de vie (livenessProbe Kubernetes).
// Elle répond 200 SANS interroger la base : si PostgreSQL est indisponible,
// le conteneur de l'app ne doit pas être redémarré en boucle pour autant.
app.get("/healthz", (req, res) => {
  res.status(200).json({ status: "ok" });
});

// Liste toutes les tâches, les plus récentes en premier.
app.get("/api/tasks", async (req, res) => {
  try {
    const result = await pool.query(
      "SELECT id, titre, terminee, date_creation FROM tasks ORDER BY id DESC"
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Crée une tâche à partir du body JSON { "titre": "..." }.
app.post("/api/tasks", async (req, res) => {
  const titre = typeof req.body?.titre === "string" ? req.body.titre.trim() : "";
  if (!titre) {
    return res.status(400).json({ error: "le champ 'titre' est requis" });
  }

  try {
    // Requête paramétrée ($1) : protège contre les injections SQL.
    const result = await pool.query(
      "INSERT INTO tasks (titre, terminee) VALUES ($1, false) " +
        "RETURNING id, titre, terminee, date_creation",
      [titre]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.listen(APP_PORT, () => {
  console.log(`TaskBoard à l'écoute sur le port ${APP_PORT}`);
});
