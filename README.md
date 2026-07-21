# Fire Training API

Small Railway API for the Fire Extinguisher VR project.

## Endpoints

- `GET /health` checks that the API is running.
- `GET /api/sessions` returns all training sessions.
- `POST /api/sessions` saves one training session from Unity.

## Railway

Add a PostgreSQL service, then add this variable to the API service:

```text
DATABASE_URL=${{Postgres.DATABASE_URL}}
```

Railway will provide `PORT` automatically.
