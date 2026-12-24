import { it } from '@jest/globals';
import { HaproxyParser } from '../../server/src/parser/parser';
import { DefinitionProvider } from '../../server/src/definition/definitionProvider';

const parser = new HaproxyParser();
const uri = 'file:///haproxy.cfg';
const prefix = '    log-format ';

describe('HAProxy 3.5 §2.2 quoting and escaping', () => {
  it.each([
    '%{+Q}o\\ %t\\ %s\\ %{-Q}r',
    '"%{+Q}o %t %s %{-Q}r"',
    "'%{+Q}o %t %s %{-Q}r'",
    '"%{+Q}o %t"\' %s %{-Q}r\'',
    '"%{+Q}o %t"\' %s\'\\ %{-Q}r',
  ])('reads %s as one argument with its full source range', (source) => {
    const line = prefix + source;
    const doc = parser.parse('frontend f\n' + line + ' # comment', uri);
    expect(doc.sections[0]?.directives[0]?.args).toEqual([expect.objectContaining({
      value: '%{+Q}o %t %s %{-Q}r',
      range: { startLine: 1, startCharacter: prefix.length, endLine: 1, endCharacter: line.length },
    })]);
  });

  it('maps each decoded character to its source column only when quoting shifts them', () => {
    const args = parser.parse('frontend f\n    use_backend "a b"\\ c plain', uri).sections[0]?.directives[0]?.args;
    expect(args?.[0]).toMatchObject({ value: 'a b c', sourceColumns: [17, 18, 19, 21, 23] });
    expect(args?.[1]).not.toHaveProperty('sourceColumns');
  });

  it.each([
    ['foo\\#bar', 'foo#bar'],
    ['foo#comment\\', 'foo'],
    ['foo\\\\#comment', 'foo\\'],
    ['foo\\\\', 'foo\\'],
    ['foo\\\\\\#bar # comment', 'foo\\#bar'],
    ['foo\\ ', 'foo '],
    ['foo\\\t', 'foo\t'],
    ['"foo#bar"', 'foo#bar'],
    ["'foo\\'#comment", 'foo\\'],
    ['"unfinished\\', 'unfinished\\'],
  ])('keeps backend b navigable after %j', (source, expected) => {
    const lines = ['frontend f', '    default_backend b', prefix + source, 'backend b', '    mode http'];
    const doc = parser.parse(lines.join('\r\n'), uri);
    expect(doc.sections.map((section) => section.name)).toEqual(['f', 'b']);
    const directive = doc.sections[0]?.directives[1];
    expect(directive?.args.map((a) => a.value)).toEqual([expected]);
    expect(directive?.range.endCharacter).toBe(prefix.length + source.length);
    expect(new DefinitionProvider().provideDefinition(doc, { line: 1, character: 20 })).toEqual({
      uri, range: { start: { line: 3, character: 8 }, end: { line: 3, character: 9 } },
    });
  });

  it('keeps empty words and literal backslashes, and decodes supported escapes once', () => {
    const source = '"" \'\' a"b c"d \\n\\r\\t\\x23 \\"\\\' \\1 "\\$" \'\\n\\#\'';
    const doc = parser.parse('frontend f\n' + prefix + source, uri);
    expect(doc.sections[0]?.directives[0]?.args.map((a) => a.value)).toEqual([
      '', '', 'ab cd', '\n\r\t#', '"\'', '\\1', '$', '\\n\\#',
    ]);
  });

  it('keeps native Windows separators literal in a strong-quoted certificate path', () => {
    const path = String.raw`C:\test configs\new\site.pem`;
    const doc = parser.parse(`frontend f\n    bind :443 ssl crt '${path}'`, uri);
    expect(doc.sections[0]?.directives[0]?.args[3]?.value).toBe(path);
  });

  it('keeps unfinished quote ranges within the physical line', () => {
    const line = prefix + '"a b  ';
    const doc = parser.parse('frontend f\n' + line, uri);
    expect(doc.sections[0]?.directives[0]?.args[0]?.range.endCharacter).toBe(line.length);
  });
});
