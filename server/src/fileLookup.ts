import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { FileLookup } from './validation/rules/shared';

const FILE_SCHEME = 'file:';

/**
 * Converts a `file:` URI to a filesystem path.
 *
 * @param uri - Document or workspace folder URI.
 * @returns The path, or `undefined` for any other scheme (untitled, remote).
 */
export function uriToPath(uri: string): string | undefined {
  if (!uri.startsWith(FILE_SCHEME)) return undefined;
  try {
    return fileURLToPath(uri);
  } catch {
    return undefined;
  }
}

function isFile(absolutePath: string): boolean {
  // Existence probe only; missingFileRule confines candidates to the config directory and workspace roots.
  // eslint-disable-next-line security/detect-non-literal-fs-filename
  return fs.statSync(absolutePath, { throwIfNoEntry: false })?.isFile() ?? false;
}

/**
 * Builds the file lookup used to check `-f` / `map()` references of one document.
 * Only existence is probed — file contents are never read.
 *
 * @param documentUri - URI of the config being validated.
 * @param workspaceRoots - Absolute paths of the open workspace folders.
 * @returns A lookup rooted at the config's directory and the workspace, or `undefined` when the document is not on disk.
 */
export function createFileLookup(documentUri: string, workspaceRoots: readonly string[]): FileLookup | undefined {
  const documentPath = uriToPath(documentUri);
  if (!documentPath) return undefined;
  return {
    searchRoots: [path.dirname(documentPath), ...workspaceRoots],
    exists: isFile,
  };
}
