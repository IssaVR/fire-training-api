const cors = require("cors");
const express = require("express");
const https = require("https");
const { Pool } = require("pg");

const app = express();
const port = process.env.PORT || 3000;
const databaseUrl = process.env.DATABASE_URL;
const openAiApiKey = process.env.OPENAI_API_KEY;
const openAiModel = process.env.OPENAI_MODEL || "gpt-5.6";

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

function limitText(value, fallback = "", maxLength = 500) {
  return clean(value, fallback).slice(0, maxLength);
}

function normalizeReportForFeedback(body) {
  const report = body && body.report ? body.report : body || {};
  return {
    reportId: limitText(report.id || report.reportId, "N/A", 80),
    sessionId: limitText(report.sessionId, "N/A", 80),
    traineeName: limitText(body.traineeName || report.traineeName, "Trainee", 120),
    employeeId: limitText(report.employeeId, "N/A", 80),
    department: limitText(report.department, "Safety", 120),
    scenario: limitText(report.scenario, "Kitchen Fire", 120),
    fireClass: limitText(report.fireClass, "Class K", 80),
    difficulty: limitText(report.difficulty, "Medium", 80),
    selectedExtinguisher: limitText(report.selectedExtinguisher, "N/A", 120),
    correctExtinguisher: boolean(report.correctExtinguisher),
    result: limitText(report.result, "Fail", 40),
    finalScore: Math.round(number(report.score || report.finalScore)),
    passScore: Math.round(number(report.passScore)),
    responseTime: number(report.responseTime),
    totalTime: number(report.totalTime),
    sprayTime: number(report.sprayTime),
    aimedSprayTime: number(report.aimedSprayTime),
    mistakes: Array.isArray(report.mistakes_en)
      ? report.mistakes_en.map((item) => limitText(item, "", 200)).filter(Boolean)
      : clean(report.mistakes, "").split("|").map((item) => limitText(item, "", 200)).filter(Boolean),
    recommendation: limitText(report.rec_en || report.recommendation, "", 500)
  };
}

function localFeedback(report) {
  const correct = report.correctExtinguisher && report.result === "Pass";
  const aimRatio = report.sprayTime > 0 ? report.aimedSprayTime / report.sprayTime : 0;
  const slowResponse = report.responseTime > 15;

  return {
    summary: correct
      ? `${report.traineeName} completed the ${report.scenario} scenario successfully using the correct extinguisher. The trainee should keep improving response speed and aim consistency.`
      : `${report.traineeName} did not complete the ${report.scenario} scenario successfully. The main priority is reviewing extinguisher selection for ${report.fireClass} fires and repeating the scenario.`,
    strengths: [
      report.sprayTime > 0 ? "The trainee activated the extinguisher and completed the spray action." : "The trainee completed the session and generated measurable training data.",
      correct ? "The selected extinguisher matched the fire type." : "The result clearly shows what needs to be corrected before the next attempt."
    ],
    improvements: [
      report.correctExtinguisher ? "Keep aiming at the base of the fire for the full spray duration." : `Use Wet Chemical for this kitchen fire scenario instead of ${report.selectedExtinguisher}.`,
      aimRatio < 0.75 ? "Increase the time spent aiming directly at the fire while spraying." : "Maintain steady aim while sweeping side to side.",
      slowResponse ? "Respond faster after entering the scenario." : "Keep response time controlled and avoid unnecessary delay."
    ],
    nextSteps: [
      "Repeat the kitchen fire scenario.",
      "Practice the P.A.S.S. steps: Pull, Aim, Squeeze, Sweep.",
      "Focus on correct extinguisher selection before spraying."
    ],
    trainerNotes: "This feedback was generated locally because OPENAI_API_KEY is not configured on the Railway API yet."
  };
}

function extractOpenAiText(payload) {
  if (payload && typeof payload.output_text === "string") return payload.output_text;
  const chunks = [];
  const output = Array.isArray(payload && payload.output) ? payload.output : [];

  output.forEach((item) => {
    const content = Array.isArray(item.content) ? item.content : [];
    content.forEach((part) => {
      if (typeof part.text === "string") chunks.push(part.text);
      if (typeof part.output_text === "string") chunks.push(part.output_text);
    });
  });

  return chunks.join("\n").trim();
}

function parseFeedback(text, fallback) {
  try {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    const json = JSON.parse(start >= 0 && end >= start ? text.slice(start, end + 1) : text);
    return {
      summary: limitText(json.summary, fallback.summary, 900),
      strengths: Array.isArray(json.strengths) ? json.strengths.map((item) => limitText(item, "", 240)).filter(Boolean).slice(0, 4) : fallback.strengths,
      improvements: Array.isArray(json.improvements) ? json.improvements.map((item) => limitText(item, "", 240)).filter(Boolean).slice(0, 4) : fallback.improvements,
      nextSteps: Array.isArray(json.nextSteps) ? json.nextSteps.map((item) => limitText(item, "", 240)).filter(Boolean).slice(0, 4) : fallback.nextSteps,
      trainerNotes: limitText(json.trainerNotes, fallback.trainerNotes, 900)
    };
  } catch (error) {
    return fallback;
  }
}

function postJson(url, headers, body) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const payload = JSON.stringify(body);
    const request = https.request(
      {
        method: "POST",
        hostname: target.hostname,
        path: target.pathname + target.search,
        headers: {
          ...headers,
          "Content-Length": Buffer.byteLength(payload)
        }
      },
      (response) => {
        let data = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => {
          data += chunk;
        });
        response.on("end", () => {
          resolve({
            ok: response.statusCode >= 200 && response.statusCode < 300,
            status: response.statusCode,
            text: data
          });
        });
      }
    );

    request.on("error", reject);
    request.write(payload);
    request.end();
  });
}

function safeOpenAiError(message) {
  try {
    const parsed = JSON.parse(message);
    return clean(parsed && parsed.error && parsed.error.message, "OpenAI request failed").slice(0, 300);
  } catch (error) {
    return clean(message, "OpenAI request failed").slice(0, 300);
  }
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

app.post("/api/reports/ai-feedback", async (req, res, next) => {
  try {
    const report = normalizeReportForFeedback(req.body || {});
    const fallback = localFeedback(report);

    if (!openAiApiKey) {
      res.json({ feedback: fallback, generatedBy: "local-fallback", needsApiKey: true });
      return;
    }

    const response = await postJson(
      "https://api.openai.com/v1/responses",
      {
        "Authorization": `Bearer ${openAiApiKey}`,
        "Content-Type": "application/json"
      },
      {
        model: openAiModel,
        reasoning: { effort: "low" },
        max_output_tokens: 900,
        instructions: [
          "You are an expert VR fire-safety trainer.",
          "Analyze one training report and return practical feedback for a trainer dashboard.",
          "Use clear English, be concise, and do not invent facts.",
          "Return only valid JSON with keys: summary, strengths, improvements, nextSteps, trainerNotes.",
          "strengths, improvements, and nextSteps must be arrays of short strings."
        ].join(" "),
        input: `Training report data:\n${JSON.stringify(report, null, 2)}`
      }
    );

    if (!response.ok) {
      const safeMessage = safeOpenAiError(response.text);
      console.error("OpenAI request failed", response.status, safeMessage);
      res.json({
        feedback: {
          ...fallback,
          trainerNotes: `OpenAI did not generate feedback yet: ${safeMessage}`
        },
        generatedBy: "local-fallback",
        openAiError: safeMessage
      });
      return;
    }

    const payload = JSON.parse(response.text);
    const feedback = parseFeedback(extractOpenAiText(payload), fallback);
    res.json({ feedback, generatedBy: openAiModel });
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
