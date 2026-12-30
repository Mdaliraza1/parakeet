# InterviewPilot

An AI copilot for job interviews: it reads your resume and the job description, keeps a transcript,
suggests answers as they stream in, and writes a summary afterwards.

## Run it

Needs Docker only.

1. Copy `.env.example` to `.env` and set `JWT_SECRET` (the file shows how to generate one).
2. Set `OPENAI_API_KEY`. To try the app with canned text instead, set `ENABLE_DEMO_PROVIDER=true`.
3. `docker compose up --build`, then open http://localhost:5173.

After changing `.env` or backend code, run `docker compose up -d --build`. Web changes reload by
themselves.

| Key | Enables |
| --- | --- |
| `OPENAI_API_KEY` | Answers, speech-to-text, embeddings |
| `GEMINI_API_KEY` | Answers, embeddings |
| `ANTHROPIC_API_KEY` | Answers |

Default models are in `backend/app/config.py` and can be overridden from `.env`. The default Claude
model, `claude-opus-5-6`, requires 30-day data retention on the Anthropic account.

## Listen to a call

Works in Chrome or Edge on a computer. Get everyone's agreement first, and use it in a real interview
only where AI help is allowed.

1. Join the call in the browser, and open an InterviewPilot session in another window.
2. Click **Start listening**, choose the call's tab, and turn on its audio in the share window. This
   shares sound with InterviewPilot only; it does not share anything into the call.
3. For a desktop app such as Zoom on Windows, choose the entire screen and turn on system audio.

InterviewPilot is an ordinary window: anyone you share it or your whole screen with can see it.

There is also a [Windows desktop app](desktop/README.md): a floating overlay that hears any calling
app without a share window.

## Layout

- `backend/app/ai/` provider adapters behind one interface (`base.py`), chosen in `registry.py`
- `backend/app/answers.py` streams an answer and stores it, including partial ones
- `backend/app/documents.py` reads uploads and picks what goes into a prompt: short documents whole,
  larger ones by hybrid search (pgvector plus Postgres full text)
- `backend/app/worker.py` background jobs (arq)
- `web/` React app
- `desktop/` Windows app (Electron), which reuses modules from `web/src`

## Test

The database must be running (`docker compose up -d db`). One-time setup, from `backend/`:

    docker compose exec db createdb -U interviewpilot interviewpilot_test
    python -m venv .venv
    .venv/Scripts/python -m pip install -r requirements-dev.txt

Then:

    .venv/Scripts/python -m pytest
    docker compose exec web npm test
    docker compose exec web npx tsc

After changing `models.py`, create a migration inside `backend/`:

    .venv/Scripts/alembic revision --autogenerate -m "what changed"
