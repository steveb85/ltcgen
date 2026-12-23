import { describe, expect, it, vi } from 'vitest';
import worker, {
  RATE_LIMIT_RETRY_AFTER_SECONDS,
  rateLimitKey,
  tooManyRequests,
  withSecurityHeaders,
  type Env,
} from './index.js';

function makeEnv(options: { allowed?: boolean } = {}) {
  const limit = vi.fn(async () => ({ success: options.allowed ?? true }));
  const assetResponse = new Response('<!doctype html><title>LTCgen</title>', {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=0' },
  });
  const fetchAsset = vi.fn(async () => assetResponse.clone());
  const env: Env = {
    RATE_LIMITER: { limit },
    ASSETS: { fetch: fetchAsset },
  };
  return { env, limit, fetchAsset };
}

describe('rateLimitKey', () => {
  it('uses the CF-Connecting-IP header when present', () => {
    const request = new Request('https://ltcgen.example/', {
      headers: { 'CF-Connecting-IP': '203.0.113.7' },
    });
    expect(rateLimitKey(request)).toBe('ip:203.0.113.7');
  });

  it('trims whitespace around the IP', () => {
    const request = new Request('https://ltcgen.example/', {
      headers: { 'CF-Connecting-IP': '  198.51.100.20 ' },
    });
    expect(rateLimitKey(request)).toBe('ip:198.51.100.20');
  });

  it('falls back to a shared bucket when no IP header is available', () => {
    expect(rateLimitKey(new Request('https://ltcgen.example/'))).toBe('ip:unknown');
    const empty = new Request('https://ltcgen.example/', { headers: { 'CF-Connecting-IP': '   ' } });
    expect(rateLimitKey(empty)).toBe('ip:unknown');
  });
});

describe('withSecurityHeaders', () => {
  it('adds security headers while keeping the original status and headers', () => {
    const original = new Response('ok', {
      status: 201,
      statusText: 'Created',
      headers: { 'Content-Type': 'text/plain', 'X-Custom': 'yes' },
    });
    const result = withSecurityHeaders(original);
    expect(result.status).toBe(201);
    expect(result.statusText).toBe('Created');
    expect(result.headers.get('Content-Type')).toBe('text/plain');
    expect(result.headers.get('X-Custom')).toBe('yes');
    expect(result.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(result.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(result.headers.get('X-Frame-Options')).toBe('DENY');
  });

  it('works for bodyless responses', async () => {
    const result = withSecurityHeaders(new Response(null, { status: 304 }));
    expect(result.status).toBe(304);
    expect(result.body).toBeNull();
    expect(result.headers.get('X-Content-Type-Options')).toBe('nosniff');
  });
});

describe('tooManyRequests', () => {
  it('returns a 429 with Retry-After and no-store caching', async () => {
    const response = tooManyRequests();
    expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toBe(String(RATE_LIMIT_RETRY_AFTER_SECONDS));
    expect(RATE_LIMIT_RETRY_AFTER_SECONDS).toBe(60);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('Content-Type')).toBe('text/plain; charset=utf-8');
    expect(await response.text()).toContain('Too Many Requests');
  });
});

describe('worker fetch handler', () => {
  it('rate limits per client IP and serves the asset when allowed', async () => {
    const { env, limit, fetchAsset } = makeEnv();
    const request = new Request('https://ltcgen.example/', {
      headers: { 'CF-Connecting-IP': '203.0.113.7' },
    });
    const response = await worker.fetch(request, env);
    expect(limit).toHaveBeenCalledTimes(1);
    expect(limit).toHaveBeenCalledWith({ key: 'ip:203.0.113.7' });
    expect(fetchAsset).toHaveBeenCalledWith(request);
    expect(response.status).toBe(200);
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=0');
    expect(await response.text()).toContain('LTCgen');
  });

  it('returns 429 and never touches assets when the rate limiter rejects', async () => {
    const { env, limit, fetchAsset } = makeEnv({ allowed: false });
    const request = new Request('https://ltcgen.example/app.js', {
      headers: { 'CF-Connecting-IP': '203.0.113.9' },
    });
    const response = await worker.fetch(request, env);
    expect(limit).toHaveBeenCalledWith({ key: 'ip:203.0.113.9' });
    expect(fetchAsset).not.toHaveBeenCalled();
    expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toBe('60');
  });

  it('shares one limiter bucket for requests without an IP header', async () => {
    const { env, limit, fetchAsset } = makeEnv();
    await worker.fetch(new Request('https://ltcgen.example/'), env);
    await worker.fetch(new Request('https://ltcgen.example/other'), env);
    expect(limit).toHaveBeenNthCalledWith(1, { key: 'ip:unknown' });
    expect(limit).toHaveBeenNthCalledWith(2, { key: 'ip:unknown' });
    expect(fetchAsset).toHaveBeenCalledTimes(2);
  });
});
