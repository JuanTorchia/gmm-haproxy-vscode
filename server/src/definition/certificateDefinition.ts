import { pathToFileURL } from 'url';
import { Location, Position } from 'vscode-languageserver/node';
import { HaproxyDocument } from '../parser/ast';
import { CertificateLoader } from '../certificates/certificateLoader';
import { collectCertificateConfig, referenceAt } from '../certificates/certificateReferences';

/**
 * Go to definition on a `crt`, `crt-list` or `ca-file` path opens the file it
 * resolves to (inside the workspace, or outside when allowed).
 *
 * @param doc - Parsed document.
 * @param position - Cursor position.
 * @param loader - Resolves and reads referenced files.
 * @returns The file's location, or `null` when the cursor is not on a readable path.
 */
export function provideCertificateDefinition(doc: HaproxyDocument, position: Position, loader: CertificateLoader): Location | null {
  const ref = referenceAt(collectCertificateConfig(doc), position.line, position.character);
  const read = ref ? loader.text(ref.path) : undefined;
  if (!read) return null;
  const start = { line: 0, character: 0 };
  return { uri: pathToFileURL(read.file).toString(), range: { start, end: start } };
}
