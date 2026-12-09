// KrishiMitra Gemini relay (Cloudflare Worker).
//
// Google's Gemini API refused calls from the Render server with
// "User location is not supported for the API use". This Worker forwards the
// backend's Gemini requests from Cloudflare instead. It only relays
// POST /v1beta/models/<model>:generateContent, and only for callers that
// send the shared X-Proxy-Token, so it can't be used as an open proxy.
//
// Worker secret: PROXY_TOKEN (any long random string; the same value goes
// into GEMINI_PROXY_TOKEN on Render). The Gemini key itself is never stored
// here: the backend sends it in the x-goog-api-key header on each call.

const GOOGLE = "https://generativelanguage.googleapis.com";
const PATH = /^\/v1beta\/models\/[A-Za-z0-9.\-]+:generateContent$/;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== "POST" || !PATH.test(url.pathname)) {
      return new Response("Not found", { status: 404 });
    }
    const token = request.headers.get("X-Proxy-Token") || "";
    if (!env.PROXY_TOKEN || token !== env.PROXY_TOKEN) {
      return new Response("Forbidden", { status: 403 });
    }
    const key = request.headers.get("x-goog-api-key");
    if (!key) {
      return new Response("Missing API key", { status: 400 });
    }
    const upstream = await fetch(GOOGLE + url.pathname, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: await request.arrayBuffer(),
    });
    // Pass Google's answer (or error) straight back.
    return new Response(upstream.body, {
      status: upstream.status,
      headers: { "Content-Type": upstream.headers.get("Content-Type") || "application/json" },
    });
  },
};
