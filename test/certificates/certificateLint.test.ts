import path from 'path';
import { certificateLint } from '../../server/src/validation/certificates/certificateLint';
import { CertificateSettings, DEFAULT_CERTIFICATE_SETTINGS } from '../../server/src/certificates/options';
import { Diagnostic, DiagnosticSeverity } from '../__mocks__/vscode-languageserver';
import { CERTS, lookup, NOW, parse } from './certificateHelpers';

function lint(lines: string[], settings: Partial<CertificateSettings> = {}, now = NOW, roots = [CERTS]): Diagnostic[] {
  return certificateLint(parse(...lines), { ...DEFAULT_CERTIFICATE_SETTINGS, ...settings }, lookup(roots), now) as Diagnostic[];
}

function bind(option: string): string[] {
  return ['frontend fe', `    bind :443 ssl ${option}`];
}

const codes = (diags: Diagnostic[]): string[] => diags.map((d) => String(d.code));

describe('certificateLint', () => {
  it('accepts a full chain with its matching key', () => {
    expect(lint(bind('crt /etc/haproxy/certs/site.pem'))).toEqual([]);
  });

  it('reports a key that does not belong to the certificate as an error on the path', () => {
    const diags = lint(bind('crt mismatch.pem'));
    expect(codes(diags)).toEqual(['cert-key-mismatch']);
    expect(diags[0]?.severity).toBe(DiagnosticSeverity.Error);
    expect(diags[0]?.range.start).toEqual({ line: 1, character: 22 });
    expect(diags[0]?.message).toContain('inconsistencies between private key and certificate');
  });

  it('reports an encrypted key as unverifiable', () => {
    expect(codes(lint(bind('crt encrypted-combined.pem')))).toEqual(['cert-key-unverifiable']);
  });

  it('reports a chain written out of order, and the key against the first certificate as HAProxy reads it', () => {
    const diags = lint(bind('crt reversed-combined.pem'));
    expect(codes(diags)).toEqual(['cert-chain-order', 'cert-key-mismatch']);
    expect(diags[1]?.message).toContain('"GMM Test Intermediate CA"');
    expect(diags[0]?.message).toContain('"example.test" → "GMM Test Intermediate CA"');
  });

  it('reports a leaf without its intermediate, using the .key sidecar for the key check', () => {
    const diags = lint(bind('crt leaf-only.pem'));
    expect(codes(diags)).toEqual(['cert-chain-incomplete']);
    expect(diags[0]?.severity).toBe(DiagnosticSeverity.Information);
  });

  it('trusts issuers-chain-path to complete the chain', () => {
    expect(lint(['global', '    issuers-chain-path /etc/haproxy/issuers', ...bind('crt leaf-only.pem')])).toEqual([]);
  });

  it('does not check the chain of a client certificate on a server line', () => {
    expect(lint(['backend be', '    server s1 10.0.0.1:443 ssl crt leaf-only.pem'])).toEqual([]);
  });

  it('reports expired and expiring certificates', () => {
    expect(codes(lint(bind('crt expired.pem')))).toEqual(['cert-expired']);
    const expiring = lint(bind('crt site.pem'), {}, new Date('2026-12-15T00:00:00Z'));
    expect(codes(expiring)).toEqual(['cert-expiring']);
    expect(expiring[0]?.message).toBe('Certificate expires in 17 days, on 2027-01-01 (example.test).');
    expect(lint(bind('crt site.pem'), { expiryWarningDays: 10 }, new Date('2026-12-15T00:00:00Z'))).toEqual([]);
  });

  it('applies crt-base to relative paths', () => {
    expect(codes(lint(['global', '    crt-base /etc/haproxy/certs', ...bind('crt mismatch.pem')]))).toEqual(['cert-key-mismatch']);
  });

  it('checks crt-list entries and their SNI filters against the SANs', () => {
    const diags = lint(bind('crt-list /etc/haproxy/list.crtlist'));
    expect(codes(diags)).toEqual(['cert-key-mismatch', 'cert-name-mismatch']);
    expect(diags[1]?.severity).toBe(DiagnosticSeverity.Warning);
    expect(diags[1]?.message).toMatch(/^crt-list line 4 \(mismatch\.pem\): "other\.example\.org" is not in the certificate's subject alternative names \(example\.test, www\.example\.test, \*\.api\.example\.test, 192\.0\.2\.10\)/);
  });

  it('stays silent for files outside the workspace unless allowed', () => {
    // HAProxy strong quotes keep native Windows separators such as \t in \test literal.
    const expired = bind(`crt '${path.join(CERTS, 'expired.pem')}'`);
    const outside = bind(`crt '${path.join(CERTS, 'site.pem')}'`);
    const other = path.resolve(CERTS, '..', 'mozilla');
    expect(lint(expired, {}, NOW, [other])).toEqual([]);
    expect(codes(lint(expired, { allowOutsideWorkspace: true }, NOW, [other]))).toEqual(['cert-expired']);
    expect(lint(outside, { allowOutsideWorkspace: true }, NOW, [other])).toEqual([]);
  });

  it('reports nothing when disabled, for missing files, directories and environment paths', () => {
    expect(lint(bind('crt expired.pem'), { diagnostics: false })).toEqual([]);
    expect(lint(bind('crt missing.pem'))).toEqual([]);
    expect(lint(bind(`crt '${CERTS}'`))).toEqual([]);
    expect(lint(bind('crt "${CERT_DIR}/expired.pem"'))).toEqual([]);
  });

  it('never puts key material in a message', () => {
    for (const file of ['site.pem', 'mismatch.pem', 'encrypted-combined.pem', 'list.crtlist']) {
      for (const d of lint(bind(`crt ${file}`))) expect(d.message).not.toMatch(/PRIVATE KEY|MIG|MII/);
    }
  });
});
