import { HaproxyParser } from '../../server/src/parser/parser';
import { CompletionProvider } from '../../server/src/completion/completionProvider';
import { VersionRegistry } from '../../server/src/registry/versionRegistry';
import { CompletionItemKind } from '../__mocks__/vscode-languageserver';

const parser = new HaproxyParser();
const registry = new VersionRegistry();

function completeUpdate(linePrefix: string, section = 'dynamic-update') {
  const doc = parser.parse(`${section}\n${linePrefix}\n`, 'test://completion');
  return new CompletionProvider(registry, '3.2').provideCompletions(doc, { line: 1, character: linePrefix.length }, linePrefix);
}

describe('CompletionProvider — dynamic-update update keywords', () => {
  it('offers update keywords after `update `, required ones first', () => {
    const items = completeUpdate('    update ');
    const labels = items.map((i) => i.label);
    expect(labels).toEqual(expect.arrayContaining(['id', 'url', 'delay', 'xdelay', 'purge', 'tls-ticket-keys', 'ssl']));
    items.forEach((i) => expect(i.kind).toBe(CompletionItemKind.Property));
    const sorted = [...items].sort((a, b) => (a.sortText ?? '').localeCompare(b.sortText ?? ''));
    expect(sorted.slice(0, 2).map((i) => i.label).sort()).toEqual(['id', 'url']);
  });

  it('offers keywords again once a value is complete', () => {
    expect(completeUpdate('    update id /etc/hapee/a.map ').map((i) => i.label)).toContain('url');
    expect(completeUpdate('    update id /etc/hapee/a.map de').map((i) => i.label)).toContain('delay');
  });

  it('offers nothing while a keyword expects a value', () => {
    expect(completeUpdate('    update id ')).toHaveLength(0);
    expect(completeUpdate('    update id /a.map xdelay 5m 5s ')).toHaveLength(0);
  });

  it('marks keywords as HAProxy Enterprise in the documentation', () => {
    const id = completeUpdate('    update ').find((i) => i.label === 'id');
    expect((id?.documentation as { value: string }).value).toContain('HAProxy Enterprise');
  });

  it('does not offer update keywords outside dynamic-update', () => {
    expect(completeUpdate('    update ', 'backend web').map((i) => i.label)).not.toContain('tls-ticket-keys');
  });
});
