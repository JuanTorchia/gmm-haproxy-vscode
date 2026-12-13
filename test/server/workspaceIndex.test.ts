import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import { HaproxyParser } from '../../server/src/parser/parser';
import { HaproxyDocument } from '../../server/src/parser/ast';
import { ValidationProvider } from '../../server/src/validation/validator';
import { VersionRegistry } from '../../server/src/registry/versionRegistry';
import { WorkspaceIndex } from '../../server/src/workspaceIndex';
import { Diagnostic } from '../__mocks__/vscode-languageserver';

const parser = new HaproxyParser();
const registry = new VersionRegistry();
const confD = path.resolve(__dirname, '../fixtures/conf.d');
const FILES = ['00-global.cfg', '10-frontend.cfg', '20-backends.cfg'];

function parseFile(name: string, text = fs.readFileSync(path.join(confD, name), 'utf8')): HaproxyDocument {
  return parser.parse(text, pathToFileURL(path.join(confD, name)).href);
}

function messages(doc: HaproxyDocument, index?: WorkspaceIndex, open = new Map<string, HaproxyDocument>()): string[] {
  const workspace = index?.symbolsFor(doc.uri, [confD], open);
  const diags = new ValidationProvider(registry, '3.2', { workspace }).validate(doc) as Diagnostic[];
  return diags.map((d) => d.message);
}

describe('WorkspaceIndex — config split across conf.d files', () => {
  for (const name of FILES) {
    it(`reports nothing for ${name}`, () => {
      expect(messages(parseFile(name), new WorkspaceIndex())).toEqual([]);
    });
  }

  it('reproduces the false positives without the index', () => {
    const all = FILES.flatMap((name) => messages(parseFile(name)));
    expect(all.filter((m) => m.includes("no defaults section named 'web'"))).toHaveLength(3);
    expect(all.filter((m) => m.includes('no backend or listen section'))).toHaveLength(2);
    expect(all.filter((m) => m.includes('never referenced'))).toHaveLength(3);
  });

  it('prefers the open document over its file on disk', () => {
    const frontend = parseFile('10-frontend.cfg', 'frontend fe from web\n    bind :80\n    default_backend app\n');
    const open = new Map([[frontend.uri, frontend]]);
    const backends = messages(parseFile('20-backends.cfg'), new WorkspaceIndex(), open);
    expect(backends).toEqual([expect.stringContaining("Backend 'api' is never referenced")]);
  });

  it('still reports names no config of the workspace defines', () => {
    const doc = parseFile('10-frontend.cfg', 'frontend fe from web\n    bind :80\n    use_backend ghost\n');
    expect(messages(doc, new WorkspaceIndex())).toEqual([expect.stringContaining("'ghost' is referenced by 'use_backend'")]);
  });

  it('has nothing to offer outside the workspace folders', () => {
    const index = new WorkspaceIndex();
    expect(index.symbolsFor(parseFile('10-frontend.cfg').uri, ['/nowhere'], new Map())).toBeUndefined();
    expect(index.symbolsFor('untitled:Untitled-1', [confD], new Map())).toBeUndefined();
  });
});
