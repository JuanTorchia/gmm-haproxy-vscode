import * as path from 'path';
import { pathToFileURL } from 'url';
import { CodeLens } from 'vscode-languageserver/node';
import { HaproxyDocument } from '../parser/ast';
import { daysLeft, validToDate } from '../certificates/analysis';
import { CertificateLoader, LoadedCertificates } from '../certificates/certificateLoader';
import { collectCertificateConfig } from '../certificates/certificateReferences';
import { OPEN_IN_CERTVIEW_COMMAND } from '../certificates/certView';
import { toRange } from '../validation/rules/shared';

/** A `crt` holds one served certificate; a CA bundle holds many unrelated ones, so it gets no expiry. */
function expiryNote(loaded: LoadedCertificates, now: Date): string {
  const leaf = loaded.certificates[0];
  if (!leaf) return '';
  if (validToDate(leaf).getTime() <= now.getTime()) return ' · expired';
  const days = daysLeft(leaf, now);
  return days === 0 ? ' · expires today' : ` · expires in ${days} day${days === 1 ? '' : 's'}`;
}

/**
 * "Open in CertView" above each `crt` / `ca-file` whose file can be read and
 * holds a certificate, with the expiry of `crt` certificates. The client drops
 * these lenses when CertView is not installed.
 *
 * @param doc - Parsed document.
 * @param loader - Reads files inside the workspace (or outside, when allowed).
 * @param now - Reference time for the expiry note.
 * @returns One lens per readable certificate reference.
 */
export function provideCertificateLenses(doc: HaproxyDocument, loader: CertificateLoader, now: Date = new Date()): CodeLens[] {
  const lenses: CodeLens[] = [];
  for (const ref of collectCertificateConfig(doc).references) {
    if (ref.kind === 'crt-list') continue;
    const loaded = loader.certificates(ref.path);
    if (!loaded) continue;
    lenses.push({
      range: toRange(ref.arg.range),
      command: {
        title: `$(shield) Open ${path.basename(loaded.file)} in CertView${ref.kind === 'crt' ? expiryNote(loaded, now) : ''}`,
        command: OPEN_IN_CERTVIEW_COMMAND,
        arguments: [pathToFileURL(loaded.file).toString()],
      },
    });
  }
  return lenses;
}
