import { X509Certificate } from 'crypto';
import { Diagnostic } from 'vscode-languageserver/node';
import { HaproxyDocument, SourceRange } from '../../parser/ast';
import { chainProblem, commonName, daysLeft, sanCoversName, subjectAltNames, validToDate } from '../../certificates/analysis';
import { CertificateLoader, LoadedCertificates } from '../../certificates/certificateLoader';
import { CertificateConfig, CertificateReference, collectCertificateConfig, withBase } from '../../certificates/certificateReferences';
import { parseCrtList, requiredNames } from '../../certificates/crtList';
import { CertificateSettings } from '../../certificates/options';
import { FileLookup } from '../rules/shared';
import { CERT_RULES, certDiagnostic } from './certificateDiagnostics';

/** Everything one certificate check needs: where to report, what to prefix and when "now" is. */
interface CheckContext {
  readonly range: SourceRange;
  /** Prepended to messages about files listed in a crt-list. */
  readonly prefix: string;
  readonly now: Date;
  readonly settings: CertificateSettings;
  /** Check the served chain (listeners only, unless `issuers-chain-path` completes it). */
  readonly servedChain: boolean;
  readonly completesChains: boolean;
}

function expiry(ctx: CheckContext, certificate: X509Certificate, label: string): Diagnostic[] {
  const days = daysLeft(certificate, ctx.now);
  const expires = validToDate(certificate);
  const date = expires.toISOString().slice(0, 10);
  const who = `(${commonName(certificate)})`;
  if (expires.getTime() <= ctx.now.getTime()) {
    return [certDiagnostic(CERT_RULES.expired, ctx.range, `${ctx.prefix}${label} expired on ${date} ${who}.`)];
  }
  if (days > ctx.settings.expiryWarningDays) return [];
  const when = days === 0 ? 'today' : `in ${days} day${days === 1 ? '' : 's'}`;
  return [certDiagnostic(CERT_RULES.expiring, ctx.range, `${ctx.prefix}${label} expires ${when}, on ${date} ${who}.`)];
}

function chain(ctx: CheckContext, certificates: readonly X509Certificate[]): Diagnostic[] {
  const problem = ctx.servedChain ? chainProblem(certificates) : undefined;
  if (!problem) return [];
  if (problem.kind === 'order') {
    const expected = problem.expected.map((c) => `"${commonName(c)}"`).join(' → ');
    return [certDiagnostic(CERT_RULES.chainOrder, ctx.range,
      `${ctx.prefix}The certificates in this file are out of order; HAProxy sends them as written. Expected: ${expected}.`)];
  }
  if (ctx.completesChains) return [];
  return [certDiagnostic(CERT_RULES.chainIncomplete, ctx.range,
    `${ctx.prefix}The issuer "${problem.missingIssuer}" is not in this file, so clients that do not already have the ` +
    'intermediate certificate cannot build the chain. Serve the full chain (leaf first, then intermediates, then the ' +
    "private key), or set 'issuers-chain-path'.")];
}

function keyMatch(ctx: CheckContext, loaded: LoadedCertificates, leaf: X509Certificate): Diagnostic[] {
  const { key } = loaded;
  if (!key || key.kind === 'invalid') return [];
  if (key.kind === 'encrypted') {
    return [certDiagnostic(CERT_RULES.keyUnverifiable, ctx.range,
      `${ctx.prefix}The private key is encrypted, so it cannot be checked against the certificate.`)];
  }
  if (leaf.checkPrivateKey(key.key)) return [];
  return [certDiagnostic(CERT_RULES.keyMismatch, ctx.range,
    `${ctx.prefix}This private key does not belong to the certificate "${commonName(leaf)}"; HAProxy fails with ` +
    '"inconsistencies between private key and certificate".')];
}

function checkLoaded(ctx: CheckContext, loaded: LoadedCertificates): Diagnostic[] {
  const [leaf, ...rest] = loaded.certificates;
  if (!leaf) return [];
  return [
    ...expiry(ctx, leaf, 'Certificate'),
    ...rest.flatMap((other) => expiry(ctx, other, `Chain certificate "${commonName(other)}"`)),
    ...chain(ctx, loaded.certificates),
    ...keyMatch(ctx, loaded, leaf),
  ];
}

function nameMismatch(ctx: CheckContext, leaf: X509Certificate, filters: readonly string[]): Diagnostic[] {
  const sans = subjectAltNames(leaf);
  const names = [...sans.dns, ...sans.ip];
  return requiredNames(filters)
    .filter((name) => !sanCoversName(sans, name))
    .map((name) => certDiagnostic(CERT_RULES.nameMismatch, ctx.range,
      `${ctx.prefix}"${name}" is not in the certificate's subject alternative names ` +
      `(${names.length > 0 ? names.join(', ') : 'none'}); browsers will reject it.`));
}

/** Each crt-list entry is checked like a `crt`, plus its SNI filters against the SANs. */
function checkCrtList(ctx: CheckContext, ref: CertificateReference, config: CertificateConfig, loader: CertificateLoader): Diagnostic[] {
  const list = loader.text(ref.path);
  if (!list) return [];
  return parseCrtList(list.text).flatMap((entry) => {
    const loaded = loader.certificates(withBase(config.crtBase, entry.path));
    const leaf = loaded?.certificates[0];
    if (!loaded || !leaf) return [];
    const entryCtx = { ...ctx, prefix: `crt-list line ${entry.line} (${entry.path}): ` };
    return [...checkLoaded(entryCtx, loaded), ...nameMismatch(entryCtx, leaf, entry.sniFilters)];
  });
}

/**
 * Inspects the certificates and keys behind `crt`, `crt-list` and their keys
 * (inside the workspace only, unless allowed): expiry, key match, the served
 * chain, and crt-list SNI filters against the subject alternative names.
 *
 * @param doc - Parsed document.
 * @param settings - `haproxy.certificates.*` settings.
 * @param files - File lookup of the document; without it nothing is reported.
 * @param now - Reference time for expiry.
 * @returns Certificate diagnostics, each with its rule ID as `code`.
 */
export function certificateLint(doc: HaproxyDocument, settings: CertificateSettings, files: FileLookup | undefined, now: Date): Diagnostic[] {
  if (!settings.diagnostics || !files) return [];
  const config = collectCertificateConfig(doc);
  const loader = new CertificateLoader(files, settings.allowOutsideWorkspace);
  return config.references.flatMap((ref) => {
    const ctx: CheckContext = {
      range: ref.arg.range, prefix: '', now, settings,
      servedChain: ref.side === 'bind', completesChains: config.completesChains,
    };
    if (ref.kind === 'crt-list') return checkCrtList(ctx, ref, config, loader);
    const loaded = ref.kind === 'crt' ? loader.certificates(ref.path) : undefined;
    return loaded ? checkLoaded(ctx, loaded) : [];
  });
}
