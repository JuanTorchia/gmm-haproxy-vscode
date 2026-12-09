import * as path from 'path';
import { X509Certificate } from 'crypto';
import { pathToFileURL } from 'url';
import { Hover, MarkupKind, Position } from 'vscode-languageserver/node';
import { HaproxyDocument } from '../parser/ast';
import { commonName, daysLeft, formatName, validFromDate, validToDate } from '../certificates/analysis';
import { describeKey } from '../certificates/certificateFile';
import { CertificateLoader, LoadedCertificates } from '../certificates/certificateLoader';
import { CertificateConfig, collectCertificateConfig, referenceAt, withBase } from '../certificates/certificateReferences';
import { OPEN_IN_CERTVIEW_COMMAND } from '../certificates/certView';
import { parseCrtList } from '../certificates/crtList';
import { toRange } from '../validation/rules/shared';

const MAX_LISTED = 5;

/**
 * Summary of the certificate file under the cursor (`crt`, `crt-list`,
 * `ca-file`): subject, SANs, issuer, expiry and days left. A private key in the
 * PEM, or its `.key` sidecar, is described by type and whether it matches —
 * never by its content.
 *
 * @param doc - Parsed document.
 * @param position - Cursor position.
 * @param loader - Reads files inside the workspace (or outside, when allowed).
 * @param now - Reference time for "days left".
 * @returns The hover, or `null` when the cursor is not on a readable certificate path.
 */
export function provideCertificateHover(doc: HaproxyDocument, position: Position, loader: CertificateLoader, now: Date = new Date()): Hover | null {
  const config = collectCertificateConfig(doc);
  const ref = referenceAt(config, position.line, position.character);
  if (!ref) return null;
  let value: string | undefined;
  if (ref.kind === 'crt') value = certificateHover(loader.certificates(ref.path), now);
  else if (ref.kind === 'ca-file') value = caHover(loader.certificates(ref.path), now);
  else value = crtListHover(ref.path, config, loader, now);
  return value ? { contents: { kind: MarkupKind.Markdown, value }, range: toRange(ref.arg.range) } : null;
}

function certificateHover(loaded: LoadedCertificates | undefined, now: Date): string | undefined {
  const leaf = loaded?.certificates[0];
  if (!loaded || !leaf) return undefined;
  const count = loaded.certificates.length;
  const lines = [
    `**Certificate** \`${path.basename(loaded.file)}\`${count > 1 ? ` · ${count} certificates` : ''}`,
    '',
    '| | |',
    '| --- | --- |',
    `| Subject | ${escape(formatName(leaf.subject))} |`,
    `| SAN | ${escape((leaf.subjectAltName ?? '').replace(/IP Address:/g, 'IP:')) || '—'} |`,
    `| Issuer | ${escape(formatName(leaf.issuer))} |`,
    `| Valid from | ${day(validFromDate(leaf))} |`,
    `| Expires | ${day(validToDate(leaf))} (${remaining(leaf, now)}) |`,
    `| Key | ${describeKey(leaf.publicKey)}${keyStatus(loaded, leaf)} |`,
  ];
  if (count > 1) lines.push('', `**Chain:** ${loaded.certificates.map((c) => escape(commonName(c))).join(' → ')}`);
  lines.push('', certViewLink(loaded.file));
  return lines.join('\n');
}

function caHover(loaded: LoadedCertificates | undefined, now: Date): string | undefined {
  if (!loaded) return undefined;
  const count = loaded.certificates.length;
  const rows = loaded.certificates.slice(0, MAX_LISTED)
    .map((c) => `| ${escape(commonName(c))} | ${day(validToDate(c))} (${remaining(c, now)}) |`);
  return [
    `**CA file** \`${path.basename(loaded.file)}\` · ${count} certificate${count === 1 ? '' : 's'}`,
    '', '| Certificate | Expires |', '| --- | --- |', ...rows,
    '', certViewLink(loaded.file),
  ].join('\n');
}

function crtListHover(reference: string, config: CertificateConfig, loader: CertificateLoader, now: Date): string | undefined {
  const list = loader.text(reference);
  if (!list) return undefined;
  const entries = parseCrtList(list.text);
  const rows = entries.slice(0, MAX_LISTED).map((entry) => {
    const leaf = loader.certificates(withBase(config.crtBase, entry.path))?.certificates[0];
    const summary = leaf ? `${escape(commonName(leaf))} | ${day(validToDate(leaf))} (${remaining(leaf, now)})` : '— | —';
    return `| \`${escape(path.basename(entry.path))}\` | ${summary} |`;
  });
  return [
    `**crt-list** \`${path.basename(list.file)}\` · ${entries.length} entr${entries.length === 1 ? 'y' : 'ies'}`,
    '', '| File | Certificate | Expires |', '| --- | --- | --- |', ...rows,
  ].join('\n');
}

function keyStatus(loaded: LoadedCertificates, leaf: X509Certificate): string {
  const { key } = loaded;
  if (!key || key.kind === 'invalid') return '';
  if (key.kind === 'encrypted') return ' · private key encrypted (not checked)';
  return leaf.checkPrivateKey(key.key) ? ' · private key matches' : ' · **private key does not match**';
}

function remaining(certificate: X509Certificate, now: Date): string {
  const days = daysLeft(certificate, now);
  if (validToDate(certificate).getTime() <= now.getTime()) return `**expired ${-days} day${-days === 1 ? '' : 's'} ago**`;
  return `${days} day${days === 1 ? '' : 's'} left`;
}

function certViewLink(file: string): string {
  const args = encodeURIComponent(JSON.stringify([pathToFileURL(file).toString()]));
  return `[Open in CertView](command:${OPEN_IN_CERTVIEW_COMMAND}?${args})`;
}

function day(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function escape(text: string): string {
  return text.replace(/[|\\`*_[\]<>]/g, '\\$&');
}
