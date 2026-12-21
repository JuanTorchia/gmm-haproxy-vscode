import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { FileLookup, isInside, ReadFile, referenceCandidates } from './validation/rules/shared';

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
  try {
    // Existence probe only; missingFileRule confines candidates to the config directory and workspace roots.
    // eslint-disable-next-line security/detect-non-literal-fs-filename
    return fs.statSync(absolutePath, { throwIfNoEntry: false })?.isFile() ?? false;
  } catch {
    // EACCES (a file below /etc/haproxy/private, say): not accessible, so not found.
    return false;
  }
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

/** Reads a regular file of at most `maxBytes`; size check and read share one descriptor. */
function readSmallFile(file: string, maxBytes: number): Buffer | undefined {
  let fd: number | undefined;
  try {
    // Callers confine `file` to the workspace unless the user allowed reads outside it.
    // eslint-disable-next-line security/detect-non-literal-fs-filename
    fd = fs.openSync(file, 'r');
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > maxBytes) return undefined;
    // Reads the descriptor opened above, not a path.
    // eslint-disable-next-line security/detect-non-literal-fs-filename
    return fs.readFileSync(fd);
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/**
 * Reads the first candidate of `reference` under `roots` whose real path (symlinks
 * resolved) is still inside one of them. Absolute references are never read as-is.
 */
function readInside(roots: readonly string[], reference: string, maxBytes: number): ReadFile | undefined {
  const realRoots = roots.map(realPath).filter((r): r is string => r !== undefined);
  for (const candidate of referenceCandidates(reference, roots)) {
    const real = realPath(candidate);
    if (!real || !realRoots.some((root) => isInside(root, real))) continue;
    const contents = readSmallFile(real, maxBytes);
    if (contents) return { path: real, contents };
  }
  return undefined;
}

/** The reference as HAProxy would open it on this machine: absolute, or relative to the config. */
function readAsWritten(configDir: string, reference: string, maxBytes: number): ReadFile | undefined {
  const file = path.resolve(configDir, reference);
  const contents = readSmallFile(file, maxBytes);
  return contents ? { path: file, contents } : undefined;
}

/**
 * Builds the file lookup used to check file references of one document.
 * `-f` / `map()` references are only probed for existence; contents are read
 * only through `readReferenced`, which stays inside the workspace folders unless
 * the caller passes the user's opt-in.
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
    readReferenced: (reference, maxBytes, allowOutsideWorkspace = false) =>
      readInside(readRoots, reference, maxBytes) ??
      (allowOutsideWorkspace ? readAsWritten(configDir, reference, maxBytes) : undefined),
  };
}
