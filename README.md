# KrishiMitra — smart farming assistant for Indian farmers

KrishiMitra helps a farmer choose a crop, plan the season day by day, react to
the weather, find leaf diseases, follow mandi prices and see the profit at the
end. It works on phones and computers, in English, Hindi, Gujarati and Marathi.

**Live:** https://krishimitra-frontend-pvmz.onrender.com
(hosted on a free plan: after a quiet period the server sleeps, and the first
visit can take from half a minute to a few minutes)

## What it does

| Area | What the farmer gets |
|---|---|
| **Crop recommendations** | 25 crops ranked for the farm's soil test, state, climate and season, with expected yield and income |
| **Crop plan** | Stage timeline and daily tasks for the crop, with fertilizer doses; tasks adapt to weather and delays |
| **Harvest and sales** | Record harvest and sales; spent, earned and profit per season and per crop; CSV download |
| **Weather and alerts** | 10-day forecast, spraying and irrigation advice, daily risk alerts, notifications, optional email |
| **AI Mitra** | Farming chat with a checked knowledge base, and leaf photos analysed for disease |
| **Market prices** | Daily mandi prices and trends from data.gov.in |
| **Account** | Email or Google sign-in, download all data, delete the account |

## How it is built

```text
  React 19 (Vite, TanStack Start) ── static site on Render
          │  HTTPS, JSON, JWT
          ▼
  Django 5 + Django REST Framework ── one web service on Render
          │
          ├── PostgreSQL (Neon) in production, SQLite on a developer's machine
          ├── ML models: crop recommendation, crop yield (scikit-learn)
          ├── ChromaDB knowledge base (diseases, crop timelines)
          └── Open-Meteo (weather) · data.gov.in (prices) · Google Gemini (AI) · Brevo (email)
```

There is one backend process. The Django project package is called
`krishimitra_ml` for historical reasons; the app itself is `krishi_core`.

### Rules that adapt the daily tasks

Tasks come from a calendar of 25 crops
(`backend/krishi_core/data/02_crop_task_calendar.csv`). Once a day, and whenever
a task is updated, `backend/krishi_core/services/task_engine.py` applies:

1. **Rain:** an irrigation task due within 2 days is skipped when more than
   15 mm of rain is forecast for that day. The farmer can put it back.
2. **Delay:** when an irrigation or fertilizer task is finished late, or is more
   than 3 days overdue, later tasks of the same kind move by the same gap (at
   most 14 days in total). Other tasks keep their dates.
3. **Pests:** during flowering, humidity above 80% together with rain makes pest
   and disease scouting critical.

Without a forecast, the weather rules are left out rather than guessed.

### The models, honestly

| Part | Method | Measured quality |
|---|---|---|
| Crop recommendation | Random Forest, 25 crops, 13 states | Sensible for complete soil tests; weaker when N, P, K or pH are missing |
| Crop yield | Gradient boosting, trained on 1997–2015 and tested on 2016–2020 | R² 0.96 over all crops, uneven per crop; no training data for tomato and fennel |
| Fertilizer and irrigation | Rules from ICAR tables, not a trained model | — |
| Leaf disease | Google Gemini Vision, not our own model | Separates sick from healthy leaves well; the exact disease name is approximate |

The two model files are not in Git. `python scripts/download_models.py` gets them
from [release v1.0.0](https://github.com/bhavyajain-dev/KrishiMitra/releases/tag/v1.0.0)
and checks their MD5. They need `scikit-learn==1.6.1`.

## Run it on your computer

You need Python 3.12 and Node.js 22.

**macOS / Linux**

```bash
# Terminal 1: backend on http://localhost:5001
cd backend
python3.12 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env                  # then fill in the keys you have
python scripts/download_models.py
python manage.py migrate
python knowledge-base/scripts/init_disease_chroma.py
python knowledge-base/scripts/init_timeline_chroma.py
python knowledge-base/scripts/init_website_chroma.py
python manage.py runserver 0.0.0.0:5001
```

```bash
# Terminal 2: frontend on http://localhost:3000
cd frontend
npm install
npm run dev
```

**Windows:** run `start-backend.bat` and `start-frontend.bat`. The first keeps
its virtual environment in `C:\venvs\krishi`, because long paths break some
packages (WinError 206); set `KRISHI_VENV` to use another folder.

### Keys

Everything is optional locally. Never commit `backend/.env`.

| Variable | Used for | Without it |
|---|---|---|
| `GEMINI_API_KEY` | AI Mitra, leaf photos, plan text | Chat answers from the knowledge base only; leaf photos are unavailable |
| `DATAGOV_API_KEY` | Mandi prices | Prices are not updated |
| `BREVO_API_KEY`, `BREVO_SENDER_EMAIL` (or `EMAIL_HOST_*`) | Sign-up codes, password reset, alert emails | Codes are printed in the server's terminal |
| `GOOGLE_CLIENT_ID` and the frontend's `VITE_GOOGLE_CLIENT_ID` | Sign in with Google | The button is hidden or refuses |
| `DATABASE_URL` | PostgreSQL | SQLite file `backend/db.sqlite3` |
| `JOB_TOKEN` | Daily checks started by GitHub Actions | Checks run when the farmer opens the app |

`backend/seed_market.py` fills the local database with **made-up** prices for
development. Never run it in production.

## Tests

```bash
cd backend && python manage.py test krishi_core --parallel 4
```

```bash
cd frontend && npm test
```

GitHub Actions runs both, checks migrations, builds the frontend and scans its
packages on every pull request (`.github/workflows/ci.yml`).

### Languages

Pages are written in English; `frontend/src/lib/i18n.js` translates the text on
screen from `frontend/src/locales/<language>.json`. After changing text, list
what still needs a translation:

```bash
cd frontend && npm run strings hi     # or gu, mr
```

## Deployment

`render.yaml` describes both Render services and their variables. A merge to
`main` deploys them. The database is on Neon in the same region (Singapore).

To run the daily checks for everyone, also for farmers who don't open the app,
set the same long random `JOB_TOKEN` in Render and in the GitHub Actions
secrets. `.github/workflows/daily-checks.yml` then calls the server at 6:00 IST.

If Gemini refuses the server's location, `deploy/gemini-proxy` holds a small
Cloudflare Worker that relays the calls.

## Folders

```text
backend/
  krishi_core/            models, API views, tests
    services/             weather, prices, AI, task engine, daily checks, email
    data/                 crop calendar, profiles, fertilizer plans, climate normals
    ml_models/            model code; artifacts/ holds the downloaded files
  knowledge-base/         sources and scripts for the ChromaDB collections
frontend/src/
  routes/                 one file per page
  components/             app shell, task list, dialogs
  lib/                    data loading, language, money, season helpers
  locales/                Hindi, Gujarati and Marathi text
deploy/gemini-proxy/      optional Gemini relay
```

## Known limits

- The free server sleeps, and while it wakes Render may refuse requests for a
  few minutes. The app waits and retries. A paid plan removes this.
- The Hindi, Gujarati and Marathi texts have not been checked by native
  speakers. The stage tips on the Crop Plan page come from the knowledge base
  and are in English only, like crop names in the mandi price lists.
- Free limits apply to Gemini and email (Brevo).
- Alerts arrive in the app and by email; there are no SMS or push messages.
- Advice is a help for decisions, not a replacement for the local KVK.

## License

[MIT](LICENSE)
