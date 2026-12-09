import { DiagnosticSeverity } from 'vscode-languageserver/node';
import { HaproxyParser } from '../../server/src/parser/parser';
import { VersionRegistry } from '../../server/src/registry/versionRegistry';
import { ValidationProvider } from '../../server/src/validation/validator';

describe('HAProxy 3.4 real-world directive regressions', () => {
  it('accepts directives exercised by the upstream examples and test suite', () => {
    const text = [
      'global',
      '    default-path config',
      '    external-check',
      '    strict-limits',
      '    zero-warning',
      '    tune.lua.bool-sample-conversion normal',
      '    tune.ssl.keylog on',
      '    wurfl-data-file /usr/share/wurfl.zip',
      '    wurfl-information-list wurfl_id model_name',
      '    wurfl-information-list-separator |',
      'ring keys',
      '    size 1M',
      'log-profile keys',
      '    on any format raw',
      'frontend stats',
      '    mode http',
      '    bind :80',
      '    option socket-stats',
      '    stats show-modules',
      'backend app',
      '    balance',
      '    hash-preserve-affinity always',
    ].join('\n');
    const document = new HaproxyParser().parse(text, 'test://corpus-regression');
    const diagnostics = new ValidationProvider(new VersionRegistry(), '3.4').validate(document);
    expect(diagnostics.filter((diagnostic) => diagnostic.severity === DiagnosticSeverity.Error)).toEqual([]);
  });
});
