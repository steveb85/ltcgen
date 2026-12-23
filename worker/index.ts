/**
 * Edge gate for the LTCgen static site.
 *
 * The app itself is fully static and generates WAV files in the browser; this
 * Worker adds a per-client rate limit plus a few baseline security headers
 * before delegating to the static assets binding.
 *
 * Rate limits are enforced with the native Workers Rate Limiting binding
 * (`RATE_LIMITER`, configured in wrangler.jsonc). Limits are approximate and
 * counted per Cloudflare location, which is appropriate for an abuse guard.
 */

export interface RateLimiterBinding {
  limit(options: { key: string; delta?: number }): Promise<{ success: boolean }>;
}

export interface AssetFetcherBinding {
  fetch(request: Request): Promise<Response>;
}

export interface Env {
  RATE_LIMITER: RateLimiterBinding;
  ASSETS: AssetFetcherBinding;
}

/** Seconds a client should wait after receiving a 429. Matches the binding period. */
export const RATE_LIMIT_RETRY_AFTER_SECONDS = 60;

/** Rate limit bucket key: the client IP when present, otherwise a shared local bucket. */
export function rateLimitKey(request: Request): string {
  const ip = request.headers.get('CF-Connecting-IP')?.trim();
  return ip ? `ip:${ip}` : 'ip:unknown';
}

/** Apply baseline security headers to an asset response. */
export function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('X-Frame-Options', 'DENY');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/** Build the 429 response returned when the client exceeds the rate limit. */
export function tooManyRequests(): Response {
  return new Response('Too Many Requests: slow down and try again in a minute.\n', {
    status: 429,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Retry-After': String(RATE_LIMIT_RETRY_AFTER_SECONDS),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { success } = await env.RATE_LIMITER.limit({ key: rateLimitKey(request) });
    if (!success) return tooManyRequests();

    const response = await env.ASSETS.fetch(request);
    return withSecurityHeaders(response);
  },
};
