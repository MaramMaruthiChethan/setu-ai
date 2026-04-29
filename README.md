# SetuAI Demo
Live: https://marammaruthichethan.github.io/setu-ai/ · License: MIT

## Deployment
- Static UI: https://marammaruthichethan.github.io/setu-ai/

## Features
- Landing page with roadmap and CTA.
- Login by department (Agriculture, Education, Urban Housing) with JWT-like tokens.
- Query console that interprets natural language (LLM if key present, heuristic otherwise), enforces department access, and exports CSV.
- Server-side fallback guarantees results from the user’s department even for ambiguous queries.
- GitHub Pages workflow for static deploy; server serves both API and assets locally.

## Architecture (high level)
```mermaid
flowchart LR
  U(User Browser)
  F(Static UI - GitHub Pages / dist)
  A(Node Server: auth + query)
  T(HMAC token signer)
  D(In-memory dataset - JSON seed)
  L(OpenAI Chat API - optional)
  G(logs/queries.log)

  U -->|HTTPS| F
  F -->|/api/auth/login, /api/query/chat| A
  A --> T
  A --> D
  A -. optional intent .-> L
  A --> G
```

## How it works
1) User logs in by department; server signs a short-lived token with `SETUAI_SECRET`.
2) Query flow:
   - If `OPENAI_API_KEY` is set, the server asks the LLM to extract filters (dept/status/days/keywords).
   - Otherwise, heuristic parsing runs locally.
   - Results are filtered by the user’s department and returned; if filters empty out, all dept rows are returned.
3) Every query is appended to `logs/queries.log` (timestamp, role, NLQ, result count).

## Quick start (local)
```bash
git clone https://github.com/MaramMaruthiChethan/setu-ai.git
cd setu-ai
echo 'OPENAI_API_KEY=your-key' > .env   # optional; omit to use heuristic
echo 'SETUAI_SECRET=change-me' >> .env  # optional custom signing secret
npm run dev
```
Open http://127.0.0.1:4173/login.html

Demo creds:
- Agriculture / agri123
- Education / edu123
- Urban Housing / house123

Demo only. These are sample credentials for the public prototype and must not be reused for any real system.

## Commands
- `npm run dev` – serve static files + API.
- `npm run build` – produce `dist/` for static hosting (Pages).

## API (minimal)
- `POST /api/auth/login` `{ department, password }` → `{ token, role }`
- `GET /api/auth/me` → `{ role }`
- `POST /api/query/chat` `{ nlq, limit?, offset? }` → `{ structured, results, total }`
  - Uses OpenAI when `OPENAI_API_KEY` is set; otherwise heuristic intent parsing.
  - Always restricted to authenticated department.

## Data
- `data/sample-data.json` holds seed records (12 rows with region). Loaded in-memory on startup.
- Results are filtered server-side; “show all” falls back to all rows in your department.

## Logging
- Query events append to `logs/queries.log` (created automatically). Contains timestamp, role, NLQ, and result count. No PII beyond query text.

## Deployment
- Static: push to GitHub; `.github/workflows/deploy.yml` publishes `dist/` to Pages.
- Server: run `npm run dev` on a host with your `.env` (or set env vars) and reverse-proxy to port 4173 (or override `PORT`/`HOST`).
- CI: `.github/workflows/ci.yml` runs install + build on PRs and pushes.

## Security notes
- Do not commit your `.env` (already gitignored).
- Tokens default to a demo secret; set `SETUAI_SECRET` for any real use.
- Rate limiting and HTTPS termination should be added before production exposure.
