import fs from 'fs';
import os from 'os';
import path from 'path';
import { pathToFileURL } from 'url';
import { createFileLookup, uriToPath } from '../../server/src/fileLookup';

describe('fileLookup', () => {
  const fixture = path.resolve(__dirname, '../fixtures/basic.cfg');

  it('converts only file URIs to paths', () => {
    expect(uriToPath(pathToFileURL(fixture).href)).toBe(fixture);
    expect(uriToPath('untitled:Untitled-1')).toBeUndefined();
  });

  it('roots the lookup at the config directory, then the workspace', () => {
    const lookup = createFileLookup(pathToFileURL(fixture).href, ['/workspace']);
    expect(lookup?.searchRoots).toEqual([path.dirname(fixture), '/workspace']);
    expect(lookup?.exists(fixture)).toBe(true);
    expect(lookup?.exists(path.dirname(fixture))).toBe(false);
    expect(lookup?.exists(path.join(path.dirname(fixture), 'missing.map'))).toBe(false);
  });

  it('has no lookup for documents that are not on disk', () => {
    expect(createFileLookup('untitled:Untitled-1', [])).toBeUndefined();
  });

  describe('readReferenced', () => {
    let tmp: string;
    let workspace: string;
    let outside: string;
    let symlinks = true;

    beforeAll(() => {
      tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'haproxy-lookup-'));
      workspace = path.join(tmp, 'ws');
      outside = path.join(tmp, 'outside');
      fs.mkdirSync(path.join(workspace, 'haproxy', 'certs'), { recursive: true });
      fs.mkdirSync(outside);
      fs.writeFileSync(path.join(workspace, 'haproxy', 'haproxy.cfg'), 'global\n');
      fs.writeFileSync(path.join(workspace, 'haproxy', 'certs', 'site.pem'), 'inside');
      fs.writeFileSync(path.join(outside, 'secret.pem'), 'outside');
      try {
        fs.symlinkSync(path.join(outside, 'secret.pem'), path.join(workspace, 'haproxy', 'certs', 'link.pem'));
      } catch {
        symlinks = false; // Windows without developer mode
      }
    });

    afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

    const lookupFor = (roots: string[]) =>
      createFileLookup(pathToFileURL(path.join(workspace, 'haproxy', 'haproxy.cfg')).href, roots);

    it('reads relative and production-style references inside the workspace', () => {
      const lookup = lookupFor([workspace]);
      expect(lookup?.readReferenced?.('certs/site.pem', 1024)?.contents.toString()).toBe('inside');
      expect(lookup?.readReferenced?.('/etc/haproxy/certs/site.pem', 1024)?.contents.toString()).toBe('inside');
    });

    it('never follows a symlink out of the workspace or reads absolute paths as-is', () => {
      const lookup = lookupFor([workspace]);
      if (symlinks) expect(lookup?.readReferenced?.('certs/link.pem', 1024)).toBeUndefined();
      expect(lookup?.readReferenced?.(path.join(outside, 'secret.pem'), 1024)).toBeUndefined();
    });

    it('skips files above the size limit', () => {
      expect(lookupFor([workspace])?.readReferenced?.('certs/site.pem', 3)).toBeUndefined();
    });

    it('reads outside the workspace only with the opt-in', () => {
      const lookup = lookupFor([workspace]);
      const secret = path.join(outside, 'secret.pem');
      expect(lookup?.readReferenced?.(secret, 1024, true)?.contents.toString()).toBe('outside');
      expect(lookup?.readReferenced?.('certs/site.pem', 1024, true)?.path).toBe(fs.realpathSync(path.join(workspace, 'haproxy', 'certs', 'site.pem')));
    });

    it('reads nothing when the config is outside every workspace folder', () => {
      expect(lookupFor([outside])?.readReferenced?.('certs/site.pem', 1024)).toBeUndefined();
    });
  });
});
