#!/usr/bin/env node
// Regenerates server/src/data/mozilla-tls.json from the Mozilla Server Side TLS
// guidelines. Run with `npm run tls:generate`.
//
// The guideline version is pinned: Mozilla moved the generator UI to
// https://configurator.tlsref.org/ in 2026, while the guideline JSON endpoint
// remains available. Moving to a new version is a deliberate cross-repo change.
//
//   --check   fail if the committed catalog differs from the pinned guideline,
//             or if latest.json has moved past the pinned version

const fs = require('node:fs');
const path = require('node:path');

const GUIDELINE_VERSION = '6.0';
const GUIDELINES_BASE = 'https://ssl-config.mozilla.org/guidelines/';
const OUTPUT = path.resolve(__dirname, '..', 'server', 'src', 'data', 'mozilla-tls.json');
const PROFILES = ['intermediate', 'modern'];

async function fetchJson(name) {
  const response = await fetch(`${GUIDELINES_BASE}${name}.json`);
  if (!response.ok) throw new Error(`GET ${GUIDELINES_BASE}${name}.json -> ${response.status}`);
  return response.json();
}

/** Keeps only the fields the lint uses, in a stable order. */
function buildCatalog(guideline) {
  const profiles = {};
  for (const name of PROFILES) {
    const source = guideline.configurations[name];
    if (!source) throw new Error(`Guideline ${guideline.version} has no "${name}" configuration`);
    profiles[name] = {
      protocols: source.tls_versions,
      ciphers: source.ciphers.openssl,
      ciphersuites: source.ciphersuites,
      curves: source.tls_curves,
      dhParamSize: source.dh_param_size,
      hstsMinAge: source.hsts_min_age,
      ocspStaple: source.ocsp_staple,
      serverPreferredOrder: source.server_preferred_order,
    };
  }
  return { version: formatVersion(guideline.version), source: `${GUIDELINES_BASE}${GUIDELINE_VERSION}.json`, profiles };
}

// The JSON stores the version as a number (6.0 is serialized as 6).
function formatVersion(version) {
  return Number(version).toFixed(1);
}

async function main() {
  const check = process.argv.includes('--check');
  const unknown = process.argv.slice(2).filter((arg) => arg !== '--check');
  if (unknown.length > 0) throw new Error(`Unknown argument: ${unknown.join(' ')}`);

  const catalog = buildCatalog(await fetchJson(GUIDELINE_VERSION));
  if (catalog.version !== GUIDELINE_VERSION) throw new Error(`Expected guideline ${GUIDELINE_VERSION}, got ${catalog.version}`);
  const output = `${JSON.stringify(catalog, null, 2)}\n`;

  if (!check) {
    fs.writeFileSync(OUTPUT, output);
    console.log(`Wrote ${path.relative(process.cwd(), OUTPUT)} (Mozilla guideline ${catalog.version})`);
    return;
  }

  const problems = [];
  if (fs.readFileSync(OUTPUT, 'utf8') !== output) problems.push('the committed catalog differs from the pinned guideline; run npm run tls:generate');
  const latest = formatVersion((await fetchJson('latest')).version);
  if (latest !== GUIDELINE_VERSION) problems.push(`latest.json is guideline ${latest}, the pinned one is ${GUIDELINE_VERSION}; update GUIDELINE_VERSION in both extensions`);
  if (problems.length > 0) {
    for (const problem of problems) console.error(problem);
    process.exitCode = 1;
    return;
  }
  console.log(`TLS catalog matches Mozilla guideline ${GUIDELINE_VERSION}, which is still latest.`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { buildCatalog, formatVersion };
