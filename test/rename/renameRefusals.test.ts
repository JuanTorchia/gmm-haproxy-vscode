import fs from 'fs';
import os from 'os';
import path from 'path';
import { pathToFileURL } from 'url';
import { HaproxyParser } from '../../server/src/parser/parser';
import { RenameError, RenameProvider } from '../../server/src/rename/renameProvider';
import { WorkspaceIndex } from '../../server/src/workspaceIndex';

const provider = new RenameProvider();

/** Files edited by renaming the first `|`-marked name of `files[start]`; the marker is removed before parsing. */
function rename(files: Record<string, string>, start: string, newName: string): string[] {
  const docs = Object.entries(files).map(([file, text]) =>
    new HaproxyParser().parse(text.replaceAll('|', ''), `file:///w/${file}`));
  const before = (files[start] ?? '').split('|')[0] ?? '';
  const position = { line: before.split('\n').length - 1, character: before.length - (before.lastIndexOf('\n') + 1) };
  const doc = docs.find((d) => d.uri.endsWith(`/w/${start}`));
  if (!doc) throw new Error(start);
  const related = (): typeof docs => docs.filter((d) => d !== doc);
  const edit = provider.provideRename(doc, position, newName, related);
  expect(provider.prepareRename(doc, position, related) === null).toBe(edit === null);
  return Object.keys(edit?.changes ?? {}).map((uri) => uri.replace('file:///w/', '')).sort();
}

const one = (text: string, newName: string): string[] => rename({ 'haproxy.cfg': text }, 'haproxy.cfg', newName);

describe('renames that would break the config are refused', () => {
  it('a name another proxy already has', () => {
    const text = 'frontend web\n    default_backend |api\nbackend api\nbackend canary\n';
    expect(() => one(text, 'canary')).toThrow(/A backend named 'canary' already exists at w\/haproxy\.cfg:4/);
    expect(() => one(text, 'web')).toThrow(/A frontend named 'web' already exists/);
    expect(one(text, 'API')).toEqual(['haproxy.cfg']);
  });

  it('a name another file of the same config already has', () => {
    const files = { 'a.cfg': 'backend |api\n', 'b.cfg': 'frontend f\n    use_backend api\nbackend canary\n' };
    expect(() => rename(files, 'a.cfg', 'canary')).toThrow(/already exists at w\/b\.cfg:3/);
  });

  it('a server or ACL name taken in the section, by a template or by a predefined ACL', () => {
    expect(() => one('backend b\n    server |s1 :1\n    server s2 :2\n', 's2')).toThrow(RenameError);
    expect(() => one('backend b\n    server |s1 :1\n    server-template web 1-3 :2\n', 'web2')).toThrow(RenameError);
    expect(() => one('frontend f\n    acl |a path /\n    http-request deny if a TRUE\n', 'TRUE')).toThrow(RenameError);
  });

  it('a name HAProxy cannot parse', () => {
    for (const name of ['', 'two words', 'a#b', 'a/b', '"q"', 'be_%[src]']) {
      expect(() => one('backend |b\n', name)).toThrow(/not a valid HAProxy name/);
    }
    expect(() => one('frontend f\n    acl |a path /\n', 'or')).toThrow(/not a valid HAProxy name/);
    expect(() => one('cache |c\n', 'c'.repeat(33))).toThrow(/32 characters/);
  });

  it('a name split by quotes inside a larger word', () => {
    const text = 'backend |st\n    http-request deny if { src_conn_cur(s"t") gt 1 }\n';
    expect(() => one(text, 'x')).toThrow(/quotes or escapes split the name/);
  });

  it('a name nothing defines, such as a predefined ACL', () => {
    expect(one('frontend f\n    http-request deny if |TRUE\n', 'x')).toEqual([]);
    expect(one('frontend f\n    use_backend |ghost\n', 'x')).toEqual([]);
  });
});

describe('independent configs in one workspace', () => {
  const frontend = 'frontend f\n    use_backend api\n';

  it('leaves alone a config that defines the name itself', () => {
    const files = { 'a.cfg': `${frontend}backend |api\n`, 'b.cfg': `${frontend}backend api\nbackend new\n` };
    expect(rename(files, 'a.cfg', 'new')).toEqual(['a.cfg']);
  });

  it('binds a reference to the nearest definition', () => {
    const files = {
      'prod/fe.cfg': frontend, 'prod/be.cfg': 'backend |api\n', 'staging/fe.cfg': frontend, 'staging/be.cfg': 'backend api\n',
    };
    expect(rename(files, 'prod/be.cfg', 'new')).toEqual(['prod/be.cfg', 'prod/fe.cfg']);
  });

  it('measures distance whatever way the editor spells the drive of an open document', () => {
    const parse = (uri: string, text: string): ReturnType<HaproxyParser['parse']> => new HaproxyParser().parse(text, uri);
    const open = parse('file:///c%3A/w/prod/fe.cfg', frontend);
    const disk = ['w/prod', 'w'].map((dir) => parse(`file:///C:/${dir}/be.cfg`, 'backend api\n'));
    const edit = provider.provideRename(open, { line: 1, character: 17 }, 'new', () => disk);
    expect(Object.keys(edit?.changes ?? {})).toEqual([open.uri, 'file:///C:/w/prod/be.cfg']);
  });

  it('refuses when a shared file may refer to either definition', () => {
    const files = { 'common/fe.cfg': frontend, 'prod/be.cfg': 'backend |api\n', 'staging/be.cfg': 'backend api\n' };
    expect(() => rename(files, 'prod/be.cfg', 'new')).toThrow(/common\/fe\.cfg:2 may refer to prod\/be\.cfg:1 and staging\/be\.cfg:1/);
  });
});

describe('WorkspaceIndex.documentsFor', () => {
  let root = '';
  const write = (file: string, text: string): string => {
    fs.writeFileSync(path.join(root, file), text);
    return pathToFileURL(path.join(root, file)).href;
  };

  beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'haproxy-index-')); });
  afterEach(() => fs.rmSync(root, { recursive: true }));

  it('reads configs from disk, prefers open documents and skips other formats', () => {
    const start = write('a.cfg', 'backend a\n');
    write('b.cfg', 'backend b\n');
    write('setup.cfg', '[metadata]\nname = x\n');
    const open = new HaproxyParser().parse('backend edited\n', write('c.cfg', 'backend c\n'));
    const { documents, incomplete } = new WorkspaceIndex().documentsFor(start, [root], new Map([[open.uri, open]]));
    expect(documents.flatMap((d) => d.sections.map((s) => s.name)).sort()).toEqual(['b', 'edited']);
    expect(incomplete).toBe(false);
  });

  it('says when a config was too long to check', () => {
    const start = write('a.cfg', 'backend a\n');
    write('big.cfg', `backend b\n${'\n'.repeat(10_001)}`);
    expect(new WorkspaceIndex().documentsFor(start, [root], new Map())).toEqual({ documents: [], incomplete: true });
  });

  it('has nothing to offer outside the workspace folders', () => {
    expect(new WorkspaceIndex().documentsFor('untitled:x', [root], new Map())).toEqual({ documents: [], incomplete: false });
  });
});
