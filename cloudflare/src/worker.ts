/**
 * Runs only for /api/* (see run_worker_first in wrangler.jsonc): forwards the request to API
 * Gateway and returns the answer. The browser keeps calling same-origin /api, so there is no
 * CORS and the frontend needs no API address. Cognito checks the Authorization header at
 * API Gateway, exactly as before.
 */
export interface Env {
  ASSETS: Fetcher;
  /** API Gateway stage URL, e.g. https://abc123.execute-api.ap-south-1.amazonaws.com/prod/ */
  API_ORIGIN: string;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    if (!env.API_ORIGIN) return new Response('API_ORIGIN is not set', { status: 500 });

    const target = env.API_ORIGIN.replace(/\/+$/, '') + url.pathname + url.search;
    const upstream = await fetch(new Request(target, request), { cf: { cacheTtl: 0, cacheEverything: false } });

    const res = new Response(upstream.body, upstream);
    res.headers.set('Cache-Control', 'no-store');
    res.headers.set('X-Content-Type-Options', 'nosniff');
    res.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    return res;
  },
} satisfies ExportedHandler<Env>;
