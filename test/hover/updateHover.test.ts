import { HaproxyParser } from '../../server/src/parser/parser';
import { HoverProvider } from '../../server/src/hover/hoverProvider';
import { VersionRegistry } from '../../server/src/registry/versionRegistry';

const parser = new HaproxyParser();
const registry = new VersionRegistry();
const LINE = '    update id /etc/hapee/a.map map url http://192.0.2.1/a.map delay 5m';

function hoverAt(word: string, occurrence = 0): string {
  const doc = parser.parse(`dynamic-update\n${LINE}\n`, 'test://hover');
  let col = -1;
  for (let i = 0; i <= occurrence; i++) col = LINE.indexOf(word, col + 1);
  const h = new HoverProvider(registry, '3.2').provideHover(doc, { line: 1, character: col + 1 });
  return h ? (h.contents as { value: string }).value : '';
}

describe('HoverProvider — dynamic-update update keywords', () => {
  it('documents an update keyword', () => {
    const md = hoverAt(' delay ');
    expect(md).toContain('**`delay`** `<delay>`');
    expect(md).toContain('**Default:** 5m');
    expect(md).toContain('HAProxy Enterprise');
    expect(md).toContain('haproxy-enterprise/enterprise-modules/dynamic-updates');
  });

  it('marks required keywords', () => {
    expect(hoverAt(' id ')).toContain('**Required**');
  });

  it('does not hover values', () => {
    expect(hoverAt('/etc/hapee')).toBe('');
    expect(hoverAt(' 5m')).toBe('');
  });

  it('describes the update directive as HAProxy Enterprise', () => {
    expect(hoverAt('update')).toContain('HAProxy Enterprise (hapee-lb-update.so)');
  });
});
