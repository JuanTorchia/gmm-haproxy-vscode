import { HaproxyParser } from '../../server/src/parser/parser';
import { ValidationProvider } from '../../server/src/validation/validator';
import { VersionRegistry } from '../../server/src/registry/versionRegistry';
import { Diagnostic, DiagnosticSeverity } from '../__mocks__/vscode-languageserver';

const parser = new HaproxyParser();
const registry = new VersionRegistry();

interface RemovedKeyword {
  /** The line as written in the config. */
  readonly line: string;
  /** Section the line is written in. */
  readonly section: string;
  /** First version whose parser refuses the keyword (fatal error). */
  readonly removed: string;
  /** Replacement named by HAProxy's own error message, if any. */
  readonly hint: string | null;
}

/**
 * Proxy keywords HAProxy still parses only to refuse them, copied from
 * `removed_kw_list[]` in src/cfgparse-listen.c (master, 2026-12). `monitor-net`
 * and `dispatch` are handled next to that table because their messages quote
 * the argument; monitor-net became fatal in 2.3 (src/cfgparse-listen.c, v2.3.0).
 */
const REMOVED_KW_LIST: ReadonlyArray<[string, string, string | null]> = [
  ['appsession', '1.6', null],
  ['bind-process', '2.7', null],
  ['block', '2.1', "Use 'http-request deny' which uses the exact same syntax."],
  ['cliexp', '2.1', "Use 'http-request replace-path', 'http-request replace-uri' or 'http-request replace-header' instead."],
  ['grace', '2.5', null],
  ['redisp', '2.1', "Use 'option redispatch'."],
  ['redispatch', '2.1', "Use 'option redispatch'."],
  ['reqadd', '2.1', "Use 'http-request add-header' instead."],
  ['reqallow', '2.1', "Use 'http-request allow' instead."],
  ['reqdel', '2.1', "Use 'http-request del-header' instead."],
  ['reqdeny', '2.1', "Use 'http-request deny' instead."],
  ['reqiallow', '2.1', "Use 'http-request allow' instead."],
  ['reqidel', '2.1', "Use 'http-request del-header' instead."],
  ['reqideny', '2.1', "Use 'http-request deny' instead."],
  ['reqipass', '2.1', null],
  ['reqirep', '2.1', "Use 'http-request replace-header' instead."],
  ['reqitarpit', '2.1', "Use 'http-request tarpit' instead."],
  ['reqpass', '2.1', null],
  ['reqrep', '2.1', "Use 'http-request replace-path', 'http-request replace-uri' or 'http-request replace-header' instead."],
  ['reqtarpit', '2.1', "Use 'http-request tarpit' instead."],
  ['rspadd', '2.1', "Use 'http-response add-header' instead."],
  ['rspdel', '2.1', "Use 'http-response del-header' instead."],
  ['rspdeny', '2.1', "Use 'http-response deny' instead."],
  ['rspidel', '2.1', "Use 'http-response del-header' instead."],
  ['rspideny', '2.1', "Use 'http-response deny' instead."],
  ['rspirep', '2.1', "Use 'http-response replace-header' instead."],
  ['rsprep', '2.1', "Use 'http-response replace-header' instead."],
  ['srvexp', '2.1', "Use 'http-response replace-header' instead."],
  ['transparent', '3.5', 'The modern way to do the same is to create a server with address 0.0.0.0.'],
  ['monitor-net', '2.3', "Please use 'http-request return status 200 if { src 10.0.0.0/8 }' instead."],
  ['dispatch', '3.5', "server dispatch 10.0.0.1:80"],
];

const PROXY_CASES: readonly RemovedKeyword[] = REMOVED_KW_LIST.map(([kw, removed, hint]) => ({
  line: kw === 'monitor-net' || kw === 'dispatch' ? `${kw} 10.0.0.1:80` : `${kw} x`,
  section: 'listen web',
  removed,
  hint,
}));

/**
 * Global keywords and `option` names refused by the parser, each with the
 * first release that refuses them (src/cfgparse-global.c and the `option`
 * parser in src/cfgparse-listen.c of v2.5.0 and v2.7.0; 2.4 only warned).
 */
const OTHER_CASES: readonly RemovedKeyword[] = [
  { line: 'nbproc 4', section: 'global', removed: '2.5', hint: 'Threads are used automatically' },
  { line: 'tune.chksize 32768', section: 'global', removed: '2.5', hint: "'tune.bufsize'" },
  { line: 'option forceclose', section: 'listen web', removed: '2.5', hint: "'option httpclose'" },
  { line: 'option http-tunnel', section: 'listen web', removed: '2.5', hint: 'remove it' },
  { line: 'option http_proxy', section: 'listen web', removed: '2.5', hint: "'http-request set-dst'" },
];

function lineErrors(c: RemovedKeyword, version: string): Diagnostic[] {
  const text = `${c.section}\n    mode http\n    ${c.line}\n`.replace('global\n    mode http\n', 'global\n');
  const doc = parser.parse(text, 'test://removed');
  const line = c.section === 'global' ? 1 : 2;
  return (new ValidationProvider(registry, version).validate(doc) as Diagnostic[]).filter(
    (d) => d.severity === DiagnosticSeverity.Error && d.range.start.line === line
  );
}

/** Quoted replacements in HAProxy's hint, reduced to their last word (`'http-request deny'` → `deny`). */
function replacementWords(hint: string): string[] {
  return [...hint.matchAll(/'([^']+)'/g)].map((m) => (m[1] ?? '').split(' ').pop() ?? '');
}

function expectRemovedMessage(c: RemovedKeyword, version: string): void {
  const [diag, ...rest] = lineErrors(c, version);
  expect(rest).toHaveLength(0);
  expect(diag?.message).toContain(`was removed in HAProxy ${c.removed} and is not accepted by HAProxy ${version}.`);
  if (!c.hint) return;
  const words = replacementWords(c.hint);
  if (words.length === 0) {
    expect(diag?.message).toContain(c.hint.match(/[\d.]+\d|server dispatch|automatically|remove it/)?.[0]);
    return;
  }
  for (const word of words) expect(diag?.message).toMatch(new RegExp(`'[^']*${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^']*'`));
}

describe('keywords HAProxy refuses (removed_kw_list and friends)', () => {
  const versions = registry.getKnownVersions();

  for (const c of [...PROXY_CASES, ...OTHER_CASES]) {
    const name = c.line.split(' ').slice(0, c.line.startsWith('option ') ? 2 : 1).join(' ');

    for (const version of versions.filter((v) => registry.compareVersions(v, c.removed) >= 0)) {
      it(`reports '${name}' as removed in ${c.removed} on HAProxy ${version}`, () => {
        expectRemovedMessage(c, version);
      });
    }

    for (const version of versions.filter((v) => registry.compareVersions(v, c.removed) < 0)) {
      it(`accepts '${name}' on HAProxy ${version}, before its removal in ${c.removed}`, () => {
        expect(lineErrors(c, version)).toHaveLength(0);
      });
    }
  }
});
