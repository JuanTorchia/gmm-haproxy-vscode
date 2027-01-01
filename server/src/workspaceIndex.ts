import * as fs from 'fs';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { HaproxyDocument } from './parser/ast';
import { HaproxyParser } from './parser/parser';
import { shouldSkipValidationForLineCount } from './documentSizePolicy';
import { hasConfigSections } from './configPresence';
import { createFileLookup, uriToPath } from './fileLookup';
import { isInside } from './validation/rules/shared';
import { ANY_NAME } from './validation/definedNames';
import { ConfigSymbols, collectConfigSymbols, mergeConfigSymbols } from './validation/configSymbols';

const CONFIG_EXTENSION = '.cfg';
const MAX_DEPTH = 6;
const MAX_ENTRIES_VISITED = 5000;
const MAX_CONFIG_FILES = 200;
const MAX_CONFIG_BYTES = 512 * 1024;
const LISTING_TTL_MS = 5000;
/** Entries looked at around a config for files that may be loaded with it. */
const MAX_NEIGHBOUR_ENTRIES = 1000;
/** Names HAProxy configs and their templates use besides `*.cfg`. */
const CONFIG_LIKE = /\.(?:cfg|conf)$/;
const TEMPLATE_EXTENSION = /\.(?:j2|jinja2?|tmpl|tpl|ctmpl|template|erb)$/;
/** Directories such as `conf.d`. */
const CONFIG_DIRECTORY = /\.d$/;
const SKIPPED_DIRECTORIES: ReadonlySet<string> = new Set(['node_modules', 'out', 'dist']);

interface CachedSymbols {
  readonly mtimeMs: number;
  readonly size: number;
  readonly symbols: ConfigSymbols | undefined;
}

interface Listing {
  readonly files: readonly string[];
  /** False when the workspace holds more than the index visits. */
  readonly complete: boolean;
}

/** Symbols of a config that cannot be read: it defines nothing the other checks can use, but any name may be in it. */
const UNREADABLE_CONFIG: ConfigSymbols = { ...mergeConfigSymbols([]), definedNames: new Set([ANY_NAME]) };

function readDirectory(dir: string): fs.Dirent[] {
  try {
    // Directories walked are confined to the workspace folders.
    // eslint-disable-next-line security/detect-non-literal-fs-filename
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

/** Configs that may be loaded together with a document. */
export interface RelatedDocuments {
  readonly documents: readonly HaproxyDocument[];
  /** Some config was too large or unreadable, or the workspace holds more than the index visits. */
  readonly incomplete: boolean;
}

/** Every `*.cfg` under `root`, breadth-first, within the depth, entry and file ceilings. */
function listConfigFiles(root: string): Listing {
  const files: string[] = [];
  let queue: string[] = [root];
  let visited = 0;
  for (let depth = 0; depth <= MAX_DEPTH && queue.length > 0; depth++) {
    const next: string[] = [];
    for (const dir of queue) {
      for (const entry of readDirectory(dir)) {
        if (++visited > MAX_ENTRIES_VISITED || files.length >= MAX_CONFIG_FILES) return { files, complete: false };
        const full = path.join(dir, entry.name);
        if (entry.isFile() && entry.name.endsWith(CONFIG_EXTENSION)) files.push(full);
        else if (entry.isDirectory() && !entry.name.startsWith('.') && !SKIPPED_DIRECTORIES.has(entry.name)) next.push(full);
      }
    }
    queue = next;
  }
  return { files, complete: queue.length === 0 };
}

/**
 * Files next to a config, or one directory below it, that HAProxy may load with it (`-f conf.d/`).
 * Backups (`haproxy.cfg.bak`) and templates of the config itself are left out.
 */
function neighbourFiles(config: string): Listing {
  const dir = path.dirname(config);
  const files: string[] = [];
  let visited = 0;
  let linked = false;
  const visit = (at: string, entries: readonly fs.Dirent[]): void => {
    for (const entry of entries) {
      const file = path.join(at, entry.name);
      const isConfig = CONFIG_LIKE.test(entry.name.replace(TEMPLATE_EXTENSION, '')) && !file.startsWith(config);
      visited++;
      if (entry.isFile() && isConfig) files.push(file);
      // A link may lead out of the workspace, so it is not followed.
      if (entry.isSymbolicLink() && (isConfig || CONFIG_DIRECTORY.test(entry.name))) linked = true;
    }
  };
  const entries = readDirectory(dir);
  visit(dir, entries);
  for (const entry of entries) {
    if (visited > MAX_NEIGHBOUR_ENTRIES) return { files, complete: false };
    if (entry.isDirectory() && !entry.name.startsWith('.')) visit(path.join(dir, entry.name), readDirectory(path.join(dir, entry.name)));
  }
  return { files, complete: !linked && visited <= MAX_NEIGHBOUR_ENTRIES };
}

function statFile(file: string): fs.Stats | undefined {
  try {
    // Listed by listConfigFiles, inside a workspace folder.
    // eslint-disable-next-line security/detect-non-literal-fs-filename
    return fs.statSync(file, { throwIfNoEntry: false });
  } catch {
    // EACCES: a directory that can be listed but not searched (a workspace rooted at / or /etc).
    return undefined;
  }
}

function readText(file: string): string | undefined {
  try {
    // Listed by listConfigFiles and below the size ceiling.
    // eslint-disable-next-line security/detect-non-literal-fs-filename
    return fs.readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
}

/** Keyed by path: editors spell the same file URI differently (`c%3A` vs `c:`). */
function indexByPath(openDocuments: ReadonlyMap<string, HaproxyDocument>): Map<string, HaproxyDocument> {
  const byPath = new Map<string, HaproxyDocument>();
  for (const [uri, doc] of openDocuments) {
    const file = uriToPath(uri);
    if (file) byPath.set(file, doc);
  }
  return byPath;
}

/**
 * Lightweight index of the HAProxy configs in the workspace folders, so a config split
 * across files (`haproxy -f conf.d/`) resolves `from`, backends and caches defined in
 * its siblings. Files are re-parsed only when their size or mtime changes; open
 * documents are taken from the editor instead of the disk.
 */
export class WorkspaceIndex {
  private readonly parser = new HaproxyParser();
  private readonly symbolsByFile = new Map<string, CachedSymbols>();
  private readonly listings = new Map<string, Listing & { readonly at: number }>();

  /**
   * @param now - Clock, injectable for tests.
   */
  constructor(private readonly now: () => number = Date.now) {}

  /**
   * Symbols of every other config in the workspace folder holding `documentUri`.
   *
   * @param documentUri - The config being validated; excluded from the result.
   * @param workspaceRoots - Absolute paths of the open workspace folders.
   * @param openDocuments - Parsed open documents by URI, preferred over their file on disk.
   * @returns Their merged symbols, or `undefined` when nothing else can be loaded with the document. Files outside the
   *          workspace folders are never read: when there are some next to the document, any name may be defined in them.
   */
  symbolsFor(
    documentUri: string,
    workspaceRoots: readonly string[],
    openDocuments: ReadonlyMap<string, HaproxyDocument>
  ): ConfigSymbols | undefined {
    const documentPath = uriToPath(documentUri);
    const root = documentPath && workspaceRoots.find((r) => isInside(r, documentPath));
    if (!documentPath) return undefined;
    const neighbours = neighbourFiles(documentPath);
    if (!root) return neighbours.files.length > 0 || !neighbours.complete ? UNREADABLE_CONFIG : undefined;
    const openByPath = indexByPath(openDocuments);
    const symbolsOf = (file: string): ConfigSymbols | undefined => {
      const open = openByPath.get(file);
      return open ? collectConfigSymbols(open, createFileLookup(open.uri, workspaceRoots)) : this.fileSymbols(file, workspaceRoots);
    };
    const { files, complete } = this.configFiles(root);
    const others = files.filter((file) => file !== documentPath).map(symbolsOf);
    // `*.conf` files and templates only add names: they may belong to another config or another program.
    const named = neighbours.files.filter((file) => !files.includes(file)).map(symbolsOf);
    return mergeConfigSymbols([
      ...others.filter((s) => s !== undefined),
      ...named.flatMap((s) => (s ? [{ ...mergeConfigSymbols([]), definedNames: s.definedNames }] : [])),
      ...(complete && neighbours.complete ? [] : [UNREADABLE_CONFIG]),
    ]);
  }

  /**
   * Every other config in the workspace folder holding `documentUri`, read afresh: a rename
   * edits them, so it cannot work from a cached listing.
   *
   * @param documentUri - The config being edited; excluded from the result.
   * @param workspaceRoots - Absolute paths of the open workspace folders.
   * @param openDocuments - Parsed open documents by URI, preferred over their file on disk.
   * @returns The parsed configs; none when the document is not inside a workspace folder.
   */
  documentsFor(
    documentUri: string,
    workspaceRoots: readonly string[],
    openDocuments: ReadonlyMap<string, HaproxyDocument>
  ): RelatedDocuments {
    const documentPath = uriToPath(documentUri);
    const root = documentPath && workspaceRoots.find((r) => isInside(r, documentPath));
    if (!documentPath || !root) return { documents: [], incomplete: false };
    const openByPath = indexByPath(openDocuments);
    const { files } = listConfigFiles(root);
    let incomplete = files.length >= MAX_CONFIG_FILES;
    const documents = [...openByPath].filter(([file]) => file !== documentPath && isInside(root, file)).map(([, doc]) => doc);
    for (const file of files) {
      if (file === documentPath || openByPath.has(file)) continue;
      const text = (statFile(file)?.size ?? Infinity) > MAX_CONFIG_BYTES ? undefined : readText(file);
      if (text === undefined || shouldSkipValidationForLineCount(text.split('\n').length)) {
        incomplete = true;
        continue;
      }
      const doc = this.parser.parse(text, pathToFileURL(file).href);
      if (hasConfigSections(doc, text)) documents.push(doc);
    }
    return { documents, incomplete };
  }

  private configFiles(root: string): Listing {
    const cached = this.listings.get(root);
    if (cached && this.now() - cached.at < LISTING_TTL_MS) return cached;
    const listing = listConfigFiles(root);
    this.listings.set(root, { at: this.now(), ...listing });
    return listing;
  }

  private fileSymbols(file: string, workspaceRoots: readonly string[]): ConfigSymbols | undefined {
    const stat = statFile(file);
    if (stat && !stat.isFile()) return undefined;
    if (!stat || stat.size > MAX_CONFIG_BYTES) return UNREADABLE_CONFIG;
    const cached = this.symbolsByFile.get(file);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached.symbols;
    const text = readText(file);
    const uri = pathToFileURL(file).href;
    if (text === undefined) return UNREADABLE_CONFIG;
    const doc = this.parser.parse(text, uri);
    const symbols = hasConfigSections(doc, text)
      ? collectConfigSymbols(doc, createFileLookup(uri, workspaceRoots))
      : undefined;
    this.symbolsByFile.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, symbols });
    return symbols;
  }
}
