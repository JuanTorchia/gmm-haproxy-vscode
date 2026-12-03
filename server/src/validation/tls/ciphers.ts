/** Result of checking an OpenSSL cipher string against a profile. */
export interface CipherFindings {
  /** Enabled entries that are insecure under any profile, with the reason. */
  readonly weak: readonly { readonly cipher: string; readonly reason: string }[];
  /** Enabled entries that are acceptable but not part of the profile. */
  readonly notInProfile: readonly string[];
}

// Cipher-string keywords that pull in weak suites (OpenSSL ciphers(1)).
const WEAK_KEYWORDS: ReadonlyMap<string, string> = new Map([
  ['ALL', 'includes RC4, 3DES, CBC-SHA1 and anonymous suites'],
  ['COMPLEMENTOFALL', 'includes NULL suites'],
  ['COMPLEMENTOFDEFAULT', 'includes anonymous suites'],
  ['LOW', 'includes DES suites'],
  ['MEDIUM', 'includes RC4 and SEED suites'],
  ['SHA', 'includes every CBC-SHA1 suite'],
  ['SHA1', 'includes every CBC-SHA1 suite'],
]);

const WEAK_PATTERNS: readonly (readonly [RegExp, string])[] = [
  [/NULL/i, 'NULL (no encryption or no authentication)'],
  [/^(?:ADH|AECDH)\b/i, 'anonymous key exchange'],
  [/^EXP/i, 'EXPORT'],
  [/EXPORT/i, 'EXPORT'],
  [/RC4/i, 'RC4'],
  [/DES/i, '3DES/DES'],
  [/MD5/i, 'MD5'],
  // Concrete TLS ≤ 1.2 suites ending in "-SHA" use CBC with a SHA-1 MAC (AES128-SHA, ECDHE-RSA-AES256-SHA, …).
  [/^[A-Z0-9][A-Z0-9-]{0,63}-SHA$/i, 'CBC with SHA-1'],
];

/**
 * Splits an OpenSSL cipher string into the entries that enable ciphers.
 * Exclusions (`!x`, `-x`), reordering (`+x`) and commands (`@SECLEVEL=1`) are skipped.
 *
 * @param cipherString - Colon-separated OpenSSL cipher string.
 * @returns The entries that add ciphers.
 */
export function enabledCipherEntries(cipherString: string): string[] {
  return cipherString
    .split(/[:, ]+/)
    .filter((entry) => entry.length > 0 && !/^[!+@-]/.test(entry));
}

/**
 * @param entry - One enabled cipher-string entry.
 * @returns Why it is weak, or `undefined` when it is not.
 */
export function weakCipherReason(entry: string): string | undefined {
  const keyword = WEAK_KEYWORDS.get(entry.toUpperCase());
  if (keyword) return keyword;
  return WEAK_PATTERNS.find(([pattern]) => pattern.test(entry))?.[1];
}

/**
 * Classifies the TLS ≤ 1.2 cipher string (`ssl_ciphers`, `ssl-default-bind-ciphers`).
 *
 * @param cipherString - Cipher string from the config.
 * @param profileCiphers - OpenSSL cipher names of the profile.
 * @returns Weak entries and acceptable entries outside the profile.
 */
export function checkCipherList(cipherString: string, profileCiphers: readonly string[]): CipherFindings {
  const weak: { cipher: string; reason: string }[] = [];
  const notInProfile: string[] = [];
  for (const entry of enabledCipherEntries(cipherString)) {
    // TLS 1.3 suite names are ignored in a TLS ≤ 1.2 cipher list.
    if (/^TLS_/i.test(entry)) continue;
    const reason = weakCipherReason(entry);
    if (reason) weak.push({ cipher: entry, reason });
    else if (profileCiphers.length > 0 && !profileCiphers.includes(entry)) notInProfile.push(entry);
  }
  return { weak, notInProfile };
}

/**
 * TLS 1.3 ciphersuites (`Ciphersuites`, `ssl-default-bind-ciphersuites`) outside the profile.
 *
 * @param ciphersuites - Ciphersuite string from the config.
 * @param profileSuites - Ciphersuites of the profile.
 * @returns The configured suites the profile does not list.
 */
export function ciphersuitesNotInProfile(ciphersuites: string, profileSuites: readonly string[]): string[] {
  return enabledCipherEntries(ciphersuites).filter((suite) => !profileSuites.includes(suite));
}
