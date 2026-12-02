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
});
