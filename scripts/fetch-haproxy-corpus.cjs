const fs = require('node:fs/promises');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const CACHE = path.join(ROOT, '.cache', 'haproxy-corpus');
const MANIFEST = path.join(ROOT, 'test', 'corpus', 'sources.json');
const INDEX = path.join(CACHE, 'index.json');
const CONCURRENCY = 8;
const RETRIES = 3;

async function fetchWithRetry(url, headers) {
  let lastError;
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    try {
      const response = await fetch(url, { headers });
      if (response.ok || (response.status < 500 && response.status !== 429)) return response;
      lastError = new Error(`${response.status} ${response.statusText}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
  }
  throw lastError;
}

async function fetchJson(url) {
  const response = await fetchWithRetry(url, {
    Accept: 'application/vnd.github+json', 'User-Agent': 'gmm-haproxy-vscode-corpus',
  });
  if (!response.ok) throw new Error(`Failed to fetch ${url}: ${response.status} ${response.statusText}`);
  return response.json();
}

async function fetchText(url) {
  const response = await fetchWithRetry(url, { 'User-Agent': 'gmm-haproxy-vscode-corpus' });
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

async function download(entry) {
  const relative = path.join(entry.repository.replace('/', '__'), entry.path);
  const destination = path.join(CACHE, 'files', relative);
  const rawUrl = `https://raw.githubusercontent.com/${entry.repository}/${entry.revision}/${entry.path}`;
  const text = await fetchText(rawUrl);
  await fs.mkdir(path.dirname(destination), { recursive: true });
  await fs.writeFile(destination, text);
  return {
    kind: entry.kind,
    license: entry.license,
    repository: entry.repository,
    revision: entry.revision,
    path: entry.path,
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
  if (entries.length < 50 || entries.length > 200) {
    throw new Error(`Expected 50-200 corpus files, found ${entries.length}`);
  }
  await fs.rm(CACHE, { recursive: true, force: true });
  await fs.mkdir(CACHE, { recursive: true });
  const downloaded = await parallelMap(entries, download);
  await fs.writeFile(INDEX, `${JSON.stringify(downloaded, null, 2)}\n`);
  const configs = downloaded.filter((entry) => entry.kind === 'haproxy').length;
  console.log(`Fetched ${configs} HAProxy configs and ${downloaded.length - configs} Kubernetes manifests.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
