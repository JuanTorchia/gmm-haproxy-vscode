import { it } from '@jest/globals';
import manifest from '../../package.json';
import { HaproxyParser } from '../../server/src/parser/parser';
import { CodeActionsProvider, SAFE_REPLACEMENTS } from '../../server/src/codeactions/codeActionsProvider';
import { ValidationProvider } from '../../server/src/validation/validator';
import { VersionRegistry } from '../../server/src/registry/versionRegistry';
import { Diagnostic, DiagnosticSeverity } from '../__mocks__/vscode-languageserver';

/** The `haproxy.version` a user gets without configuring anything. */
const DEFAULT_VERSION = manifest.contributes.configuration.properties['haproxy.version'].default;

const parser = new HaproxyParser();
const provider = new CodeActionsProvider();

function makeDeprecatedDiag(line: number, message: string): Diagnostic {
  return {
    severity: DiagnosticSeverity.Warning,
    range: { start: { line, character: 4 }, end: { line, character: 20 } },
    message,
    source: 'haproxy',
  };
}

function getActions(text: string, diagnostics: Diagnostic[]) {
  const doc = parser.parse(text, 'test://actions');
  return provider.provideCodeActions(
    doc,
    { start: { line: 0, character: 0 }, end: { line: 10, character: 0 } },
    diagnostics
  );
}

describe('CodeActionsProvider', () => {
  describe('option forceclose replacement', () => {
    const text = 'backend web\n    option forceclose\n';
    const diag = makeDeprecatedDiag(1, "'option forceclose' is deprecated since HAProxy 2.0. Use 'option httpclose' instead.");

    it('offers quick fix for deprecated option forceclose', () => {
      const actions = getActions(text, [diag]);
      expect(actions).toHaveLength(1);
      expect(actions[0]?.title).toContain('option httpclose');
    });

    it('action is marked as QuickFix kind', () => {
      expect(getActions(text, [diag])[0]?.kind).toBe('quickfix');
    });

    it('action is marked as preferred', () => {
      expect(getActions(text, [diag])[0]?.isPreferred).toBe(true);
    });

    it('edit replaces the directive with option httpclose, its documented successor', () => {
      const changes = getActions(text, [diag])[0]?.edit?.changes?.['test://actions'];
      expect(changes).toBeDefined();
      expect(changes![0]?.newText).toBe('option httpclose');
    });
  });

  it('offers no quick fix for option httpclose, which is current', () => {
    const diag = makeDeprecatedDiag(1, "'option httpclose' is deprecated since HAProxy 1.5.");
    expect(getActions('backend web\n    option httpclose\n', [diag])).toHaveLength(0);
  });

  describe('no fix for complex migrations', () => {
    it('does not offer quick fix for reqrep (syntax too different)', () => {
      const text = 'frontend http\n    reqrep ^Host:\\ (.*) Host:\\ \\1\n';
      const diag = makeDeprecatedDiag(1, "'reqrep' is deprecated since HAProxy 1.9. Use 'http-request replace-value' instead.");
      const actions = getActions(text, [diag]);
      expect(actions).toHaveLength(0);
    });
  });

  describe('no diagnostics', () => {
    it('returns empty array when no diagnostics are provided', () => {
      const text = 'backend web\n    balance roundrobin\n';
      expect(getActions(text, [])).toHaveLength(0);
    });
  });

  describe('non-deprecation diagnostics', () => {
    it('ignores error diagnostics', () => {
      const text = 'backend web\n    unknowndirective\n';
      const diag: Diagnostic = {
        severity: DiagnosticSeverity.Error,
        range: { start: { line: 1, character: 4 }, end: { line: 1, character: 20 } },
        message: "Unknown directive 'unknowndirective'.",
        source: 'haproxy',
      };
      expect(getActions(text, [diag])).toHaveLength(0);
    });
  });

  describe('fixes offered for what the validator reports', () => {
    const registry = new VersionRegistry();

    function fixed(line: string, version: string): string | undefined {
      const text = `backend web\n    ${line}\n`;
      const diagnostics = new ValidationProvider(registry, version).validate(parser.parse(text, 'test://actions')) as Diagnostic[];
      const edit = getActions(text, diagnostics)[0]?.edit?.changes?.['test://actions']?.[0];
      if (!edit) return undefined;
      const source = text.split('\n')[edit.range.start.line] ?? '';
      return (source.slice(0, edit.range.start.character) + edit.newText + source.slice(edit.range.end.character)).trim();
    }

    // 2.4 still loads 'option forceclose' with a warning; 2.5 and later refuse it.
    for (const version of ['2.4', DEFAULT_VERSION]) {
      it.each(Object.entries(SAFE_REPLACEMENTS))(`replaces '%s' on ${version}`, (name, replacement) => {
        expect(fixed(name, version)).toBe(replacement);
      });
    }

    it('keeps the prefix and the comment around the directive', () => {
      expect(fixed('no option forceclose # legacy', DEFAULT_VERSION)).toBe('no option httpclose # legacy');
    });

    it('offers nothing for a removed directive without a one-to-one replacement', () => {
      expect(fixed('reqdel ^X-Debug', DEFAULT_VERSION)).toBeUndefined();
    });
  });
});

describe('CodeActionsProvider TLS fixes', () => {
  it('turns a diagnostic fix into a preferred quick fix replacing its range', () => {
    const diag: Diagnostic = {
      severity: DiagnosticSeverity.Warning,
      range: { start: { line: 1, character: 41 }, end: { line: 1, character: 48 } },
      message: 'TLSv1.0 is enabled.',
      code: 'tls-weak-protocol',
      data: { title: 'Use the Mozilla intermediate minimum (TLSv1.2)', newText: 'TLSv1.2' },
    };
    const actions = getActions('global\n    ssl-default-bind-options ssl-min-ver TLSv1.0\n', [diag]);
    expect(actions).toHaveLength(1);
    expect(actions[0]?.title).toBe('Use the Mozilla intermediate minimum (TLSv1.2)');
    expect(actions[0]?.isPreferred).toBe(true);
    expect(actions[0]?.edit?.changes?.['test://actions']).toEqual([{ range: diag.range, newText: 'TLSv1.2' }]);
  });

  it('ignores malformed data from the client', () => {
    const diag: Diagnostic = {
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
      message: 'x',
      data: { title: 1, newText: 'y' },
    };
    expect(getActions('global\n', [diag])).toEqual([]);
  });
});
