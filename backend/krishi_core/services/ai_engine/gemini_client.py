"""
Single entry point for Google Gemini text generation.

- The API key is sent in the ``x-goog-api-key`` header, never in the URL, so it
  can't leak through exception messages or request logs.
- Tries the configured model first, then a short list of fallbacks, retrying
  once on 429/503 (rate-limit / overloaded).
"""
import logging
import time

import requests
from django.conf import settings

logger = logging.getLogger(__name__)

GEMINI_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
FALLBACK_MODELS = [
    # Measured Nov 2026 with this project's key: 3.1-flash-lite answers in
    # ~2 s; flash-lite-latest (3.5) takes 7-9 s; the 2.x names return 404.
    "gemini-3.1-flash-lite",
    "gemini-flash-lite-latest",
    "gemini-flash-latest",
]


# Last outcome per model (HTTP code + Google's status word, never the key or
# the prompt), shown by /api/health so a failing live key can be diagnosed.
last_status = {}


def _note(model, code, status="", message=""):
    last_status[model] = {"code": code, "status": status, "message": message,
                          "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}


def gemini_configured() -> bool:
    return bool(getattr(settings, "GEMINI_API_KEY", ""))


def _candidate_models():
    configured = getattr(settings, "GEMINI_MODEL", "") or "gemini-3.1-flash-lite"
    models = [configured]
    for m in FALLBACK_MODELS:
        if m not in models:
            models.append(m)
    return models


def gemini_generate(prompt: str, *, json_mode: bool = False, temperature: float | None = None,
                    timeout: tuple = (5.0, 60.0), image: tuple | None = None,
                    budget: float | None = None):
    """Generate text with Gemini.

    Returns ``(text, model_used)`` on success, or ``(None, None)`` when Gemini
    is unconfigured or every candidate model failed.

    budget: total seconds to spend. When set, a model that times out hands
    over to the next one while time remains (Gemini models slow down
    independently: on 19 Nov 2026 one took 13 s for "OK", another 7 s).
    Without it, a timeout or network error gives up at once.
    """
    key = getattr(settings, "GEMINI_API_KEY", "")
    if not key:
        return None, None

    parts = [{"text": prompt}]
    if image:
        # (mime_type, base64_data): a photo the farmer attached in chat.
        mime, data = image
        parts.append({"inline_data": {"mime_type": mime, "data": data}})
    body = {"contents": [{"parts": parts}]}
    gen_cfg = {}
    if json_mode:
        gen_cfg["responseMimeType"] = "application/json"
    if temperature is not None:
        gen_cfg["temperature"] = temperature
    if gen_cfg:
        body["generationConfig"] = gen_cfg

    headers = {"Content-Type": "application/json", "x-goog-api-key": key}

    deadline = time.monotonic() + budget if budget else None
    for model in _candidate_models():
        url = GEMINI_ENDPOINT.format(model=model)
        for attempt in range(2):
            req_timeout = timeout
            if deadline is not None:
                remaining = deadline - time.monotonic()
                if remaining < 5:
                    return None, None
                req_timeout = (timeout[0], min(timeout[1], remaining))
            try:
                res = requests.post(url, json=body, headers=headers, timeout=req_timeout)
            except requests.RequestException as exc:
                _note(model, None, type(exc).__name__)
                # A slow model can surface as Timeout *or* ConnectionError
                # ("Read timed out" wrapped by urllib3). With a budget, try
                # the next model while time remains; without one, give up.
                logger.warning("Gemini %s request error: %s", model, type(exc).__name__)
                if deadline is None:
                    return None, None
                break
            if res.status_code != 200:
                try:
                    err = res.json().get("error", {}) or {}
                    msg = str(err.get("message", ""))[:160]
                    key = getattr(settings, "GEMINI_API_KEY", "")
                    if key and key in msg:
                        msg = msg.replace(key, "***")
                    _note(model, res.status_code, str(err.get("status", ""))[:40], msg)
                except ValueError:
                    _note(model, res.status_code)
            else:
                _note(model, 200, "OK")
            if res.status_code == 200:
                try:
                    cands = res.json().get("candidates", [])
                    text = cands[0].get("content", {}).get("parts", [{}])[0].get("text", "") if cands else ""
                except (ValueError, IndexError, AttributeError):
                    text = ""
                if text:
                    return text.strip(), model
                break
            if res.status_code in (429, 503) and attempt == 0:
                time.sleep(0.5)
                continue
            logger.warning("Gemini %s returned HTTP %s", model, res.status_code)
            break
    return None, None
