import { HaproxyParser } from '../../server/src/parser/parser';
import { ValidationProvider } from '../../server/src/validation/validator';
import { VersionRegistry } from '../../server/src/registry/versionRegistry';
import { Diagnostic, DiagnosticSeverity } from '../__mocks__/vscode-languageserver';

const parser = new HaproxyParser();
const registry = new VersionRegistry();

function validate(text: string, version = '3.5'): Diagnostic[] {
  return new ValidationProvider(registry, version).validate(parser.parse(text, 'test://dataplaneapi')) as Diagnostic[];
}

function messages(text: string, severity: DiagnosticSeverity, version = '3.5'): string[] {
  return validate(text, version).filter((d) => d.severity === severity).map((d) => String(d.message));
}

/** Constructs found in the haproxytech/dataplaneapi e2e configurations, which HAProxy 3.5 loads. */
describe('Data Plane API configurations', () => {
  describe('loggers section (3.5)', () => {
    const config = 'loggers applogs\n    log 127.0.0.1:514 local0\n    log 127.0.0.1:515 local1 notice\n';

    it('parses loggers as its own section', () => {
      expect(parser.parse(config, 'test://loggers').sections.map((s) => [s.type, s.name])).toEqual([['loggers', 'applogs']]);
    });

    it('accepts it on HAProxy 3.5', () => {
      expect(messages(config, DiagnosticSeverity.Error)).toEqual([]);
    });

    it('rejects its log lines before 3.5', () => {
      expect(messages(config, DiagnosticSeverity.Error, '3.4')).not.toEqual([]);
    });
  });

  describe('track-sc<N> beyond sc2', () => {
    const rules = 'frontend fe\n    mode http\n    bind :80\n    http-request track-sc5 src table t\n' +
      '    tcp-request content track-sc3 src table t\n';

    it('accepts any counter below tune.stick-counters', () => {
      expect(messages(`global\n    tune.stick-counters 6\n\n${rules}`, DiagnosticSeverity.Error)).toEqual([]);
    });

    it('rejects a counter HAProxy does not allocate, naming the setting to raise', () => {
      const found = messages(`global\n    tune.stick-counters 4\n\n${rules}`, DiagnosticSeverity.Error);
      expect(found).toEqual([
        "'track-sc5' needs at least 6 stick counters, but 'tune.stick-counters' is 4. Raise 'tune.stick-counters' in the global section or use track-sc0 to track-sc3.",
      ]);
    });

    it('uses the default of 3 counters when the global section does not set it', () => {
      const found = messages(`global\n    maxconn 100\n\n${rules}`, DiagnosticSeverity.Error);
      expect(found).toHaveLength(2);
      expect(found[0]).toContain("'tune.stick-counters' is 3 (the default)");
    });

    it('does not guess for a fragment without a global section', () => {
      expect(messages(rules, DiagnosticSeverity.Error)).toEqual([]);
    });

    it('rejects track-sc3 before 2.8, which has no tune.stick-counters', () => {
      const config = 'frontend fe\n    mode http\n    bind :80\n    http-request track-sc3 src\n';
      expect(messages(`global\n    maxconn 1\n\n${config}`, DiagnosticSeverity.Error, '2.6')).toEqual([
        "'track-sc3' is not available in HAProxy 2.6, which tracks track-sc0 to track-sc2 only; 'tune.stick-counters' exists since HAProxy 2.8.",
      ]);
    });

    it('still knows track-sc0 to track-sc2 everywhere', () => {
      const config = 'frontend fe\n    mode http\n    bind :80\n    http-request track-sc0 src\n    http-request track-sc2 src\n';
      expect(messages(`global\n    maxconn 1\n\n${config}`, DiagnosticSeverity.Error, '2.4')).toEqual([]);
    });
  });

  describe('http-after-response del-acl', () => {
    const config = 'frontend fe\n    mode http\n    bind :80\n    http-after-response del-acl(map.lst) %[src] if FALSE\n';

    it('is accepted from 2.8, where src/http_act.c registers it', () => {
      expect(messages(config, DiagnosticSeverity.Error, '2.8')).toEqual([]);
      expect(messages(config, DiagnosticSeverity.Error, '3.5')).toEqual([]);
    });
  });

  describe('HTTP options in a TCP section', () => {
    const config = 'frontend fe\n    mode tcp\n    bind :80\n    option httpclose\n';

    it('warns instead of failing: HAProxy ignores them and loads the config', () => {
      expect(messages(config, DiagnosticSeverity.Error)).toEqual([]);
      expect(messages(config, DiagnosticSeverity.Warning)).toEqual([
        "'option httpclose' is ignored in TCP mode: HAProxy only applies it to 'mode http' sections. Remove it or switch the section to 'mode http'.",
      ]);
    });
  });
});
