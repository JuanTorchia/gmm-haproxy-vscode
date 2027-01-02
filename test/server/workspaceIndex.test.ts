import fs from 'fs';
import os from 'os';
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

  it('reads nothing outside the workspace folders', () => {
    const index = new WorkspaceIndex();
    const symbols = index.symbolsFor(parseFile('10-frontend.cfg').uri, ['/nowhere'], new Map());
    expect(symbols?.backends.size).toBe(0);
    expect(index.symbolsFor('untitled:Untitled-1', [confD], new Map())).toBeUndefined();
  });
});

describe('WorkspaceIndex — names defined outside the file', () => {
  const MAIN = 'global\ndefaults\n    timeout connect 5s\n    timeout server 5s\nbackend app\n    server s app:80 resolvers dns\n';
  const DNS = 'resolvers dns\n    nameserver a 127.0.0.1:53\n';
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-names-'));
  });
  afterEach(() => fs.rmSync(root, { recursive: true }));

  /** Messages about the `dns` section for `haproxy.cfg` next to `files`, opened with or without its folder. */
  function missing(files: Readonly<Record<string, string>>, roots = [root]): string[] {
    for (const [name, text] of Object.entries({ 'haproxy.cfg': MAIN, ...files })) {
      fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      fs.writeFileSync(path.join(root, name), text);
    }
    const doc = parser.parse(MAIN, pathToFileURL(path.join(root, 'haproxy.cfg')).href);
    const workspace = new WorkspaceIndex().symbolsFor(doc.uri, roots, new Map());
    const diags = new ValidationProvider(registry, '3.2', { workspace }).validate(doc) as Diagnostic[];
    return diags.map((d) => d.message).filter((m) => m.includes("section 'dns'"));
  }

  it('reports a name no file defines, whether the folder is open or not', () => {
    const files = { 'errors/503.http': '', 'haproxy.cfg.bak': DNS, 'haproxy.cfg.j2': DNS };
    expect(missing(files)).toHaveLength(1);
    expect(missing(files, [])).toHaveLength(1);
  });

  for (const [name, text] of [
    ['conf.d/dns.cfg', DNS], ['dns.conf', DNS], ['conf.d/dns.cfg.j2', DNS], ['deep/er/dns.cfg', DNS],
    ['conf.d/dns.cfg.j2', 'resolvers {{ name }}\n'], ['more.cfg', 'global\n{{ extra_sections }}\n'],
    ['big.cfg', `${DNS}${'#'.repeat(600 * 1024)}`],
  ] as const) {
    it(`finds or assumes it in ${name}: ${text.slice(0, 30)}`, () => {
      expect(missing({ [name]: text })).toEqual([]);
    });
  }

  it('reports it when the other files belong to another program or define other names', () => {
    expect(missing({ 'nginx.conf': 'events {\n}\n', 'other.cfg': 'resolvers other\n' })).toHaveLength(1);
  });

  it('assumes nothing about other configs outside the workspace', () => {
    expect(missing({ 'conf.d/other.cfg': 'resolvers other\n' }, [])).toEqual([]);
  });

  (process.platform === 'win32' ? it.skip : it)('does not follow links', () => {
    fs.symlinkSync('/nowhere', path.join(root, 'conf.d'));
    expect(missing({})).toEqual([]);
  });
});
