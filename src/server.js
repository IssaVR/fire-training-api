const cors = require("cors");
const express = require("express");
const { Pool } = require("pg");

const app = express();
const port = process.env.PORT || 3000;
const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  console.warn("DATABASE_URL is not set. The API will start, but database requests will fail.");
}

const pool = new Pool({
  connectionString: databaseUrl,
  ssl: process.env.NODE_ENV === "production" ? { rejectUnauthorized: false } : undefined
});

app.use(cors());
app.use(express.json({ limit: "1mb" }));

const createTableSql = `
  CREATE TABLE IF NOT EXISTS training_sessions (
    id TEXT PRIMARY KEY,
    report_id TEXT NOT NULL,
    trainee_id TEXT NOT NULL,
    trainee_name TEXT NOT NULL,
    employee_id TEXT NOT NULL,
    is_guest BOOLEAN NOT NULL DEFAULT FALSE,
    department TEXT NOT NULL DEFAULT 'Safety',
    scenario TEXT NOT NULL DEFAULT 'Kitchen Fire',
    fire_class TEXT NOT NULL DEFAULT 'Class K',
    difficulty TEXT NOT NULL DEFAULT 'Medium',
    selected_extinguisher TEXT NOT NULL,
    correct_extinguisher BOOLEAN NOT NULL DEFAULT FALSE,
    result TEXT NOT NULL,
    final_score INTEGER NOT NULL DEFAULT 0,
    pass_score INTEGER NOT NULL DEFAULT 0,
    response_time REAL NOT NULL DEFAULT 0,
    total_time REAL NOT NULL DEFAULT 0,
    spray_time REAL NOT NULL DEFAULT 0,
    aimed_spray_time REAL NOT NULL DEFAULT 0,
    completed_at TEXT NOT NULL,
    mistakes TEXT NOT NULL DEFAULT '',
    recommendation TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
`;

async function ensureDatabase() {
  await pool.query(createTableSql);
}

function clean(value, fallback = "") {
  if (value === undefined || value === null || value === "") return fallback;
  return String(value).trim();
}

function number(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function boolean(value) {
  return value === true || value === "true" || value === 1 || value === "1";
}

function normalizeSession(body) {
  const now = new Date();
  const stamp = now.toISOString().replace(/[-:TZ.]/g, "").slice(0, 14);
  const id = clean(body.id, `VR-${stamp}`);

  return {
    id,
    reportId: clean(body.reportId, `R-${id}`),
    traineeId: clean(body.traineeId, boolean(body.isGuest) ? `GUEST-${stamp}` : "EMP-NA"),
    traineeName: clean(body.traineeName, "Guest"),
    employeeId: clean(body.employeeId, boolean(body.isGuest) ? "Guest" : "N/A"),
    isGuest: boolean(body.isGuest),
    department: clean(body.department, "Safety"),
    scenario: clean(body.scenario, "Kitchen Fire"),
    fireClass: clean(body.fireClass, "Class K"),
    difficulty: clean(body.difficulty, "Medium"),
    selectedExtinguisher: clean(body.selectedExtinguisher, "N/A"),
    correctExtinguisher: boolean(body.correctExtinguisher),
    result: clean(body.result, "Fail"),
    finalScore: Math.round(number(body.finalScore)),
    passScore: Math.round(number(body.passScore)),
    responseTime: number(body.responseTime),
    totalTime: number(body.totalTime),
    sprayTime: number(body.sprayTime),
    aimedSprayTime: number(body.aimedSprayTime),
    completedAt: clean(body.completedAt, now.toISOString()),
    mistakes: clean(body.mistakes),
    recommendation: clean(body.recommendation)
  };
}

function toClient(row) {
  return {
    id: row.id,
    reportId: row.report_id,
    traineeId: row.trainee_id,
    traineeName: row.trainee_name,
    employeeId: row.employee_id,
    isGuest: row.is_guest,
    department: row.department,
    scenario: row.scenario,
    fireClass: row.fire_class,
    difficulty: row.difficulty,
    selectedExtinguisher: row.selected_extinguisher,
    correctExtinguisher: row.correct_extinguisher,
    result: row.result,
    finalScore: row.final_score,
    passScore: row.pass_score,
    responseTime: row.response_time,
    totalTime: row.total_time,
    sprayTime: row.spray_time,
    aimedSprayTime: row.aimed_spray_time,
    completedAt: row.completed_at,
    mistakes: row.mistakes,
    recommendation: row.recommendation,
    createdAt: row.created_at
  };
}

app.get("/health", (req, res) => {
  res.json({ ok: true, service: "fire-training-api" });
});

app.get("/api/sessions", async (req, res, next) => {
  try {
    const result = await pool.query("SELECT * FROM training_sessions ORDER BY created_at DESC LIMIT 500");
    res.json({ sessions: result.rows.map(toClient) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/sessions", async (req, res, next) => {
  try {
    const session = normalizeSession(req.body || {});

    const result = await pool.query(
      `
        INSERT INTO training_sessions (
          id, report_id, trainee_id, trainee_name, employee_id, is_guest,
          department, scenario, fire_class, difficulty, selected_extinguisher,
          correct_extinguisher, result, final_score, pass_score, response_time,
          total_time, spray_time, aimed_spray_time, completed_at, mistakes, recommendation
        )
        VALUES (
          $1, $2, $3, $4, $5, $6,
          $7, $8, $9, $10, $11,
          $12, $13, $14, $15, $16,
          $17, $18, $19, $20, $21, $22
        )
        ON CONFLICT (id) DO UPDATE SET
          report_id = EXCLUDED.report_id,
          trainee_id = EXCLUDED.trainee_id,
          trainee_name = EXCLUDED.trainee_name,
          employee_id = EXCLUDED.employee_id,
          is_guest = EXCLUDED.is_guest,
          department = EXCLUDED.department,
          scenario = EXCLUDED.scenario,
          fire_class = EXCLUDED.fire_class,
          difficulty = EXCLUDED.difficulty,
          selected_extinguisher = EXCLUDED.selected_extinguisher,
          correct_extinguisher = EXCLUDED.correct_extinguisher,
          result = EXCLUDED.result,
          final_score = EXCLUDED.final_score,
          pass_score = EXCLUDED.pass_score,
          response_time = EXCLUDED.response_time,
          total_time = EXCLUDED.total_time,
          spray_time = EXCLUDED.spray_time,
          aimed_spray_time = EXCLUDED.aimed_spray_time,
          completed_at = EXCLUDED.completed_at,
          mistakes = EXCLUDED.mistakes,
          recommendation = EXCLUDED.recommendation
        RETURNING *;
      `,
      [
        session.id,
        session.reportId,
        session.traineeId,
        session.traineeName,
        session.employeeId,
        session.isGuest,
        session.department,
        session.scenario,
        session.fireClass,
        session.difficulty,
        session.selectedExtinguisher,
        session.correctExtinguisher,
        session.result,
        session.finalScore,
        session.passScore,
        session.responseTime,
        session.totalTime,
        session.sprayTime,
        session.aimedSprayTime,
        session.completedAt,
        session.mistakes,
        session.recommendation
      ]
    );

    res.status(201).json({ session: toClient(result.rows[0]) });
  } catch (error) {
    next(error);
  }
});

app.use((error, req, res, next) => {
  console.error(error);
  res.status(500).json({ error: "Server error" });
});

ensureDatabase()
  .then(() => {
    app.listen(port, () => {
      console.log(`Fire Training API listening on port ${port}`);
    });
  })
  .catch((error) => {
    console.error("Could not initialize database", error);
    process.exit(1);
  });
