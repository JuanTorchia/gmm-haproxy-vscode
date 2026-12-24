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

  describe('when the newest version is already a pre-release', () => {
    const published = [{ version: '0.15.7', preRelease: true }, { version: '0.15.6', preRelease: true },
      { version: '0.15.5', preRelease: false }];
    const openVsx = (url: string): Promise<Response> => {
      const requested = url.split('/').pop();
      const entry = requested === 'latest' ? published[0] : published.find((p) => p.version === requested);
      const allVersions = Object.fromEntries(['latest', ...published.map((p) => p.version)].map((v) => [v, v]));
      return Promise.resolve(entry ? jsonResponse({ ...entry, allVersions }) : jsonResponse({}, 404));
    };
    const marketplace = (_: string, request: { body: string }): Promise<Response> => {
      const { flags } = JSON.parse(request.body) as { flags: number };
      const versions = published.map(({ version, preRelease }) => ({
        version, properties: preRelease ? [{ key: 'Microsoft.VisualStudio.Code.PreRelease', value: 'true' }] : [],
      }));
      const latestOnly = (flags & 512) !== 0;
      return Promise.resolve(jsonResponse({ results: [{ extensions: [{ versions: latestOnly ? versions.slice(0, 1) : versions }] }] }));
    };

    it.each([['open-vsx', openVsx], ['marketplace', marketplace]])('compares with the last stable of %s', async (registry, fetchImpl) => {
      const check = (version: string, channel = 'pre-release'): Promise<string> =>
        validateRegistry({ registry, channel, identity: { ...identity, version } }, fetchImpl) as Promise<string>;
      await expect(check('0.15.8')).resolves.toContain('available');
      await expect(check('0.15.4')).rejects.toThrow('newer than stable 0.15.5');
      await expect(check('0.15.5')).rejects.toThrow('stable channel');
      await expect(check('0.15.6', 'stable')).rejects.toThrow('pre-release channel');
    });
  });
});
