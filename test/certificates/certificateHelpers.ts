import path from 'path';
import { pathToFileURL } from 'url';
import { createFileLookup } from '../../server/src/fileLookup';
import { HaproxyParser } from '../../server/src/parser/parser';
import { HaproxyDocument } from '../../server/src/parser/ast';
import { CertificateLoader } from '../../server/src/certificates/certificateLoader';
import { FileLookup } from '../../server/src/validation/rules/shared';

/** Workspace folder holding the test certificates (valid 2026-01-01 → 2027-01-01). */
export const CERTS = path.resolve(__dirname, '../fixtures/certs');
export const CONFIG_URI = pathToFileURL(path.join(CERTS, 'haproxy.cfg')).href;
/** 214 days before the test leaf expires. */
export const NOW = new Date('2026-06-01T00:00:00Z');

export function parse(...lines: string[]): HaproxyDocument {
  return new HaproxyParser().parse(lines.join('\n'), CONFIG_URI);
}

export function lookup(roots: string[] = [CERTS]): FileLookup | undefined {
  return createFileLookup(CONFIG_URI, roots);
}

export function loader(roots: string[] = [CERTS], allowOutsideWorkspace = false): CertificateLoader {
  return new CertificateLoader(lookup(roots), allowOutsideWorkspace);
}
