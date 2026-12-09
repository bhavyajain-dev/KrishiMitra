# Gemini relay (Cloudflare Worker)

Use this only if `/api/health` on the live backend shows Gemini models failing
with `400 FAILED_PRECONDITION` / "User location is not supported for the API use".

## Set up (about 5 minutes, free Cloudflare account)

1. Cloudflare dashboard → **Workers & Pages** → **Create** → **Create Worker**.
   Name it e.g. `krishimitra-gemini`, deploy, then **Edit code**, paste
   `worker.js` from this folder, and **Deploy**.
2. Worker → **Settings → Variables and Secrets** → add a **Secret**
   `PROXY_TOKEN` with a long random value.
3. Render → backend service → **Environment**, add:
   - `GEMINI_BASE_URL` = the Worker URL, e.g. `https://krishimitra-gemini.<you>.workers.dev`
   - `GEMINI_PROXY_TOKEN` = the same value as `PROXY_TOKEN`
   Save (Render redeploys).
4. Check `https://<backend>/api/health` after one AI request: `gemini.last` should show `200 OK`.

To stop using it, delete `GEMINI_BASE_URL` on Render; the backend then calls Google directly.
The Gemini API key is never stored in the Worker.
