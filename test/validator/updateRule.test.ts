import { HaproxyParser } from '../../server/src/parser/parser';
import { ValidationProvider } from '../../server/src/validation/validator';
import { VersionRegistry } from '../../server/src/registry/versionRegistry';
import { Diagnostic, DiagnosticSeverity } from '../__mocks__/vscode-languageserver';

const parser = new HaproxyParser();
const registry = new VersionRegistry();

function validateUpdate(line: string, version = '3.2'): Diagnostic[] {
  const doc = parser.parse(`dynamic-update\n    update ${line}\n`, 'test://update');
  const diags = new ValidationProvider(registry, version).validate(doc) as Diagnostic[];
  return diags.filter((d) => !d.message.includes('end of life'));
}

const VALID = [
  'id /etc/hapee/redirects.map map url http://192.0.2.1/redirects.map delay 5m',
  'tls-ticket-keys id /etc/ssl/keys.txt url http://192.0.2.1/keys.txt delay 2m',
  'id /etc/hapee/a.acl url https://192.0.2.1/a.acl ssl verify none timeout 5s retries 3 log dontlog-normal',
  'id /etc/hapee/a.map map url http://192.0.2.1/a.map xdelay 5m 5s 10s 30s modified source 10.0.0.1:4000',
  'id /etc/hapee/a.map map url http://192.0.2.1/a.map purge 1000 100ms 2 log',
  'id /etc/hapee/a.map map url http://192.0.2.1/a.map purge 500',
  'id /etc/hapee/a.acl url https://192.0.2.1/a.acl ssl ca-file /etc/ssl/certs/ca-bundle.trust verify required verifyhost lb.example.com',
];

describe('updateRule', () => {
  for (const line of VALID) {
    it(`accepts: update ${line}`, () => {
      expect(validateUpdate(line)).toHaveLength(0);
    });
  }

  for (const version of registry.getKnownVersions()) {
    it(`checks update keywords in HAProxy ${version}`, () => {
      expect(validateUpdate(VALID[0] ?? '', version)).toHaveLength(0);
      const diags = validateUpdate('id /etc/hapee/a.map map', version);
      expect(diags.filter((d) => d.severity === DiagnosticSeverity.Error)).toHaveLength(1);
    });
  }

  it('reports missing id and url as an error', () => {
    const diags = validateUpdate('map delay 5m');
    expect(diags).toHaveLength(1);
    expect(diags[0]?.severity).toBe(DiagnosticSeverity.Error);
    expect(diags[0]?.message).toContain("'id <path>' and 'url <url>'");
  });

  it('reports a keyword cut off before its value as an error', () => {
    const diags = validateUpdate('id /etc/hapee/a.map url http://192.0.2.1/a.map delay');
    expect(diags).toHaveLength(1);
    expect(diags[0]?.severity).toBe(DiagnosticSeverity.Error);
    expect(diags[0]?.message).toContain("'delay' needs a value");
  });

  it('reports xdelay with fewer than four values as an error', () => {
    const diags = validateUpdate('id /etc/hapee/a.map url http://192.0.2.1/a.map xdelay 5m 5s');
    expect(diags.map((d) => d.message)).toEqual([expect.stringContaining("'xdelay' needs a value")]);
  });

  it('warns on an undocumented keyword', () => {
    const diags = validateUpdate('id /etc/hapee/a.map url http://192.0.2.1/a.map dealy 5m');
    expect(diags.some((d) => d.severity === DiagnosticSeverity.Warning && d.message.includes("'dealy'"))).toBe(true);
    expect(diags.filter((d) => d.severity === DiagnosticSeverity.Error)).toHaveLength(0);
  });

  it('warns on mutually exclusive keywords', () => {
    const diags = validateUpdate('id /etc/hapee/a.map url http://192.0.2.1/a.map delay 5m xdelay 5m 5s 10s 30s modified xmodified');
    expect(diags.map((d) => d.message)).toEqual([
      "'delay' and 'xdelay' are mutually exclusive. Keep only one.",
      "'modified' and 'xmodified' are mutually exclusive. Keep only one.",
    ]);
    diags.forEach((d) => expect(d.severity).toBe(DiagnosticSeverity.Warning));
  });

  it('skips lines with an environment reference', () => {
    expect(validateUpdate('id "${MAP_FILE}" map')).toHaveLength(0);
  });
});
