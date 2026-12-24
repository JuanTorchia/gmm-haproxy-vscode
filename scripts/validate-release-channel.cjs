#!/usr/bin/env node

const fs = require('node:fs');
const path = require('node:path');

const CHANNEL_STABLE = 'stable';
const CHANNEL_PRE_RELEASE = 'pre-release';
const TRIGGER_TAG = 'tag';
const TRIGGER_BACKFILL = 'stable-backfill';
const TRIGGER_MANUAL = 'manual';
const REGISTRY_MARKETPLACE = 'marketplace';
const REGISTRY_OPEN_VSX = 'open-vsx';
const VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const PRE_RELEASE_PROPERTY = 'Microsoft.VisualStudio.Code.PreRelease';
const MARKETPLACE_QUERY_URL =
  'https://marketplace.visualstudio.com/_apis/public/gallery/extensionquery?api-version=7.2-preview.1';
// Files, categories, version properties, asset URIs, statistics and every version. Adding 512 (latest version
// only) would hide the stable releases behind the newest pre-release.
const MARKETPLACE_QUERY_FLAGS = 438;
const OPEN_VSX_API = 'https://open-vsx.org/api';

function fail(message) {
  throw new Error(`Release channel validation failed: ${message}`);
}

function packageIdentity(repoRoot) {
  const manifestPath = path.join(repoRoot, 'package.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  return { id: `${manifest.publisher}.${manifest.name}`, version: manifest.version };
}

function requireReleaseVersion(version) {
  if (!VERSION_PATTERN.test(version)) {
    fail(`package version "${version}" must be exactly major.minor.patch (no SemVer suffix)`);
  }
}

function validateStable({ trigger, ref, requestedVersion, confirmation, packageVersion }) {
  const expectedRef = `v${packageVersion}`;
  const validTag = ref === expectedRef || ref === `refs/tags/${expectedRef}`;
  if (![TRIGGER_TAG, TRIGGER_BACKFILL].includes(trigger)) fail(`stable channel cannot use trigger "${trigger}"`);
  if (!validTag) fail(`stable publication requires tag ${expectedRef}; received "${ref}"`);
  if (requestedVersion) fail('stable publication does not accept a manually requested version');
  if (confirmation) fail('stable publication does not accept a pre-release confirmation');
}

function validatePreRelease({ trigger, ref, requestedVersion, confirmation, packageVersion }) {
  if (trigger !== TRIGGER_MANUAL) fail('pre-release publication must use workflow_dispatch');
  if (ref !== 'refs/heads/main') fail(`pre-release publication must run from refs/heads/main; received "${ref}"`);
  if (requestedVersion !== packageVersion) {
    fail(`requested version "${requestedVersion}" does not match package.json version "${packageVersion}"`);
  }
  const expected = `publish ${packageVersion} as pre-release`;
  if (confirmation !== expected) fail(`confirmation must be exactly "${expected}"`);
}

/**
 * Validates that a workflow invocation can only reach its intended release channel.
 * @param {object} input Release workflow context.
 * @returns {void}
 */
function validateInvocation(input) {
  requireReleaseVersion(input.packageVersion);
  if (input.channel === CHANNEL_STABLE) return validateStable(input);
  if (input.channel === CHANNEL_PRE_RELEASE) return validatePreRelease(input);
  fail(`unknown channel "${input.channel}"`);
}

function marketplaceRequest(extensionId) {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json;api-version=7.2-preview.1' },
    body: JSON.stringify({
      filters: [{ criteria: [{ filterType: 7, value: extensionId }] }],
      flags: MARKETPLACE_QUERY_FLAGS,
    }),
  };
}

function marketplaceEntries(payload) {
  return payload.results?.[0]?.extensions?.[0]?.versions ?? [];
}

function isMarketplacePreRelease(entry) {
  return entry.properties?.some((property) =>
    property.key === PRE_RELEASE_PROPERTY && property.value === 'true') ?? false;
}

function versionParts(version) {
  return version.split('.').map(Number);
}

function compareVersions(left, right) {
  const leftParts = versionParts(left);
  const rightParts = versionParts(right);
  for (let index = 0; index < leftParts.length; index++) {
    if (leftParts[index] !== rightParts[index]) return leftParts[index] - rightParts[index];
  }
  return 0;
}

function highestStableMarketplaceVersion(entries) {
  return entries
    .filter((entry) => VERSION_PATTERN.test(entry.version) && !isMarketplacePreRelease(entry))
    .map((entry) => entry.version)
    .sort(compareVersions)
    .at(-1);
}

async function marketplaceState(identity, fetchImpl) {
  const response = await fetchImpl(MARKETPLACE_QUERY_URL, marketplaceRequest(identity.id));
  if (!response.ok) fail(`Marketplace query returned HTTP ${response.status}`);
  const entries = marketplaceEntries(await response.json());
  const matching = entries.filter((entry) => entry.version === identity.version);
  const channels = new Set(matching.map((entry) => isMarketplacePreRelease(entry)));
  if (channels.size > 1) return { existing: 'mixed' };
  const existing = channels.size === 0 ? undefined : channels.has(true) ? CHANNEL_PRE_RELEASE : CHANNEL_STABLE;
  return { existing, latestStable: highestStableMarketplaceVersion(entries) };
}

async function openVsxJson(url, fetchImpl, allowMissing = false) {
  const response = await fetchImpl(url);
  if (allowMissing && response.status === 404) return undefined;
  if (!response.ok) fail(`Open VSX query returned HTTP ${response.status}`);
  return response.json();
}

async function openVsxState(identity, fetchImpl) {
  const slug = identity.id.replace('.', '/');
  const exact = await openVsxJson(`${OPEN_VSX_API}/${slug}/${identity.version}`, fetchImpl, true);
  if (exact) return { existing: exact.preRelease ? CHANNEL_PRE_RELEASE : CHANNEL_STABLE };
  const latest = await openVsxJson(`${OPEN_VSX_API}/${slug}/latest`, fetchImpl);
  return { existing: undefined, latestStable: await highestStableOpenVsxVersion(slug, latest, fetchImpl) };
}

/** The `latest` alias follows the newest version of any channel, so step back past the pre-releases. */
async function highestStableOpenVsxVersion(slug, latest, fetchImpl) {
  if (!latest.preRelease) return latest.version;
  const versions = Object.keys(latest.allVersions ?? {}).filter((version) => VERSION_PATTERN.test(version));
  for (const version of versions.sort(compareVersions).reverse()) {
    const entry = await openVsxJson(`${OPEN_VSX_API}/${slug}/${version}`, fetchImpl);
    if (!entry.preRelease) return entry.version;
  }
  return undefined;
}

function validateRegistryState(channel, version, state, registry) {
  if (state.existing && state.existing !== channel) {
    fail(`${registry} already has ${version} on the ${state.existing} channel`);
  }
  if (state.existing === channel) return `${registry} already has ${version} on ${channel}; rerun is idempotent`;
  if (channel === CHANNEL_PRE_RELEASE && !state.latestStable) fail(`${registry} lists no stable version to compare ${version} with`);
  if (channel === CHANNEL_PRE_RELEASE && compareVersions(version, state.latestStable) <= 0) {
    fail(`${registry} pre-release ${version} must be newer than stable ${state.latestStable}`);
  }
  return `${registry} version ${version} is available for ${channel}`;
}

/**
 * Checks the requested channel against the version already present in a public registry.
 * @param {object} input Registry, channel and package identity.
 * @param {typeof fetch} fetchImpl HTTP implementation, injectable for tests.
 * @returns {Promise<string>} Human-readable validation result.
 */
async function validateRegistry(input, fetchImpl = fetch) {
  let state;
  if (input.registry === REGISTRY_MARKETPLACE) state = await marketplaceState(input.identity, fetchImpl);
  else if (input.registry === REGISTRY_OPEN_VSX) state = await openVsxState(input.identity, fetchImpl);
  else fail(`unknown registry "${input.registry}"`);
  return validateRegistryState(input.channel, input.identity.version, state, input.registry);
}

function workflowInput(env, identity) {
  return {
    channel: env.RELEASE_CHANNEL ?? '',
    trigger: env.RELEASE_TRIGGER ?? '',
    ref: env.RELEASE_REF ?? '',
    requestedVersion: env.RELEASE_VERSION ?? '',
    confirmation: env.RELEASE_CONFIRMATION ?? '',
    packageVersion: identity.version,
  };
}

async function main() {
  const repoRoot = path.resolve(__dirname, '..');
  const identity = packageIdentity(repoRoot);
  const input = workflowInput(process.env, identity);
  validateInvocation(input);
  console.log(`Local release guard passed for ${identity.id} ${identity.version} (${input.channel}).`);
  if (process.env.RELEASE_REGISTRY) {
    console.log(await validateRegistry({ registry: process.env.RELEASE_REGISTRY, channel: input.channel, identity }));
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}

module.exports = { validateInvocation, validateRegistry };
