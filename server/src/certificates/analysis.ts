import { isIP } from 'net';
import { X509Certificate } from 'crypto';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * @param certificate - Certificate whose start date is needed.
 * @returns The validity start date on both old and new Node runtimes.
 */
export function validFromDate(certificate: X509Certificate): Date {
  const date = certificate.validFromDate;
  return date instanceof Date && Number.isFinite(date.getTime()) ? date : new Date(certificate.validFrom);
}

/**
 * @param certificate - Certificate whose expiry date is needed.
 * @returns The validity end date on both old and new Node runtimes.
 */
export function validToDate(certificate: X509Certificate): Date {
  const date = certificate.validToDate;
  return date instanceof Date && Number.isFinite(date.getTime()) ? date : new Date(certificate.validTo);
}

/**
 * @param certificate - Certificate to check.
 * @param now - Reference time.
 * @returns Whole days until it expires; negative once it has.
 */
export function daysLeft(certificate: X509Certificate, now: Date): number {
  return Math.floor((validToDate(certificate).getTime() - now.getTime()) / DAY_MS);
}

/**
 * @param name - Distinguished name as Node prints it, one RDN per line.
 * @returns The RDNs joined with ", " (`CN=example.test, O=GMM`).
 */
export function formatName(name: string): string {
  return name.split('\n').filter(Boolean).join(', ');
}

/**
 * @param certificate - Certificate.
 * @returns Its subject CN, or the whole subject when it has none.
 */
export function commonName(certificate: X509Certificate): string {
  return /(?:^|\n)CN=([^\n]*)/.exec(certificate.subject)?.[1] ?? formatName(certificate.subject);
}

/** DNS and IP subject alternative names, DNS names lower-cased. */
export interface SubjectAltNames {
  readonly dns: readonly string[];
  readonly ip: readonly string[];
}

/**
 * @param certificate - Certificate.
 * @returns Its DNS and IP subject alternative names.
 */
export function subjectAltNames(certificate: X509Certificate): SubjectAltNames {
  const dns: string[] = [];
  const ip: string[] = [];
  for (const entry of splitSan(certificate.subjectAltName ?? '')) {
    const match = /^(DNS|IP Address):(.*)$/.exec(entry);
    if (match?.[1] === 'DNS') dns.push(unquote(match[2] ?? '').toLowerCase());
    else if (match?.[1] === 'IP Address') ip.push(unquote(match[2] ?? ''));
  }
  return { dns, ip };
}

// Node quotes entries that contain ", " or other special characters; split on commas outside quotes.
function splitSan(value: string): string[] {
  const entries: string[] = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < value.length; i++) {
    const ch = value.charAt(i);
    if (quoted && ch === '\\') {
      current += ch + value.charAt(++i);
      continue;
    }
    if (ch === '"') quoted = !quoted;
    if (ch === ',' && !quoted) {
      entries.push(current.trim());
      current = '';
    } else current += ch;
  }
  if (current.trim()) entries.push(current.trim());
  return entries;
}

function unquote(value: string): string {
  if (!value.startsWith('"')) return value;
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === 'string' ? parsed : value;
  } catch {
    return value;
  }
}

/**
 * @param sans - Subject alternative names.
 * @param host - Host name or IP address.
 * @returns Whether the SANs cover it, with single-label wildcards.
 */
export function sanCovers(sans: SubjectAltNames, host: string): boolean {
  const name = host.toLowerCase().replace(/\.$/, '');
  if (isIP(name)) return sans.ip.includes(name);
  return sans.dns.some((san) => {
    if (san === name) return true;
    if (!san.startsWith('*.')) return false;
    const dot = name.indexOf('.');
    return dot > 0 && name.slice(dot) === san.slice(1);
  });
}

/**
 * @param sans - Subject alternative names.
 * @param name - Host name, or a wildcard such as `*.example.com`.
 * @returns Whether the SANs cover it; a wildcard needs an identical wildcard SAN.
 */
export function sanCoversName(sans: SubjectAltNames, name: string): boolean {
  return name.startsWith('*.') ? sans.dns.includes(name.toLowerCase()) : sanCovers(sans, name);
}

/** What is wrong with the chain served from one file. */
export type ChainProblem =
  | { readonly kind: 'order'; readonly expected: readonly X509Certificate[] }
  | { readonly kind: 'incomplete'; readonly missingIssuer: string };

function isSelfSigned(certificate: X509Certificate): boolean {
  return certificate.checkIssued(certificate) && certificate.verify(certificate.publicKey);
}

function issued(issuer: X509Certificate, subject: X509Certificate): boolean {
  return subject.checkIssued(issuer) && subject.verify(issuer.publicKey);
}

/**
 * Checks a served chain: the leaf first, then each certificate followed by its
 * issuer. A file with only a leaf that is not self-signed lacks the intermediate.
 *
 * @param certificates - Certificates in file order.
 * @returns The problem, or `undefined` when the chain is fine.
 */
export function chainProblem(certificates: readonly X509Certificate[]): ChainProblem | undefined {
  const [first] = certificates;
  if (!first) return undefined;
  const inOrder = certificates.slice(1).every((issuer, index) => {
    const subject = certificates[index];
    return subject !== undefined && issued(issuer, subject);
  });
  if (inOrder) {
    if (certificates.length === 1 && !isSelfSigned(first) && !first.ca) {
      return { kind: 'incomplete', missingIssuer: formatName(first.issuer) };
    }
    return undefined;
  }
  // The leaf is the certificate that issued none of the others.
  const leaf = certificates.find((candidate) => !certificates.some((other) => other !== candidate && issued(candidate, other)));
  const expected: X509Certificate[] = [];
  for (let current = leaf; current && !expected.includes(current); ) {
    expected.push(current);
    const subject: X509Certificate = current;
    current = certificates.find((candidate) => candidate !== subject && issued(candidate, subject));
  }
  if (expected.length === certificates.length) return { kind: 'order', expected };
  return { kind: 'incomplete', missingIssuer: formatName(first.issuer) };
}
