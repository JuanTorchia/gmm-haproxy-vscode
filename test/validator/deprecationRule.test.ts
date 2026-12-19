import { HaproxyParser } from '../../server/src/parser/parser';
import { ValidationProvider } from '../../server/src/validation/validator';
import { VersionRegistry } from '../../server/src/registry/versionRegistry';
import { Diagnostic, DiagnosticSeverity } from '../__mocks__/vscode-languageserver';

const parser = new HaproxyParser();
const registry = new VersionRegistry();

/** Diagnostics produced for a config, restricted to directive deprecation warnings. */
function deprecationDiags(text: string, version = '3.2'): Diagnostic[] {
  const doc = parser.parse(text, 'test://deprecation');
  const validator = new ValidationProvider(registry, version);
  return (validator.validate(doc) as Diagnostic[]).filter((d) => /^'[^']+' is deprecated since/.test(d.message));
}

const inHttpBackend = (line: string): string => `backend b\n    mode http\n    ${line}\n`;

describe('directive deprecation rule', () => {
  it('warns on a deprecated directive', () => {
    const diags = deprecationDiags(inHttpBackend('option accept-invalid-http-response'));
    expect(diags).toHaveLength(1);
    expect(diags[0]?.severity).toBe(DiagnosticSeverity.Warning);
  });

  it('names the resolved directive and the version it was deprecated in', () => {
    const msg = deprecationDiags(inHttpBackend('option accept-invalid-http-response'))[0]?.message ?? '';
    expect(msg).toContain("'option accept-invalid-http-response'");
    expect(msg).toContain('deprecated since HAProxy 3.1');
    expect(msg).not.toContain('no longer documented');
    expect(msg).toContain("Use 'option accept-unsafe-violations-in-http-response' instead.");
  });

  it('underlines the keyword', () => {
    const range = deprecationDiags(inHttpBackend('option accept-invalid-http-response'))[0]?.range;
    expect(range?.start.line).toBe(2);
    expect(range?.start.character).toBe(4);
    expect(range?.end.character).toBe(10);
  });

  it('stays silent on a current directive', () => {
    expect(deprecationDiags(inHttpBackend('option httplog'))).toHaveLength(0);
    expect(deprecationDiags(inHttpBackend('balance roundrobin'))).toHaveLength(0);
  });

  it('stays silent on directives the 3.5 manual documents as current', () => {
    for (const version of ['2.4', '3.2', '3.5']) {
      expect(deprecationDiags(inHttpBackend('option httpclose'), version)).toEqual([]);
      expect(deprecationDiags(inHttpBackend('errorloc 503 https://example.com/down'), version)).toEqual([]);
      expect(deprecationDiags('global\n    tune.ssl.default-dh-param 2048\n', version)).toEqual([]);
    }
  });

  it('warns on compression direction from 3.4, where the manual deprecates it', () => {
    expect(deprecationDiags(inHttpBackend('compression direction both'), '3.2')).toEqual([]);
    const msg = deprecationDiags(inHttpBackend('compression direction both'), '3.4')[0]?.message ?? '';
    expect(msg).toContain("'compression direction' is deprecated since HAProxy 3.4");
  });

  it('does not report deprecated actions — those belong to the action rule', () => {
    // The action warning uses the same wording but sits on the action, not the keyword.
    const onKeyword = deprecationDiags('frontend f\n    http-request set-mark 0x1\n').filter(
      (d) => d.range.start.character === 4
    );
    expect(onKeyword).toHaveLength(0);
  });
});

describe('keyword reused by a special section', () => {
  const inSection = (section: string): string => `${section}\n    trace h2 sink stderr level developer\n`;

  it('accepts trace in traces', () => {
    expect(deprecationDiags(inSection('traces'), '3.4')).toEqual([]);
  });

  it('still warns on trace in global', () => {
    expect(deprecationDiags(inSection('global'), '3.4')).toHaveLength(1);
  });
});
