import { createPrivateKey, KeyObject, X509Certificate } from 'crypto';

const PEM_CERTIFICATE = /-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\s]{1,65536}?-----END CERTIFICATE-----/g;
const PEM_PRIVATE_KEY = /-----BEGIN ((?:RSA |EC |DSA |ENCRYPTED )?PRIVATE KEY)-----[A-Za-z0-9+/=\s:,-]{1,65536}?-----END \1-----/;
const MAX_CERTIFICATES = 20;

/**
 * @param text - PEM file contents.
 * @returns Every certificate in the file, in file order. Empty when there is none or one cannot be parsed.
 */
export function parseCertificates(text: string): X509Certificate[] {
  const certificates: X509Certificate[] = [];
  for (const [pem] of text.matchAll(PEM_CERTIFICATE)) {
    if (certificates.length >= MAX_CERTIFICATES) break;
    try {
      certificates.push(new X509Certificate(pem));
    } catch {
      return [];
    }
  }
  return certificates;
}

/** A private key, reduced to what may be shown: never the key material itself. */
export type PrivateKeyInfo =
  | { readonly kind: 'key'; readonly key: KeyObject; readonly description: string }
  | { readonly kind: 'encrypted' }
  | { readonly kind: 'invalid' };

/**
 * Loads the first PEM private key in a file (a HAProxy `crt` PEM usually holds
 * the chain and the key). Callers only get the KeyObject, for
 * `checkPrivateKey`, and a description such as "EC P-256".
 *
 * @param text - PEM file contents.
 * @returns The key, `encrypted`, `invalid`, or `undefined` when the file holds no private key.
 */
export function parsePrivateKey(text: string): PrivateKeyInfo | undefined {
  const match = PEM_PRIVATE_KEY.exec(text);
  if (!match) return undefined;
  if (match[1] === 'ENCRYPTED PRIVATE KEY' || /Proc-Type:\s{0,8}4,ENCRYPTED/.test(match[0])) return { kind: 'encrypted' };
  try {
    const key = createPrivateKey({ key: match[0], format: 'pem' });
    return { kind: 'key', key, description: describeKey(key) };
  } catch {
    return { kind: 'invalid' };
  }
}

/**
 * @param key - Public or private key.
 * @returns Its type and size, e.g. `RSA 2048-bit` or `EC P-256`.
 */
export function describeKey(key: KeyObject): string {
  const type = key.asymmetricKeyType ?? 'unknown';
  const details = key.asymmetricKeyDetails;
  if (details?.modulusLength) return `${type.toUpperCase()} ${details.modulusLength}-bit`;
  if (details?.namedCurve) return `${type.toUpperCase()} ${curveName(details.namedCurve)}`;
  return type.toUpperCase();
}

function curveName(curve: string): string {
  const names: Readonly<Record<string, string>> = { prime256v1: 'P-256', secp384r1: 'P-384', secp521r1: 'P-521' };
  return names[curve] ?? curve;
}
