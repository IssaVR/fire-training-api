# Fire Training API

Small Railway API for the Fire Extinguisher VR project.

## Endpoints

- `GET /health` checks that the API is running.
- `GET /api/sessions` returns all training sessions.
- `POST /api/sessions` saves one training session from Unity.
- `POST /api/reports/ai-feedback` generates trainer feedback for one report.

## Railway

Add a PostgreSQL service, then add this variable to the API service:

```text
DATABASE_URL=${{Postgres.DATABASE_URL}}
```

For AI Trainer Feedback, also add:

```text
OPENAI_API_KEY=your OpenAI API key
OPENAI_MODEL=gpt-5.6
```

Railway will provide `PORT` automatically. If `OPENAI_API_KEY` is missing, the endpoint returns local fallback feedback so the dashboard still works.
