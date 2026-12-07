const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { parse } = require('yaml');

const SOURCE_COMMIT = 'ffb8ed67677d32a5467914ebf36772b8c8941e8c';
const SOURCE = `https://raw.githubusercontent.com/haproxytech/kubernetes-ingress/${SOURCE_COMMIT}/documentation/doc.yaml`;
const OUTPUT = path.join(__dirname, '..', 'server', 'src', 'data', 'kubernetes-ingress-3.4.json');
const CHECK = process.argv.includes('--check');

const DOCS_ROOT = 'https://www.haproxy.com/documentation/kubernetes-ingress/community/configuration-reference';
const REPLACEMENTS = new Map([
  ['blacklist', 'Use deny-list instead.'],
  ['whitelist', 'Use allow-list instead.'],
]);

async function main() {
  const response = await fetch(SOURCE);
  if (!response.ok) throw new Error(`Failed to download ${SOURCE}: HTTP ${response.status}`);
  const source = await response.text();
  const document = parse(source, { maxAliasCount: 0 });
  const entries = document.annotations.map(toDefinition).sort((left, right) => left.key.localeCompare(right.key));
  const catalog = {
    schemaVersion: 1,
    controllerVersion: String(document.active_version),
    source: SOURCE,
    sourceCommit: SOURCE_COMMIT,
    sourceSha256: crypto.createHash('sha256').update(source).digest('hex'),
    annotations: entries.filter((entry) => entry.scopes.includes('ingress'))
      .map((entry) => ({ ...entry, key: `haproxy.org/${entry.key}` })),
    configMapKeys: entries.filter((entry) => entry.scopes.includes('configmap')),
  };
  const generated = `${JSON.stringify(catalog, null, 2)}\n`;
  if (CHECK) {
    if (!fs.existsSync(OUTPUT) || fs.readFileSync(OUTPUT, 'utf8') !== generated) {
      throw new Error('Kubernetes Ingress catalog is stale. Run npm run ingress:generate.');
    }
    return;
  }
  fs.writeFileSync(OUTPUT, generated);
}

function toDefinition(annotation) {
  const scopes = annotation.applies_to ?? [];
  const replacement = REPLACEMENTS.get(annotation.title);
  return {
    key: annotation.title,
    type: String(annotation.type || 'string').replace(/^\[([^\]]+)]\([^)]+\)$/, '$1'),
    description: (annotation.description ?? []).join(' '),
    default: annotation.default === '' ? null : String(annotation.default),
    values: (annotation.values ?? []).map(String),
    scopes,
    since: String(annotation.version_min),
    removedIn: annotation.version_max ? nextMinor(String(annotation.version_max)) : null,
    deprecated: replacement ?? null,
    docsUrl: `${DOCS_ROOT}/${docsPage(scopes)}/#${annotation.title}`,
  };
}

function docsPage(scopes) {
  if (scopes.includes('ingress')) return 'ingress';
  if (scopes.includes('service')) return 'service';
  return 'configmap';
}

function nextMinor(version) {
  if (version === '3.2') return '3.4';
  const [major, minor] = version.split('.').map(Number);
  return `${major}.${minor + 1}`;
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
