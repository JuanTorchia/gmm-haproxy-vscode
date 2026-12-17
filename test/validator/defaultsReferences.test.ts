import { HaproxyDocument } from '../../server/src/parser/ast';
import { collectConfigSymbols } from '../../server/src/validation/configSymbols';
import { ValidationProvider } from '../../server/src/validation/validator';
import { VersionRegistry } from '../../server/src/registry/versionRegistry';
import { Diagnostic, DiagnosticSeverity } from '../__mocks__/vscode-languageserver';
import { linesOf, parseLines } from './lintHelpers';

const registry = new VersionRegistry();
const TIMEOUTS = ['    timeout connect 5s', '    timeout client 30s', '    timeout server 30s'];

function validate(doc: HaproxyDocument, version = '3.4', others?: HaproxyDocument): Diagnostic[] {
  const workspace = others && collectConfigSymbols(others);
  return new ValidationProvider(registry, version, { workspace }).validate(doc) as Diagnostic[];
}

function unreferenced(doc: HaproxyDocument, others?: HaproxyDocument): Diagnostic[] {
  return validate(doc, '3.4', others).filter((d) => d.message.includes('Defaults profile'));
}

function mixed(doc: HaproxyDocument, version?: string): Diagnostic[] {
  return validate(doc, version).filter((d) => d.message.includes('both explicitly'));
}

describe('unreferenced named defaults', () => {
  it('reports nothing for a config whose proxies inherit the named defaults implicitly', () => {
    expect(validate(parseLines(
      'defaults web', '    mode http', ...TIMEOUTS,
      'frontend fe', '    bind :80', '    default_backend be',
      'backend be', '    server s1 127.0.0.1:8081',
    ))).toEqual([]);
  });

  for (const proxy of ['frontend', 'backend', 'listen']) {
    it(`counts a following ${proxy} without 'from' as a use`, () => {
      expect(unreferenced(parseLines('defaults web', ...TIMEOUTS, `${proxy} p`))).toEqual([]);
    });
  }

  it('only credits the last defaults section above the proxy', () => {
    const doc = parseLines('defaults old', ...TIMEOUTS, 'defaults web', ...TIMEOUTS, 'frontend fe', '    bind :80');
    expect(unreferenced(doc).map((d) => d.message)).toEqual([expect.stringContaining("'old'")]);
  });

  it('does not credit the last defaults when every proxy below uses from', () => {
    const doc = parseLines('defaults web', ...TIMEOUTS, 'defaults spare', ...TIMEOUTS, 'frontend fe from web', '    bind :80');
    expect(unreferenced(doc).map((d) => d.message)).toEqual([expect.stringContaining("'spare'")]);
  });

  it('does not credit a defaults section written below the proxy', () => {
    const doc = parseLines('frontend fe', '    bind :80', 'defaults web', ...TIMEOUTS);
    expect(linesOf(unreferenced(doc, parseLines('global')))).toEqual([3]);
  });

  it('does not count sections that inherit no defaults', () => {
    const doc = parseLines('defaults web', ...TIMEOUTS, 'defaults', ...TIMEOUTS, 'resolvers dns', '    nameserver a 10.0.0.1:53');
    expect(linesOf(unreferenced(doc))).toEqual([1]);
  });

  describe('split configs', () => {
    const base = parseLines('defaults first', ...TIMEOUTS, 'defaults web', ...TIMEOUTS);

    it('counts a proxy of another file that has no defaults above it, for the last defaults only', () => {
      const other = parseLines('frontend fe', '    bind :80');
      expect(unreferenced(base, other).map((d) => d.message)).toEqual([expect.stringContaining("'first'")]);
    });

    it('does not count a proxy of another file that has its own defaults', () => {
      const other = parseLines('defaults', ...TIMEOUTS, 'frontend fe', '    bind :80');
      expect(unreferenced(base, other)).toHaveLength(2);
    });
  });
});

describe('defaults used both explicitly and implicitly', () => {
  const doc = parseLines(
    'defaults web', ...TIMEOUTS,
    'frontend fe from web', '    bind :80',
    'backend be', '    server s1 127.0.0.1:8081',
  );

  it('warns once on the defaults section, as HAProxy does since 2.6', () => {
    for (const version of ['2.6', '3.4']) {
      const diags = mixed(doc, version);
      expect(linesOf(diags)).toEqual([1]);
      expect(diags[0]?.severity).toBe(DiagnosticSeverity.Warning);
      expect(diags[0]?.message).toContain("backend 'be'");
    }
  });

  it('stays silent for 2.4, which does not warn', () => {
    expect(mixed(doc, '2.4')).toEqual([]);
  });

  it('accepts a separate last defaults reserved for implicit uses', () => {
    expect(mixed(parseLines(
      'defaults web', ...TIMEOUTS, 'defaults common', ...TIMEOUTS,
      'frontend fe from web', '    bind :80',
      'backend be', '    server s1 127.0.0.1:8081',
    ))).toEqual([]);
  });
});
