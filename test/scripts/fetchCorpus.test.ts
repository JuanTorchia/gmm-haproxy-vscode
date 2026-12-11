// eslint-disable-next-line @typescript-eslint/no-require-imports
const { fetchWithRetry, githubHeaders, retryDelay } = require('../../scripts/fetch-haproxy-corpus.cjs');

function response(status: number, headers: Record<string, string> = {}): Response {
  return new Response(status === 204 ? null : 'body', { status, headers });
}

describe('fetch-haproxy-corpus', () => {
  it('sends the GitHub token when GITHUB_TOKEN is set', () => {
    expect(githubHeaders({ GITHUB_TOKEN: 'abc' }, { Accept: 'x' })).toEqual({
      Accept: 'x', Authorization: 'Bearer abc',
    });
  });

  it('sends no Authorization header without a token', () => {
    expect(githubHeaders({}, { Accept: 'x' })).toEqual({ Accept: 'x' });
  });

  it('retries a 403 rate limit and returns the later success', async () => {
    const replies = [response(403, { 'x-ratelimit-remaining': '0' }), response(200)];
    const delays: number[] = [];
    const result = await fetchWithRetry('https://api.github.com/x', {}, {
      fetchImpl: () => Promise.resolve(replies.shift()),
      sleep: (ms: number) => { delays.push(ms); return Promise.resolve(); },
    });
    expect(result.status).toBe(200);
    expect(delays).toHaveLength(1);
  });

  it('retries a 429 and gives up with the status after the last attempt', async () => {
    await expect(fetchWithRetry('https://api.github.com/x', {}, {
      fetchImpl: () => Promise.resolve(response(429)),
      sleep: () => Promise.resolve(),
    })).rejects.toThrow('429');
  });

  it('does not retry a plain 403 or a 404', async () => {
    for (const status of [403, 404]) {
      let calls = 0;
      const result = await fetchWithRetry('https://api.github.com/x', {}, {
        fetchImpl: () => { calls++; return Promise.resolve(response(status)); },
        sleep: () => Promise.resolve(),
      });
      expect(result.status).toBe(status);
      expect(calls).toBe(1);
    }
  });

  it('waits for Retry-After, then the rate-limit reset, then backs off exponentially', () => {
    const now = 1_000_000;
    expect(retryDelay(response(429, { 'retry-after': '7' }), 0, now)).toBe(7000);
    expect(retryDelay(response(403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1010' }), 0, now)).toBe(10_000);
    expect(retryDelay(response(500), 0, now)).toBeLessThan(retryDelay(response(500), 2, now));
    expect(retryDelay(response(429, { 'retry-after': '99999' }), 0, now)).toBe(60_000);
  });
});
