import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { FileLookup, isInside, referenceCandidates } from './validation/rules/shared';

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

function realPath(absolutePath: string): string | undefined {
  try {
    // Resolved only to check the result stays inside the workspace before any read.
    // eslint-disable-next-line security/detect-non-literal-fs-filename
    return fs.realpathSync(absolutePath);
  } catch {
    return undefined;
  }
}

/**
 * Reads the first candidate of `reference` under `roots` whose real path (symlinks
 * resolved) is still inside one of them. Absolute references are never read as-is.
 */
function readInside(roots: readonly string[], reference: string, maxBytes: number): Buffer | undefined {
  const realRoots = roots.map(realPath).filter((r): r is string => r !== undefined);
  for (const candidate of referenceCandidates(reference, roots)) {
    const real = realPath(candidate);
    if (!real || !realRoots.some((root) => isInside(root, real))) continue;
    // Confined to the workspace above; size-capped before reading.
    // eslint-disable-next-line security/detect-non-literal-fs-filename
    const stat = fs.statSync(real, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size > maxBytes) continue;
    // eslint-disable-next-line security/detect-non-literal-fs-filename
    return fs.readFileSync(real);
  }
  return undefined;
}

/**
 * Builds the file lookup used to check file references of one document.
 * `-f` / `map()` references are only probed for existence; contents are read
 * only through `readInWorkspace`, which never leaves the workspace folders.
 *
 * @param documentUri - URI of the config being validated.
 * @param workspaceRoots - Absolute paths of the open workspace folders.
 * @returns A lookup rooted at the config's directory and the workspace, or `undefined` when the document is not on disk.
 */
export function createFileLookup(documentUri: string, workspaceRoots: readonly string[]): FileLookup | undefined {
  const documentPath = uriToPath(documentUri);
  if (!documentPath) return undefined;
  const configDir = path.dirname(documentPath);
  const readRoots = workspaceRoots.some((root) => isInside(root, configDir))
    ? [configDir, ...workspaceRoots]
    : workspaceRoots;
  return {
    searchRoots: [configDir, ...workspaceRoots],
    exists: isFile,
    readInWorkspace: (reference, maxBytes) => readInside(readRoots, reference, maxBytes),
  };
}
