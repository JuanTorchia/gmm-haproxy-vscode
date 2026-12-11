const fs = require('node:fs/promises');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const CACHE = path.join(ROOT, '.cache', 'haproxy-corpus');
const MANIFEST = path.join(ROOT, 'test', 'corpus', 'sources.json');
const INDEX = path.join(CACHE, 'index.json');
const CONCURRENCY = 8;
const RETRIES = 4;
const MAX_DELAY_MS = 60_000;

/** Adds the GitHub token when present: anonymous API calls share a 60-requests-per-hour budget. */
function githubHeaders(env, headers) {
  return env.GITHUB_TOKEN ? { ...headers, Authorization: `Bearer ${env.GITHUB_TOKEN}` } : headers;
}

function isRateLimited(response) {
  if (response.status === 429) return true;
  return response.status === 403
    && (response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after'));
}

function isRetryable(response) {
  return response.status >= 500 || isRateLimited(response);
}

/** Honours Retry-After, then the rate-limit reset time, then exponential backoff; capped. */
function retryDelay(response, attempt, now = Date.now()) {
  const retryAfter = Number(response?.headers.get('retry-after'));
  const reset = Number(response?.headers.get('x-ratelimit-reset'));
  let delay = 1000 * 2 ** attempt;
  if (retryAfter > 0) delay = retryAfter * 1000;
  else if (response && isRateLimited(response) && reset > 0) delay = Math.max(reset * 1000 - now, delay);
  return Math.min(delay, MAX_DELAY_MS);
}

async function fetchWithRetry(url, headers, { fetchImpl = fetch, sleep = defaultSleep } = {}) {
  let lastError;
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    let response;
    try {
      response = await fetchImpl(url, { headers });
      if (!isRetryable(response)) return response;
      lastError = new Error(`${response.status} ${response.statusText} for ${url}`);
    } catch (error) {
      lastError = error;
    }
    if (attempt < RETRIES - 1) await sleep(retryDelay(response, attempt));
  }
  throw lastError;
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJson(url) {
  const response = await fetchWithRetry(url, githubHeaders(process.env, {
    Accept: 'application/vnd.github+json', 'User-Agent': 'gmm-haproxy-vscode-corpus',
  }));
  if (!response.ok) throw new Error(`Failed to fetch ${url}: ${response.status} ${response.statusText}`);
  return response.json();
}

async function fetchText(url) {
  const response = await fetchWithRetry(url, githubHeaders(process.env, { 'User-Agent': 'gmm-haproxy-vscode-corpus' }));
  if (!response.ok) throw new Error(`Failed to fetch ${url}: ${response.status} ${response.statusText}`);
  return response.text();
}

async function sourceEntries(source) {
  const treeUrl = `https://api.github.com/repos/${source.repository}/git/trees/${source.revision}?recursive=1`;
  const tree = await fetchJson(treeUrl);
  if (tree.truncated) throw new Error(`GitHub returned a truncated tree for ${source.repository}`);
  const include = new RegExp(source.include);
  const excluded = new Set(source.exclude ?? []);
  return tree.tree
    .filter((entry) => entry.type === 'blob' && include.test(entry.path) && !excluded.has(entry.path))
    .sort((left, right) => left.path.localeCompare(right.path))
    .slice(0, source.limit)
    .map((entry) => ({ ...source, path: entry.path }));
}

/**
 * Configurations embedded in a varnishtest file (`haproxy h1 -conf { ... }`),
 * skipping those the test expects HAProxy to reject (`-conf-BAD`).
 */
function vtcConfigs(text) {
  const lines = text.split('\n');
  const configs = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*haproxy\s+\S+.*-conf(?:-OK)?\s*\{\s*$/.test(lines[i])) continue;
    const body = [];
    let depth = 1;
    for (i++; i < lines.length; i++) {
      for (const char of lines[i]) depth += char === '{' ? 1 : char === '}' ? -1 : 0;
      if (depth <= 0) break;
      body.push(lines[i]);
    }
    configs.push(body.join('\n'));
  }
  return configs;
}

/** Downloads one corpus file; a reg-test yields one cached config per embedded configuration. */
async function download(entry) {
  const relative = path.join(entry.repository.replace('/', '__'), entry.path);
  const rawUrl = `https://raw.githubusercontent.com/${entry.repository}/${entry.revision}/${entry.path}`;
  const fetched = await fetchText(rawUrl);
  const texts = entry.kind === 'vtc' ? vtcConfigs(fetched) : [fetched];
  return Promise.all(texts.map((text, n) => save(entry, texts.length > 1 ? `${relative}.${n + 1}.cfg` : relative, text)));
}

async function save(entry, relative, text) {
  const destination = path.join(CACHE, 'files', relative);
  await fs.mkdir(path.dirname(destination), { recursive: true });
  await fs.writeFile(destination, text);
  return {
    kind: entry.kind,
    license: entry.license,
    repository: entry.repository,
    revision: entry.revision,
    path: entry.path,
    ...(entry.version ? { version: entry.version } : {}),
    knownInvalid: (entry.knownInvalid ?? []).includes(entry.path),
    sourceUrl: `https://github.com/${entry.repository}/blob/${entry.revision}/${entry.path}`,
    file: path.relative(CACHE, destination),
  };
}

async function parallelMap(entries, worker) {
  const results = new Array(entries.length);
  let next = 0;
  async function consume() {
    while (next < entries.length) {
      const index = next++;
      results[index] = await worker(entries[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, entries.length) }, consume));
  return results;
}

async function main() {
  const manifest = JSON.parse(await fs.readFile(MANIFEST, 'utf8'));
  const groups = await Promise.all(manifest.sources.map(sourceEntries));
  const entries = groups.flat();
  const pinned = entries.filter((entry) => entry.kind !== 'vtc').length;
  if (pinned < 50 || pinned > 200) {
    throw new Error(`Expected 50-200 corpus files, found ${pinned}`);
  }
  await fs.rm(CACHE, { recursive: true, force: true });
  await fs.mkdir(CACHE, { recursive: true });
  const downloaded = (await parallelMap(entries, download)).flat();
  await fs.writeFile(INDEX, `${JSON.stringify(downloaded, null, 2)}\n`);
  const count = (kind) => downloaded.filter((entry) => entry.kind === kind).length;
  console.log(
    `Fetched ${count('haproxy')} HAProxy configs, ${count('vtc')} HAProxy reg-tests and ${count('kubernetes')} Kubernetes manifests.`
  );
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}

module.exports = { fetchWithRetry, githubHeaders, retryDelay };
