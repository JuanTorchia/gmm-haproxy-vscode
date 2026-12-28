import { it } from '@jest/globals';
import fs from 'fs';
import path from 'path';
import { CodeActionsProvider } from '../../server/src/codeactions/codeActionsProvider';
import { HaproxyParser } from '../../server/src/parser/parser';
import { VersionRegistry } from '../../server/src/registry/versionRegistry';
import { TlsProfileName } from '../../server/src/registry/tlsProfiles';
import { DEFAULT_TLS_LINT } from '../../server/src/validation/tls/tlsLint';
import { ValidationProvider } from '../../server/src/validation/validator';
import { LoadCase, check } from './haproxyCheck';

const URI = 'file:///cases/haproxy.cfg';
const VERSION = '3.4';
const PEM = fs.readFileSync(path.resolve(__dirname, '../fixtures/certs/site.pem'), 'utf8');
const DEFAULTS = ['defaults', '    mode http', '    timeout client 5s', '    timeout connect 5s', '    timeout server 5s'];
const registry = new VersionRegistry();

/** Applies the quick fixes one at a time, as a user would, until none is left. */
function applyQuickFixes(text: string, profile: TlsProfileName): { text: string; titles: string[] } {
  const titles: string[] = [];
  for (let round = 0; round < 10; round++) {
    const doc = new HaproxyParser().parse(text, URI);
    const diagnostics = new ValidationProvider(registry, VERSION, { tls: { ...DEFAULT_TLS_LINT, profile } }).validate(doc);
    const [action] = new CodeActionsProvider().provideCodeActions(doc, diagnostics[0]?.range as never, diagnostics);
    const edit = action?.edit?.changes?.[URI]?.[0];
    if (!action || !edit) return { text, titles };
    const lines = text.split('\n');
    const line = lines[edit.range.start.line] ?? '';
    lines[edit.range.start.line] = line.slice(0, edit.range.start.character) + edit.newText + line.slice(edit.range.end.character);
    text = lines.join('\n');
    titles.push(action.title);
  }
  throw new Error(`Quick fixes do not settle: ${titles.join(', ')}`);
}

/** Listener options, global `ssl-default-bind-options` and server options to combine. */
const OPTIONS = [
  '', 'ssl-min-ver TLSv1.0', 'ssl-max-ver TLSv1.1', 'ssl-max-ver TLSv1.2', 'ssl-min-ver TLSv1.0 ssl-max-ver TLSv1.1',
  'no-tlsv13', 'force-tlsv11',
];

function config(globalOptions: string, defaultServer: string, lineOptions: string): string {
  return [
    'global',
    ...(globalOptions ? [`    ssl-default-bind-options ${globalOptions}`, `    ssl-default-server-options ${globalOptions}`] : ['    maxconn 100']),
    ...DEFAULTS,
    ...(defaultServer ? [`    default-server ${defaultServer}`] : []),
    'frontend fe',
    `    bind :8443 ssl crt site.pem ${lineOptions}`,
    '    http-response set-header Strict-Transport-Security max-age=100',
    '    default_backend be',
    'backend be',
    `    server s1 127.0.0.1:443 ssl verify none ${lineOptions}`,
    '',
  ].join('\n');
}

const TLS_CONFIGS = [
  ...OPTIONS.flatMap((g) => OPTIONS.map((line) => config(g, '', line))),
  ...OPTIONS.filter(Boolean).flatMap((d) => OPTIONS.map((line) => config('', d, line))),
];

function loadCase(label: string, text: string): LoadCase {
  return { label, load: 'haproxy.cfg', files: { 'haproxy.cfg': text, 'site.pem': PEM } };
}

describe('haproxy -c and the quick fixes', () => {
  it('every TLS config that loads still loads after its quick fixes', () => {
    const before = check(TLS_CONFIGS.map((text) => loadCase('', text)));
    const loadable = TLS_CONFIGS.filter((_, i) => before[i] === 'ok');
    expect(loadable.length).toBeGreaterThan(50);

    const results = (['intermediate', 'modern'] as const).flatMap((profile) => loadable.map((text) => applyQuickFixes(text, profile)));
    expect(results.some((r) => r.titles.some((t) => t.includes('minimum')))).toBe(true);
    const fixed = [...new Set(results.map((r) => r.text))];
    const after = check(fixed.map((text) => loadCase('', text)));
    expect(after).toHaveLength(fixed.length);
    expect(fixed.filter((_, i) => after[i] !== 'ok')).toEqual([]);
  }, 180_000);

  it('removed directives load once replaced', () => {
    const configs = ['option forceclose', 'no option forceclose', 'redispatch', 'redisp'].map((line) =>
      [...DEFAULTS, 'listen web', '    bind :8080', `    ${line}`, ''].join('\n'));
    const fixed = configs.map((text) => applyQuickFixes(text, 'intermediate').text);
    const results = check([...configs, ...fixed].map((text) => loadCase('', text)));
    expect(results.slice(0, configs.length)).not.toContain('ok');
    expect(results.slice(configs.length)).toEqual(configs.map(() => 'ok'));
  }, 60_000);
});

describe('haproxy -c and a trailing backslash', () => {
  const rules = [
    'bind :8080 \\\n        maxconn 10', 'bind :8080\n    \\', 'bind :8080\n    http-request set-header X a \\',
    'bind :8080\n    http-request set-header X "a \\\n    b"', "bind :8080\n    http-request set-header X 'a\\",
    'bind :8080\n    http-request set-header X a\\', 'bind :8080\n    http-request set-header X a\\\\',
    'bind :8080 # note \\',
  ];

  it('loads exactly the configs reported without an error', () => {
    const configs = rules.map((rule) => [...DEFAULTS, 'frontend fe', `    ${rule}`, ''].join('\n'));
    const results = check(configs.map((text) => loadCase('', text)));
    const errors = configs.map((text) => new HaproxyParser().parse(text, URI).parseErrors.some((e) => e.severity === 'error'));
    expect(errors).toEqual(results.map((r) => r !== 'ok'));
    expect(errors).toEqual([true, true, true, true, true, false, false, false]);
  }, 60_000);
});
