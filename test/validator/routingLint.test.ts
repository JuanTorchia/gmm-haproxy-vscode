import fs from 'fs';
import path from 'path';
import { HaproxyParser } from '../../server/src/parser/parser';
import { VersionRegistry } from '../../server/src/registry/versionRegistry';
import { DEFAULT_LINT_TOGGLES, LintToggles, ValidationProvider } from '../../server/src/validation/validator';
import { DEFAULT_TLS_LINT } from '../../server/src/validation/tls/tlsLint';
import { Diagnostic } from '../__mocks__/vscode-languageserver';

const FIXTURE = path.resolve(__dirname, '../fixtures/routing-lint.cfg');
const registry = new VersionRegistry();

function validate(lint: LintToggles = DEFAULT_LINT_TOGGLES): Diagnostic[] {
  const doc = new HaproxyParser().parse(fs.readFileSync(FIXTURE, 'utf8'), 'file://' + FIXTURE);
  const files = { searchRoots: [path.dirname(FIXTURE)], exists: (): boolean => false };
  // The TLS lint has its own tests; keep this fixture about routing.
  const tls = { ...DEFAULT_TLS_LINT, enabled: false };
  return new ValidationProvider(registry, '3.2', { lint, files, tls }).validate(doc) as Diagnostic[];
}

function summary(diags: Diagnostic[]): string[] {
  return diags.map((d) => `${d.range.start.line + 1}: ${d.message.split(':')[0]}`);
}

describe('routing lint on a real-world style config', () => {
  it('reports each routing mistake once, at the line to fix', () => {
    expect(summary(validate())).toEqual([
      "19: 'http-request' is written after the 'redirect' rule on line 17, but HAProxy still runs it first",
      "22: This 'use_backend' can never match",
      "23: 'default_backend' is never used",
      "16: ACL 'is_legacy' is defined but never used in an if/unless condition in this section. Reference it in a rule or remove it.",
      "38: listen 'ln_mysql' has no 'timeout client', 'timeout connect', 'timeout server', neither here nor in its defaults section. HAProxy warns about missing timeouts and idle connections may never be closed. Set 'timeout client', 'timeout connect', 'timeout server' here or in defaults (e.g. 'timeout client 30s').",
      "32: File '/etc/haproxy/blocklist.acl' was not found next to this config or in the workspace. HAProxy refuses to start if it is missing on the load balancer. If it only exists in production, disable this check with 'haproxy.validate.missingFiles'.",
    ]);
  });

  it('turns each rule off independently', () => {
    const toggles = Object.keys(DEFAULT_LINT_TOGGLES) as (keyof LintToggles)[];
    const all = validate().length;
    for (const toggle of toggles) {
      expect({ toggle, count: validate({ ...DEFAULT_LINT_TOGGLES, [toggle]: false }).length })
        .toEqual({ toggle, count: toggle === 'unreachableBackends' ? all - 2 : all - 1 });
    }
    const none = Object.fromEntries(toggles.map((t) => [t, false])) as unknown as LintToggles;
    expect(validate(none)).toEqual([]);
  });
});
