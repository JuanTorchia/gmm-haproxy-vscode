import { it } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';
import { DEFAULT_TLS_LINT, TlsLintSettings, tlsLint } from '../../../server/src/validation/tls/tlsLint';
import { ValidationProvider } from '../../../server/src/validation/validator';
import { VersionRegistry } from '../../../server/src/registry/versionRegistry';
import { TLS_RULE_IDS } from '../../../server/src/validation/tls/tlsDiagnostics';
import { dhPrimeBits } from '../../../server/src/validation/tls/dhparamRule';
import { Diagnostic, DiagnosticSeverity } from '../../__mocks__/vscode-languageserver';
import { parseLines } from '../lintHelpers';

const MODERN: TlsLintSettings = { ...DEFAULT_TLS_LINT, profile: 'modern' };

function lint(settings: TlsLintSettings, ...lines: string[]): Diagnostic[] {
  return tlsLint(parseLines(...lines), settings) as Diagnostic[];
}

function codes(diags: readonly Diagnostic[]): string[] {
  return diags.map((d) => String(d.code));
}

function withCode(diags: readonly Diagnostic[], code: string): Diagnostic[] {
  return diags.filter((d) => d.code === code);
}

/** A listener that satisfies every intermediate rule except the one a test breaks. */
const GOOD_GLOBAL = ['global', '    ssl-default-bind-options prefer-client-ciphers no-tls-tickets'];
const HTTPS_FRONTEND = [
  'frontend fe',
  '    mode http',
  '    bind :443 ssl crt /etc/haproxy/site.pem',
  '    http-response set-header Strict-Transport-Security "max-age=63072000"',
];

describe('Mozilla generator fixtures', () => {
  const registry = new VersionRegistry();
  const cases: [string, TlsLintSettings][] = [
    ['haproxy-intermediate.cfg', DEFAULT_TLS_LINT],
    ['haproxy-intermediate-2.1.cfg', DEFAULT_TLS_LINT],
    ['haproxy-modern.cfg', MODERN],
  ];
  for (const [file, settings] of cases) {
    it(`${file} produces no TLS diagnostics under its own profile`, () => {
      const text = fs.readFileSync(path.join(__dirname, '..', '..', 'fixtures', 'mozilla', file), 'utf8');
      const diags = new ValidationProvider(registry, '3.2', { tls: settings }).validate(parseLines(text)) as Diagnostic[];
      expect(diags.filter((d) => TLS_RULE_IDS.includes(d.code as never))).toEqual([]);
    });
  }

  it('the intermediate fixture is not modern', () => {
    const text = fs.readFileSync(path.join(__dirname, '..', '..', 'fixtures', 'mozilla', 'haproxy-intermediate.cfg'), 'utf8');
    expect(codes(tlsLint(parseLines(text), MODERN) as Diagnostic[])).toContain('tls-protocol-not-in-profile');
  });
});

describe('tls-weak-protocol / tls-protocol-not-in-profile', () => {
  it('warns on ssl-min-ver TLSv1.0 with a fix to the profile minimum', () => {
    const diags = withCode(lint(DEFAULT_TLS_LINT, 'global', '    ssl-default-bind-options ssl-min-ver TLSv1.0'), 'tls-weak-protocol');
    expect(diags).toHaveLength(1);
    expect(diags[0]?.severity).toBe(DiagnosticSeverity.Warning);
    expect(diags[0]?.range.start).toEqual({ line: 1, character: 41 });
    expect(diags[0]?.data).toEqual({ title: 'Use the Mozilla intermediate minimum (TLSv1.2)', newText: 'TLSv1.2' });
  });

  it('warns on force-tlsv11 on a bind line and replaces it with ssl-min-ver', () => {
    const diags = withCode(lint(DEFAULT_TLS_LINT, ...GOOD_GLOBAL, 'frontend fe', '    bind :443 ssl crt a.pem force-tlsv11'), 'tls-weak-protocol');
    expect(diags).toHaveLength(1);
    expect(diags[0]?.message).toContain('TLSv1.1 is enabled');
    expect((diags[0]?.data as { newText: string }).newText).toBe('ssl-min-ver TLSv1.2');
  });

  it('checks server lines too', () => {
    expect(codes(lint(DEFAULT_TLS_LINT, 'backend be', '    server s1 10.0.0.1:443 ssl ssl-min-ver SSLv3'))).toContain('tls-weak-protocol');
  });

  it('accepts HAProxy defaults (TLSv1.2+) under intermediate', () => {
    expect(withCode(lint(DEFAULT_TLS_LINT, ...GOOD_GLOBAL, ...HTTPS_FRONTEND), 'tls-protocol-not-in-profile')).toEqual([]);
  });

  it('reports the TLSv1.2 default under modern once, on the global options', () => {
    const diags = withCode(lint(MODERN, ...GOOD_GLOBAL, ...HTTPS_FRONTEND, '    bind :8443 ssl crt b.pem'), 'tls-protocol-not-in-profile');
    expect(diags).toHaveLength(1);
    expect(diags[0]?.severity).toBe(DiagnosticSeverity.Information);
    expect(diags[0]?.message).toContain('by default');
    expect((diags[0]?.data as { newText: string }).newText).toBe('ssl-default-bind-options ssl-min-ver TLSv1.3');
  });

  it('reports each listener under modern when there are no global options', () => {
    const diags = withCode(lint(MODERN, 'frontend fe', '    bind :443 ssl crt a.pem', '    bind :8443 ssl crt b.pem'), 'tls-protocol-not-in-profile');
    expect(diags).toHaveLength(2);
    expect((diags[0]?.data as { newText: string }).newText).toBe('ssl ssl-min-ver TLSv1.3');
  });

  it('accepts no-tlsv12 as a TLSv1.3-only listener under modern', () => {
    expect(withCode(lint(MODERN, 'frontend fe', '    bind :443 ssl crt a.pem no-tlsv12'), 'tls-protocol-not-in-profile')).toEqual([]);
  });

  it('reports an explicit ssl-min-ver TLSv1.2 under modern', () => {
    const diags = withCode(lint(MODERN, 'frontend fe', '    bind :443 ssl crt a.pem ssl-min-ver TLSv1.2'), 'tls-protocol-not-in-profile');
    expect(diags).toHaveLength(1);
    expect(diags[0]?.message).toContain('haproxy.tls.profile');
  });
});

describe('protocol fixes that would break the config', () => {
  const PROTOCOL_CODES = ['tls-weak-protocol', 'tls-protocol-not-in-profile'];

  function protocolDiag(settings: TlsLintSettings, ...lines: string[]): Diagnostic | undefined {
    return (lint(settings, ...lines)).find((d) => PROTOCOL_CODES.includes(String(d.code)));
  }

  const BIND = '    bind :443 ssl crt a.pem';
  const cases: [string, TlsLintSettings, string[], string][] = [
    ['ssl-max-ver on the same global line', DEFAULT_TLS_LINT,
      ['global', '    ssl-default-bind-options ssl-min-ver TLSv1.0 ssl-max-ver TLSv1.1'], "'ssl-max-ver TLSv1.1' on line 2"],
    ['ssl-max-ver on another global line', DEFAULT_TLS_LINT,
      ['global', '    ssl-default-bind-options ssl-min-ver TLSv1.0', '    ssl-default-bind-options ssl-max-ver TLSv1.1'], "'ssl-max-ver TLSv1.1' on line 3"],
    ['ssl-max-ver on a listener that inherits the global minimum', DEFAULT_TLS_LINT,
      ['global', '    ssl-default-bind-options ssl-min-ver TLSv1.0', 'frontend fe', `${BIND} ssl-max-ver TLSv1.1`], "'ssl-max-ver TLSv1.1' on line 4"],
    ['a global ssl-max-ver above a listener minimum', DEFAULT_TLS_LINT,
      ['global', '    ssl-default-bind-options ssl-max-ver TLSv1.1', 'frontend fe', `${BIND} ssl-min-ver TLSv1.0`], "'ssl-max-ver TLSv1.1' on line 2"],
    ['ssl-max-ver next to force-tlsv10', DEFAULT_TLS_LINT,
      ['frontend fe', `${BIND} ssl-max-ver TLSv1.1 force-tlsv10`], "'ssl-max-ver TLSv1.1' on line 2"],
    ['a server that inherits default-server', DEFAULT_TLS_LINT,
      ['backend be', '    default-server ssl ssl-min-ver TLSv1.0', '    server s1 10.0.0.1:443 ssl-max-ver TLSv1.1'], "'ssl-max-ver TLSv1.1' on line 3"],
    ['a server that inherits default-server from defaults', DEFAULT_TLS_LINT,
      ['defaults', '    default-server ssl-max-ver TLSv1.1', 'backend be', '    server s1 10.0.0.1:443 ssl ssl-min-ver TLSv1.0'], "'ssl-max-ver TLSv1.1' on line 2"],
    ['a maximum that cannot be read', DEFAULT_TLS_LINT,
      ['frontend fe', `${BIND} ssl-min-ver TLSv1.0 ssl-max-ver "\${MAX}"`], "'ssl-max-ver ${MAX}' on line 2"],
    ['ssl-max-ver under modern, without global options', MODERN,
      ['frontend fe', `${BIND} ssl-max-ver TLSv1.2`], "'ssl-max-ver TLSv1.2' on line 2"],
    ['ssl-max-ver under modern, on the global options', MODERN,
      [...GOOD_GLOBAL, 'frontend fe', `${BIND} ssl-max-ver TLSv1.2`], "'ssl-max-ver TLSv1.2' on line 4"],
    ['no-tlsv13 under modern, which ssl-min-ver would override', MODERN,
      ['frontend fe', `${BIND} no-tlsv13`], "'no-tlsv13' on line 2"],
    ['a global no-tlsv13 under modern', MODERN,
      ['global', '    ssl-default-bind-options no-tlsv13', 'frontend fe', BIND], "'no-tlsv13' on line 2"],
  ];
  it.each(cases)('offers no fix with %s and names what to change first', (_label, settings, lines, blocker) => {
    const diag = protocolDiag(settings, ...lines);
    expect(diag?.data).toBeUndefined();
    expect(diag?.message).toContain(blocker);
  });

  const safe: [string, string[]][] = [
    ['a maximum the profile allows', ['frontend fe', `${BIND} ssl-min-ver TLSv1.0 ssl-max-ver TLSv1.2`]],
    ['a listener that overrides the global maximum',
      ['global', '    ssl-default-bind-options ssl-max-ver TLSv1.1', 'frontend fe', `${BIND} ssl-min-ver TLSv1.0 ssl-max-ver TLSv1.3`]],
    ['a server maximum, for a listener fix',
      ['global', '    ssl-default-bind-options ssl-min-ver TLSv1.0', 'backend be', '    server s1 10.0.0.1:443 ssl ssl-max-ver TLSv1.1']],
    ['no-tlsv13 that ssl-min-ver already overrides', ['frontend fe', `${BIND} ssl-min-ver TLSv1.0 no-tlsv13`]],
  ];
  it.each(safe)('keeps the fix with %s', (_label, lines) => {
    expect(protocolDiag(DEFAULT_TLS_LINT, ...lines)?.data).toBeDefined();
  });
});

describe('tls-weak-cipher / tls-cipher-not-in-profile', () => {
  it('warns on RC4, 3DES and CBC-SHA1 entries', () => {
    const diags = lint(DEFAULT_TLS_LINT, 'global', '    ssl-default-bind-ciphers ECDHE-RSA-AES128-GCM-SHA256:RC4-SHA:DES-CBC3-SHA:AES128-SHA:!aNULL');
    const weak = withCode(diags, 'tls-weak-cipher');
    expect(weak).toHaveLength(1);
    expect(weak[0]?.message).toContain('RC4-SHA (RC4)');
    expect(weak[0]?.message).toContain('DES-CBC3-SHA');
    expect(weak[0]?.message).toContain('AES128-SHA (CBC with SHA-1)');
    expect(weak[0]?.message).not.toContain('aNULL');
  });

  it('reports strong ciphers outside the intermediate list', () => {
    const diags = withCode(lint(DEFAULT_TLS_LINT, 'frontend fe', '    bind :443 ssl crt a.pem ciphers ECDHE-RSA-AES128-GCM-SHA256:AES256-GCM-SHA384'), 'tls-cipher-not-in-profile');
    expect(diags).toHaveLength(1);
    expect(diags[0]?.message).toContain('AES256-GCM-SHA384');
    expect(diags[0]?.message).not.toContain('ECDHE-RSA-AES128-GCM-SHA256,');
  });

  it('reports TLS 1.3 ciphersuites outside the profile', () => {
    const diags = withCode(lint(DEFAULT_TLS_LINT, 'global', '    ssl-default-bind-ciphersuites TLS_AES_128_GCM_SHA256:TLS_AES_128_CCM_8_SHA256'), 'tls-cipher-not-in-profile');
    expect(diags[0]?.message).toContain('TLS_AES_128_CCM_8_SHA256');
  });

  it('skips cipher strings built from environment variables', () => {
    expect(lint(DEFAULT_TLS_LINT, 'global', '    ssl-default-bind-ciphers "${CIPHERS}"')).toEqual([]);
  });
});

describe('tls-hsts-missing / tls-hsts-short-max-age', () => {
  it('reports an HTTPS frontend without HSTS on its name', () => {
    const diags = withCode(lint(DEFAULT_TLS_LINT, ...GOOD_GLOBAL, 'frontend fe', '    mode http', '    bind :443 ssl crt a.pem'), 'tls-hsts-missing');
    expect(diags).toHaveLength(1);
    expect(diags[0]?.range.start).toEqual({ line: 2, character: 9 });
  });

  it('ignores TCP frontends', () => {
    expect(withCode(lint(DEFAULT_TLS_LINT, 'frontend fe', '    mode tcp', '    bind :443 ssl crt a.pem'), 'tls-hsts-missing')).toEqual([]);
  });

  it('accepts HSTS set in a backend', () => {
    const diags = lint(DEFAULT_TLS_LINT, 'frontend fe', '    mode http', '    bind :443 ssl crt a.pem',
      'backend be', '    http-response set-header Strict-Transport-Security max-age=63072000');
    expect(withCode(diags, 'tls-hsts-missing')).toEqual([]);
  });

  it('reports a short max-age with a fix that keeps the rest of the value', () => {
    const diags = withCode(lint(DEFAULT_TLS_LINT, ...HTTPS_FRONTEND.slice(0, 3),
      '    http-response set-header Strict-Transport-Security "max-age=31536000; includeSubDomains"'), 'tls-hsts-short-max-age');
    expect(diags).toHaveLength(1);
    expect(diags[0]?.data).toEqual({ title: 'Set max-age to 63072000', newText: '"max-age=63072000; includeSubDomains"' });
  });
});

describe('tls-prefer-server-ciphers / tls-session-tickets', () => {
  it('reports both once on the global options when they lack the flags', () => {
    const diags = lint(DEFAULT_TLS_LINT, 'global', '    ssl-default-bind-options ssl-min-ver TLSv1.2', ...HTTPS_FRONTEND.slice(0, 3));
    const prefer = withCode(diags, 'tls-prefer-server-ciphers');
    expect(prefer).toHaveLength(1);
    expect((prefer[0]?.data as { newText: string }).newText).toBe('ssl-default-bind-options prefer-client-ciphers');
    expect(withCode(diags, 'tls-session-tickets')).toHaveLength(1);
  });

  it('reports each listener when there are no global options', () => {
    const diags = withCode(lint(DEFAULT_TLS_LINT, 'frontend fe', '    bind :443 ssl crt a.pem', '    bind :8443 ssl crt a.pem'), 'tls-session-tickets');
    expect(diags).toHaveLength(2);
    expect((diags[0]?.data as { newText: string }).newText).toBe('ssl no-tls-tickets');
  });

  it('accepts listeners that set the flags themselves or manage ticket keys', () => {
    const diags = lint(DEFAULT_TLS_LINT, 'frontend fe',
      '    bind :443 ssl crt a.pem prefer-client-ciphers no-tls-tickets',
      '    bind :8443 ssl crt a.pem prefer-client-ciphers tls-ticket-keys /etc/haproxy/keys');
    expect(withCode(diags, 'tls-session-tickets')).toEqual([]);
    expect(withCode(diags, 'tls-prefer-server-ciphers')).toEqual([]);
  });

  it('reports tls-tickets re-enabling tickets on a listener', () => {
    const diags = withCode(lint(DEFAULT_TLS_LINT, ...GOOD_GLOBAL, 'frontend fe', '    bind :443 ssl crt a.pem tls-tickets'), 'tls-session-tickets');
    expect(diags).toHaveLength(1);
    expect(diags[0]?.data).toBeUndefined();
  });

  it('ignores server lines', () => {
    expect(lint(DEFAULT_TLS_LINT, 'backend be', '    server s1 10.0.0.1:443 ssl verify none')).toEqual([]);
  });
});

describe('tls-weak-dhparam', () => {
  it('warns on tune.ssl.default-dh-param below 2048', () => {
    const diags = withCode(lint(DEFAULT_TLS_LINT, 'global', '    tune.ssl.default-dh-param 1024'), 'tls-weak-dhparam');
    expect(diags).toHaveLength(1);
    expect(diags[0]?.severity).toBe(DiagnosticSeverity.Warning);
  });

  it('infers the size from the file name when the file is not readable', () => {
    expect(codes(lint(DEFAULT_TLS_LINT, 'global', '    ssl-dh-param-file /etc/haproxy/dhparam1024.pem'))).toEqual(['tls-weak-dhparam']);
    expect(lint(DEFAULT_TLS_LINT, 'global', '    ssl-dh-param-file /etc/haproxy/ffdhe2048.txt')).toEqual([]);
  });

  it('is not checked under modern (no DHE suites)', () => {
    expect(lint(MODERN, 'global', '    tune.ssl.default-dh-param 1024')).toEqual([]);
  });
});

describe('settings', () => {
  it('reports nothing when the TLS lint is disabled', () => {
    expect(lint({ ...DEFAULT_TLS_LINT, enabled: false }, 'global', '    tune.ssl.default-dh-param 1024')).toEqual([]);
  });

  it('drops disabled rules', () => {
    const settings = { ...DEFAULT_TLS_LINT, disabledRules: ['tls-session-tickets'] };
    expect(codes(lint(settings, 'frontend fe', '    bind :443 ssl crt a.pem'))).not.toContain('tls-session-tickets');
  });
});

describe('DH parameter files', () => {
  /** PEM `DH PARAMETERS` with a prime of `bits` bits (top bit set) and generator 2. */
  function dhPem(bits: number): string {
    const prime = Buffer.concat([Buffer.from([0x00, 0x80]), Buffer.alloc(bits / 8 - 1, 0xff)]);
    const integer = (content: Buffer): Buffer => Buffer.concat([Buffer.from([0x02]), derLen(content.length), content]);
    const body = Buffer.concat([integer(prime), integer(Buffer.from([0x02]))]);
    const der = Buffer.concat([Buffer.from([0x30]), derLen(body.length), body]);
    return `-----BEGIN DH PARAMETERS-----\n${der.toString('base64').replace(/(.{64})/g, '$1\n')}\n-----END DH PARAMETERS-----\n`;
  }
  function derLen(n: number): Buffer {
    return n < 0x80 ? Buffer.from([n]) : Buffer.from([0x82, n >> 8, n & 0xff]);
  }

  it('reads the prime size from PEM contents', () => {
    expect(dhPrimeBits(dhPem(1024))).toBe(1024);
    expect(dhPrimeBits(dhPem(2048))).toBe(2048);
    expect(dhPrimeBits('not a pem')).toBeUndefined();
  });

  it('uses the file contents over the file name when the file is in the workspace', () => {
    const files = { searchRoots: [], exists: (): boolean => true, readReferenced: () => ({ path: '/ws/dhparam.pem', contents: Buffer.from(dhPem(1024)) }) };
    const diags = tlsLint(parseLines('global', '    ssl-dh-param-file /etc/haproxy/dhparam.pem'), DEFAULT_TLS_LINT, files) as Diagnostic[];
    expect(codes(diags)).toEqual(['tls-weak-dhparam']);
    expect(diags[0]?.message).toContain('1024 bits');
  });
});
