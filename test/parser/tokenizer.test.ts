import { it } from '@jest/globals';
import { Token } from '../../server/src/parser/ast';
import { scanLine } from '../../server/src/parser/tokenizer';

function values(line: string): string[] {
  const tokens: Token[] = [];
  scanLine(line, tokens);
  return tokens.map((t) => t.value);
}

describe('tokenizer', () => {
  it('finds no words on blank and comment-only lines', () => {
    expect(values('   ')).toEqual([]);
    expect(values('  # just a comment')).toEqual([]);
  });

  it('splits on whitespace and strips trailing comments', () => {
    expect(values('    bind *:80   ssl # listener')).toEqual(['bind', '*:80', 'ssl']);
  });

  it('keeps quoted values intact, unescaping and ignoring # inside quotes', () => {
    const line = `    http-response set-header X-A "a b # \\"c\\"" 'd e'`;
    expect(values(line)).toEqual(['http-response', 'set-header', 'X-A', 'a b # "c"', 'd e']);
  });

  it.each([
    ['    bind :443 \\', ['bind', ':443'], 'refused'],
    ['\\', [], 'refused'],
    ['    set "open \\', ['set', 'open \\'], 'refused'],
    ["    set 'open\\", ['set', 'open\\'], 'refused'],
    ['    set value\\', ['set', 'value\\'], 'literal'],
    ['    set value\\\\\\', ['set', 'value\\\\'], 'literal'],
    ['    set value\\\\', ['set', 'value\\'], undefined],
    ['    set value\\ ', ['set', 'value '], undefined],
    ['    bind :443 # note \\', ['bind', ':443'], undefined],
  ])('classifies the backslash that ends %j', (line, words, trailingBackslash) => {
    expect(values(line)).toEqual(words);
    expect(scanLine(line).trailingBackslash).toBe(trailingBackslash);
  });
});
