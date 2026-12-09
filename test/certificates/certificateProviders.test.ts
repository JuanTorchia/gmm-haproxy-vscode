import { provideCertificateHover } from '../../server/src/hover/certificateHover';
import { provideCertificateLenses } from '../../server/src/codelens/certificateLens';
import { provideCertificateDefinition } from '../../server/src/definition/certificateDefinition';
import { parseCrtList, requiredNames } from '../../server/src/certificates/crtList';
import { validFromDate, validToDate } from '../../server/src/certificates/analysis';
import { X509Certificate } from 'node:crypto';
import { loader, NOW, parse } from './certificateHelpers';

const doc = parse(
  'frontend fe',
  '    bind :443 ssl crt /etc/haproxy/certs/site.pem ca-file ca.pem verify optional',
  '    bind :8443 ssl crt-list list.crtlist',
  '    bind :9443 ssl crt encrypted-combined.pem',
  '    bind :10443 ssl crt missing.pem',
);

describe('certificate date compatibility', () => {
  it('falls back to string dates when the Node runtime has no Date accessors', () => {
    const certificate = {
      validFromDate: new Date(Number.NaN),
      validToDate: new Date(Number.NaN),
      validFrom: 'Jan  1 00:00:00 2026 GMT',
      validTo: 'Jan  1 00:00:00 2027 GMT',
    } as unknown as X509Certificate;
    expect(validFromDate(certificate).toISOString()).toBe('2026-01-01T00:00:00.000Z');
    expect(validToDate(certificate).toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });
});

function hoverText(line: number, character: number): string | undefined {
  const hover = provideCertificateHover(doc, { line, character }, loader(), NOW);
  return (hover?.contents as { value: string } | undefined)?.value;
}

describe('certificate hover', () => {
  it('summarises a crt PEM without showing its private key', () => {
    const text = hoverText(1, 30) ?? '';
    expect(text).toContain('**Certificate** `site.pem` · 2 certificates');
    expect(text).toContain('| Subject | CN=example.test, O=GMM Test |');
    expect(text).toContain('DNS:www.example.test');
    expect(text).toContain('IP:192.0.2.10');
    expect(text).toContain('| Issuer | CN=GMM Test Intermediate CA, O=GMM Test |');
    expect(text).toContain('| Valid from | 2026-01-01 |');
    expect(text).toContain('| Expires | 2027-01-01 (214 days left) |');
    expect(text).toContain('EC P-256 · private key matches');
    expect(text).toContain('**Chain:** example.test → GMM Test Intermediate CA');
    expect(text).toMatch(/\[Open in CertView\]\(command:haproxy\.openInCertView\?/);
    expect(text).not.toMatch(/PRIVATE KEY|BEGIN/);
  });

  it('lists the certificates of a ca-file', () => {
    expect(hoverText(1, 60)).toContain('**CA file** `ca.pem` · 1 certificate');
  });

  it('lists crt-list entries', () => {
    const text = hoverText(2, 30) ?? '';
    expect(text).toContain('**crt-list** `list.crtlist` · 2 entries');
    expect(text).toContain('| `mismatch.pem` | example.test | 2027-01-01 (214 days left) |');
  });

  it('says when the key is encrypted, and stays silent for unreadable files and other tokens', () => {
    expect(hoverText(3, 25)).toContain('private key encrypted (not checked)');
    expect(hoverText(4, 26)).toBeUndefined();
    expect(hoverText(1, 6)).toBeUndefined();
  });
});

describe('certificate CodeLens and definition', () => {
  it('offers Open in CertView for each readable crt and ca-file', () => {
    const lenses = provideCertificateLenses(doc, loader(), NOW);
    expect(lenses.map((l) => l.command?.title)).toEqual([
      '$(shield) Open site.pem in CertView · expires in 214 days',
      '$(shield) Open ca.pem in CertView',
      '$(shield) Open encrypted-combined.pem in CertView · expires in 214 days',
    ]);
    expect(lenses[0]?.command?.command).toBe('haproxy.openInCertView');
    expect(String(lenses[0]?.command?.arguments?.[0])).toMatch(/^file:.*\/site\.pem$/);
  });

  it('goes to the referenced file', () => {
    expect(provideCertificateDefinition(doc, { line: 2, character: 30 }, loader())?.uri).toMatch(/\/list\.crtlist$/);
    expect(provideCertificateDefinition(doc, { line: 4, character: 26 }, loader())).toBeNull();
  });
});

describe('parseCrtList', () => {
  it('reads paths, bracketed options and SNI filters', () => {
    const entries = parseCrtList('# c\nsite.pem [alpn h2 ssl-min-ver TLSv1.2] a.example.com !b.example.com\n\nother.pem *\n');
    expect(entries).toEqual([
      { path: 'site.pem', line: 2, sniFilters: ['a.example.com', '!b.example.com'] },
      { path: 'other.pem', line: 4, sniFilters: ['*'] },
    ]);
    expect(requiredNames(['a.example.com', '!b.example.com', '*', '*.x.example.com'])).toEqual(['a.example.com', '*.x.example.com']);
  });
});
