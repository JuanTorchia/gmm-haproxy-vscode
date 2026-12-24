import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { HaproxyParser } from '../../server/src/parser/parser';
import { HaproxyDocument } from '../../server/src/parser/ast';
import { RenameProvider } from '../../server/src/rename/renameProvider';
import { spoeDocuments } from '../../server/src/rename/relatedConfigs';
import { createFileLookup } from '../../server/src/fileLookup';
import { WorkspaceIndex } from '../../server/src/workspaceIndex';
import { collectMentions } from '../../server/src/shared/symbolMentions';

/** File contents by path relative to the fixture directory. */
export type Files = Record<string, string>;

export interface Fixture {
  readonly name: string;
  readonly root: string;
  /** Argument of `haproxy -f`, relative to `root`. */
  readonly load: string;
}

const FIXTURES = path.resolve(__dirname, '../fixtures/rename');
export const FIXTURE_SETS: readonly Fixture[] = [
  { name: 'single', root: path.join(FIXTURES, 'single'), load: 'haproxy.cfg' },
  { name: 'split', root: path.join(FIXTURES, 'split'), load: 'conf.d' },
];

export interface NamedPosition {
  readonly file: string;
  readonly line: number;
  readonly character: number;
  readonly label: string;
}

export function readFiles(root: string): Files {
  const entries = fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile());
  return Object.fromEntries(entries.map((e) => {
    const full = path.join(e.parentPath, e.name);
    return [path.relative(root, full).split(path.sep).join('/'), fs.readFileSync(full, 'utf8')];
  }));
}

function parse(root: string, file: string): HaproxyDocument {
  const full = path.join(root, file);
  return new HaproxyParser().parse(fs.readFileSync(full, 'utf8'), pathToFileURL(full).href);
}

/** Every definition of the fixture, as a cursor position on its name. */
export function definitions(fixture: Fixture): NamedPosition[] {
  return Object.keys(readFiles(fixture.root)).filter((f) => f.endsWith('.cfg')).flatMap((file) =>
    collectMentions(parse(fixture.root, file)).filter((m) => m.isDefinition).map(({ role, name, token }) => ({
      file, line: token.range.startLine, character: token.range.startCharacter, label: `${role} ${name}`,
    })));
}

/** Renames the symbol at `at` the way the server does and returns the edited files. */
export function renameIn(fixture: Fixture, at: Omit<NamedPosition, 'label'>, newName: string): Files {
  const { root } = fixture;
  const doc = parse(root, at.file);
  const { documents } = new WorkspaceIndex().documentsFor(doc.uri, [root], new Map());
  const related = [...documents, ...spoeDocuments([doc, ...documents], (uri) => createFileLookup(uri, [root]))];
  const edit = new RenameProvider().provideRename(doc, at, newName, () => related);
  const files = readFiles(root);
  for (const [uri, edits] of Object.entries(edit?.changes ?? {})) {
    const file = path.relative(root, fileURLToPath(uri)).split(path.sep).join('/');
    const lines = (files[file] ?? '').split('\n');
    for (const { range, newText } of [...edits].sort((a, b) => b.range.start.character - a.range.start.character)) {
      const line = lines[range.start.line] ?? '';
      lines[range.start.line] = line.slice(0, range.start.character) + newText + line.slice(range.end.character);
    }
    files[file] = lines.join('\n');
  }
  return files;
}
