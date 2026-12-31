import { it } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';
import { HaproxyParser } from '../../server/src/parser/parser';
import { VersionRegistry } from '../../server/src/registry/versionRegistry';
import { CERT_RULES } from '../../server/src/validation/certificates/certificateDiagnostics';
import { RULE_IDS, RuleId } from '../../server/src/validation/ruleIds';
import { FileLookup } from '../../server/src/validation/rules/shared';
import { TLS_RULE_IDS } from '../../server/src/validation/tls/tlsDiagnostics';
import { ValidationProvider } from '../../server/src/validation/validator';

const registry = new VersionRegistry();
const NO_FILES: FileLookup = { searchRoots: ['/workspace'], exists: () => false };

function codes(text: string, version = '3.2'): unknown[] {
  const doc = new HaproxyParser().parse(text, 'file:///workspace/haproxy.cfg');
  return new ValidationProvider(registry, version, { files: NO_FILES }).validate(doc).map((d) => d.code);
}

/** One config per rule that triggers it, with the HAProxy version when it matters. */
const TRIGGERS: Readonly<Record<RuleId, readonly [text: string, version?: string]>> = {
  'version-eol': ['global\n', '2.4'],
  'line-continuation': ['backend b\n  balance roundrobin \\\n'],
  'directive-outside-section': ['maxconn 10\n'],
  'unknown-directive': ['backend b\n  blance roundrobin\n'],
  'unavailable-directive': ['loggers l\n  log 127.0.0.1 local0\nglobal\n  tune.stick-counters 4\n', '2.6'],
  'removed-directive': ['global\n  nbproc 2\n'],
  'deprecated-directive': ['backend b\n  option forceclose\n', '2.4'],
  'wrong-section': ['frontend f\n  server s 10.0.0.1:80\n'],
  'ignored-directive': ['backend b\n  option httplog\n'],
  'mode-conflict': ['frontend f\n  mode tcp\n  http-request deny\n'],
  'unknown-action': ['frontend f\n  mode http\n  http-request denny\n'],
  'unavailable-action': ['frontend f\n  mode http\n  http-request do-log\n', '2.6'],
  'invalid-action': ['frontend f\n  mode http\n  http-response auth\n'],
  'deprecated-action': ['frontend f\n  mode http\n  http-request set-mark 1\n', '3.2'],
  'stick-counter-limit': ['global\n  daemon\nfrontend f\n  mode http\n  http-request track-sc7 src\n'],
  'missing-argument': ['backend b\n  server s\n'],
  'extra-argument': ['backend b\n  mode http tcp\n'],
  'timeout-format': ['backend b\n  timeout server soon\n'],
  'timeout-no-unit': ['backend b\n  timeout server 5\n'],
  'port-range': ['frontend f\n  bind :70000\n'],
  'update-unknown-keyword': ['dynamic-update\n  update id a url http://h/a nope\n'],
  'update-missing-value': ['dynamic-update\n  update url http://h/a id\n'],
  'update-missing-keyword': ['dynamic-update\n  update id a\n'],
  'update-exclusive-keywords': ['dynamic-update\n  update id a url http://h/a delay 1m xdelay 2m\n'],
  'duplicate-proxy': ['backend b\nbackend b\n'],
  'duplicate-server': ['backend b\n  server s 10.0.0.1:80\n  server s 10.0.0.2:80\n'],
  'ambiguous-defaults': ['defaults d\ndefaults d\nbackend b from d\n'],
  'redefined-defaults': ['defaults d\nbackend b from d\ndefaults d\n'],
  'mixed-defaults-use': ['defaults d\nbackend a from d\nbackend b\n'],
  'undefined-acl': ['frontend f\n  use_backend b if is_api\nbackend b\n'],
  'undefined-backend': ['frontend f\n  default_backend b\n'],
  'undefined-cache': ['frontend f\n  mode http\n  http-request cache-use c\n'],
  'undefined-defaults': ['backend b from d\n'],
  'undefined-server': ['backend b\n  use-server s if TRUE\n'],
  'unused-acl': ['frontend f\n  acl a src 10.0.0.1\n'],
  'unused-backend': ['backend b\n'],
  'unused-default-backend': ['frontend f\n  use_backend b\n  default_backend b\nbackend b\n'],
  'unused-defaults': ['defaults d\ndefaults\nbackend b\n'],
  'unreachable-backend': ['frontend f\n  use_backend b\n  use_backend b if TRUE\nbackend b\n'],
  'rule-order': ['frontend f\n  mode http\n  use_backend b if TRUE\n  http-request deny\nbackend b\n'],
  'missing-timeout': ['global\nfrontend f\n  mode http\n  bind :80\n'],
  'missing-file': ['frontend f\n  acl a src -f /etc/haproxy/block.lst\n'],
};

describe('rule IDs', () => {
  it.each(Object.entries(TRIGGERS))('reports %s', (id, [text, version]) => {
    expect(codes(text, version)).toContain(id);
  });

  it('are unique across the rule families', () => {
    const all = [...RULE_IDS, ...TLS_RULE_IDS, ...Object.values(CERT_RULES)];
    expect(new Set(all).size).toBe(all.length);
  });

  it('are on every diagnostic of the fixtures and examples', () => {
    const known = new Set<unknown>([...RULE_IDS, ...TLS_RULE_IDS, ...Object.values(CERT_RULES)]);
    const root = path.join(__dirname, '../..');
    const configs = ['test/fixtures', 'examples', 'docs/demo-configs'].flatMap((dir) =>
      fs.readdirSync(path.join(root, dir)).filter((f) => f.endsWith('.cfg')).map((f) => path.join(root, dir, f)));
    const found = configs.flatMap((file) => ['2.4', '3.2', '3.5'].flatMap((v) => codes(fs.readFileSync(file, 'utf8'), v)));
    expect(found.length).toBeGreaterThan(0);
    expect(found.filter((code) => !known.has(code))).toEqual([]);
  });
});
