import { it } from '@jest/globals';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { validateInvocation, validateRegistry } = require('../../scripts/validate-release-channel.cjs');

const identity = { id: 'gmm.gmm-haproxy-vscode', version: '0.16.0' };
const base = {
  channel: 'pre-release',
  trigger: 'manual',
  ref: 'refs/heads/main',
  requestedVersion: '0.16.0',
  confirmation: 'publish 0.16.0 as pre-release',
  packageVersion: '0.16.0',
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('release channel guard', () => {
  it('accepts an explicit pre-release invocation from main', () => {
    expect(() => validateInvocation(base)).not.toThrow();
  });

  it.each([
    ['stable', 'manual', 'refs/heads/main'],
    ['pre-release', 'tag', 'refs/tags/v0.16.0'],
    ['pre-release', 'manual', 'refs/heads/feature'],
  ])('rejects channel %s with trigger %s and ref %s', (channel, trigger, ref) => {
    expect(() => validateInvocation({ ...base, channel, trigger, ref })).toThrow('Release channel validation failed');
  });

  it('requires the manifest version and exact confirmation for pre-releases', () => {
    expect(() => validateInvocation({ ...base, requestedVersion: '0.16.1' })).toThrow('does not match');
    expect(() => validateInvocation({ ...base, confirmation: 'yes' })).toThrow('must be exactly');
    expect(() => validateInvocation({ ...base, packageVersion: '0.16.0-beta.1' })).toThrow('major.minor.patch');
  });

  it('accepts a stable tag only when it matches package.json', () => {
    const stable = {
      channel: 'stable', trigger: 'tag', ref: 'refs/tags/v0.16.0',
      requestedVersion: '', confirmation: '', packageVersion: '0.16.0',
    };
    expect(() => validateInvocation(stable)).not.toThrow();
    expect(() => validateInvocation({ ...stable, ref: 'refs/tags/v0.16.1' })).toThrow('requires tag v0.16.0');
  });

  it('rejects a Marketplace version that already exists as stable', async () => {
    const fetchImpl = () => Promise.resolve(jsonResponse({ results: [{ extensions: [{ versions: [{
      version: '0.16.0', properties: [],
    }] }] }] }));
    await expect(validateRegistry({ registry: 'marketplace', channel: 'pre-release', identity }, fetchImpl))
      .rejects.toThrow('stable channel');
  });

  it('requires a fresh Marketplace pre-release to be newer than stable', async () => {
    const fetchImpl = () => Promise.resolve(jsonResponse({ results: [{ extensions: [{ versions: [{
      version: '0.16.1', properties: [],
    }] }] }] }));
    await expect(validateRegistry({ registry: 'marketplace', channel: 'pre-release', identity }, fetchImpl))
      .rejects.toThrow('newer than stable 0.16.1');
  });

  it('allows an idempotent Open VSX pre-release rerun', async () => {
    const fetchImpl = () => Promise.resolve(jsonResponse({ version: '0.16.0', preRelease: true }));
    await expect(validateRegistry({ registry: 'open-vsx', channel: 'pre-release', identity }, fetchImpl))
      .resolves.toContain('idempotent');
  });

  it('checks the Open VSX stable alias before a fresh pre-release', async () => {
    const fetchImpl = (url: string) => Promise.resolve(url.endsWith('/0.16.0')
      ? jsonResponse({}, 404)
      : jsonResponse({ version: '0.15.5', preRelease: false }));
    await expect(validateRegistry({ registry: 'open-vsx', channel: 'pre-release', identity }, fetchImpl))
      .resolves.toContain('available');
  });
});
