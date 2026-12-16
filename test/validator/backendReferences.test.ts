import { HaproxyParser } from '../../server/src/parser/parser';
import { ValidationProvider } from '../../server/src/validation/validator';
import { VersionRegistry } from '../../server/src/registry/versionRegistry';
import { FileLookup } from '../../server/src/validation/rules/shared';
import { Diagnostic, DiagnosticSeverity } from '../__mocks__/vscode-languageserver';

const parser = new HaproxyParser();
const registry = new VersionRegistry();

function validateLines(lines: string[], version = '3.2', files?: FileLookup): Diagnostic[] {
  const doc = parser.parse(lines.join('\n'), 'file:///etc/haproxy/haproxy.cfg');
  return new ValidationProvider(registry, version, { files }).validate(doc) as Diagnostic[];
}

function neverReferenced(lines: string[], files?: FileLookup): string[] {
  return validateLines(lines, '3.2', files)
    .filter((d) => d.message.includes('is never referenced'))
    .map((d) => d.message);
}

function undefinedRefs(lines: string[], version = '3.2'): Diagnostic[] {
  return validateLines(lines, version).filter((d) => d.message.includes('is referenced by'));
}

const PREAMBLE = [
  'defaults',
  '    mode http',
  '    timeout connect 5s',
  '    timeout client 30s',
  '    timeout server 30s',
];

describe('unreferenced backends', () => {
  it('counts a stick table used by track-sc and sc_* fetches', () => {
    expect(neverReferenced([
      ...PREAMBLE,
      'frontend fe',
      '    bind :80',
      '    http-request track-sc0 src table st',
      '    http-request deny if { sc_http_req_rate(0,st) gt 100 }',
      '    default_backend app',
      'backend st',
      '    stick-table type ip size 1m expire 10s store http_req_rate(10s)',
      'backend app',
      '    server s1 10.0.0.1:80',
    ])).toEqual([]);
  });

  it('reports no backend when use_backend is dynamic', () => {
    expect(neverReferenced([
      ...PREAMBLE,
      'frontend fe',
      '    bind :80',
      '    use_backend %[req.hdr(host),lower,map(/etc/haproxy/hosts.map,be_default)]',
      'backend be_default',
      '    server s1 10.0.0.1:80',
      'backend be_other',
      '    server s2 10.0.0.2:80',
    ])).toEqual([]);
  });

  it('counts nbsrv() and server track references', () => {
    expect(neverReferenced([
      ...PREAMBLE,
      'frontend fe',
      '    bind :80',
      '    use_backend app_backup if { nbsrv(app_primary) lt 1 }',
      '    default_backend app_mirror',
      'backend app_primary',
      '    server p1 10.0.0.1:80 check',
      'backend app_backup',
      '    server b1 10.0.0.2:80 check',
      'backend app_mirror',
      '    server a1 10.0.0.3:80 track app_primary/p1',
    ])).toEqual([]);
  });

  it('counts table converters and src_* fetches naming a table', () => {
    expect(neverReferenced([
      ...PREAMBLE,
      'frontend fe',
      '    bind :80',
      '    acl abuse src,table_http_req_rate(per_ip_rates) gt 50',
      '    acl busy src_conn_cur(per_conn) gt 10',
      '    http-request deny if abuse || busy',
      '    default_backend app',
      'backend per_ip_rates',
      '    stick-table type ip size 100k expire 30s store http_req_rate(10s)',
      'backend per_conn',
      '    stick-table type ip size 100k expire 30s store conn_cur',
      'backend app',
      '    server s1 10.0.0.1:80',
    ])).toEqual([]);
  });

  it('counts be_conn, queue, connslots and srv_is_up', () => {
    expect(neverReferenced([
      ...PREAMBLE,
      'frontend fe',
      '    bind :80',
      '    acl a be_conn(b1) gt 10',
      '    acl b queue(b2) gt 10',
      '    acl c connslots(b3) lt 5',
      '    acl d srv_is_up(b4/s1)',
      '    http-request deny if a || b || c || d',
      '    default_backend app',
      ...['b1', 'b2', 'b3', 'b4', 'app'].flatMap((b) => [`backend ${b}`, '    server s1 10.0.0.1:80']),
    ])).toEqual([]);
  });

  it('counts stats scope, log backend@ and rhttp@ addresses', () => {
    expect(neverReferenced([
      ...PREAMBLE,
      'frontend fe',
      '    bind :80',
      '    bind rhttp@pre/srv',
      '    log backend@logs local0',
      '    stats enable',
      '    stats scope app',
      ...['app', 'pre', 'logs'].flatMap((b) => [`backend ${b}`, '    server s1 10.0.0.1:80']),
    ])).toEqual([]);
  });

  it('still reports a backend nothing references', () => {
    expect(neverReferenced([
      ...PREAMBLE,
      'frontend fe',
      '    bind :80',
      '    default_backend app',
      'backend app',
      '    server s1 10.0.0.1:80',
      'backend orphan',
      '    server s2 10.0.0.2:80',
    ])).toEqual([expect.stringContaining("'orphan'")]);
  });

  describe('SPOE agents', () => {
    const config = [
      ...PREAMBLE,
      'frontend fe',
      '    bind :80',
      '    filter spoe engine waf config /etc/haproxy/waf.conf',
      '    default_backend app',
      'backend app',
      '    server s1 10.0.0.1:80',
      'backend agents',
      '    mode tcp',
      '    server a1 127.0.0.1:12345',
      'backend spoe_unused',
      '    server s2 10.0.0.2:80',
    ];
    const spoeConfig = '[waf]\nspoe-agent waf-agent\n    messages check-request\n    use-backend agents\n';

    function lookup(contents: string | undefined): FileLookup {
      return {
        searchRoots: ['/etc/haproxy'],
        exists: () => contents !== undefined,
        readReferenced: () => (contents === undefined ? undefined : { path: '/etc/haproxy/waf.conf', contents: Buffer.from(contents) }),
      };
    }

    it('counts the backend named by the agent config, whatever its name', () => {
      expect(neverReferenced(config, lookup(spoeConfig))).toEqual([expect.stringContaining("'spoe_unused'")]);
    });

    it('reports no backend when the agent config cannot be read', () => {
      expect(neverReferenced(config, lookup(undefined))).toEqual([]);
    });
  });

  describe('dynamic table and track targets', () => {
    it('treats a dynamic table name as possibly referencing any backend', () => {
      expect(neverReferenced([
        ...PREAMBLE,
        'frontend fe',
        '    bind :80',
        '    http-request track-sc0 src table st_"${APP_ENV}"',
        '    default_backend app',
        'backend st_prod',
        '    stick-table type ip size 1m expire 10s store http_req_rate(10s)',
        'backend app',
        '    server s1 10.0.0.1:80',
      ])).toEqual([]);
    });

    it('treats a dynamic cross-backend track target as possibly referencing any backend', () => {
      expect(neverReferenced([
        ...PREAMBLE,
        'frontend fe',
        '    bind :80',
        '    default_backend app',
        'backend app_prod',
        '    server p1 10.0.0.1:80 check',
        'backend app',
        '    server a1 10.0.0.2:80 track app_"${APP_ENV}"/p1',
      ])).toEqual([]);
    });

    it('does not treat a local server track variable without a proxy prefix as referencing all backends', () => {
      expect(neverReferenced([
        ...PREAMBLE,
        'frontend fe',
        '    bind :80',
        '    default_backend app',
        'backend app',
        '    server s1 10.0.0.1:80 check',
        '    server s2 10.0.0.2:80 track "${PRIMARY_SRV}"',
        'backend orphan',
        '    server o1 10.0.0.3:80',
      ])).toEqual([expect.stringContaining("'orphan'")]);
    });
  });
});

describe('dynamic target cross-reference validation', () => {
  for (const version of ['3.2', '3.5']) {
    it(`accepts prefixed and quoted dynamic use_backend targets in HAProxy ${version}`, () => {
      const lines = [
        ...PREAMBLE,
        'frontend fe',
        '    bind :8080',
        '    use_backend %[var(txn.be)]',
        '    use_backend be_%[req.hdr(host),lower] if { path_beg /x }',
        '    use_backend "be_%[req.hdr(host),lower]" if { path_beg /y }',
        '    use_backend bk_%[str(app)]_v2 if { path_beg /z }',
        '    use_backend be_"${APP_ENV}" if { path_beg /e }',
        '    default_backend be_app',
        'backend be_app',
        '    server s1 127.0.0.1:8080',
      ];
      expect(undefinedRefs(lines, version)).toEqual([]);
      expect(neverReferenced(lines)).toEqual([]);
    });
  }

  it('accepts standalone variables and mixed-quote dynamic use_backend forms while warning on static typos', () => {
    const diags = undefinedRefs([
      ...PREAMBLE,
      'frontend fe',
      '    bind :8080',
      '    use_backend "${BACKEND}" if { path_beg /a }',
      '    use_backend $BACKEND if { path_beg /b }',
      '    use_backend "be_"%[req.hdr(host),lower] if { path_beg /c }',
      "    use_backend 'be_'%[req.hdr(host),lower] if { path_beg /d }",
      '    use_backend "be_""${APP_ENV}"_v2 if { path_beg /e }',
      '    use_backend \'be_\'"${APP_ENV}" if { path_beg /f }',
      '    use_backend be_typo if { path_beg /g }',
      '    default_backend be_app',
      'backend be_app',
      '    server s1 127.0.0.1:8080',
    ]);
    expect(diags).toHaveLength(1);
    expect(diags[0]?.severity).toBe(DiagnosticSeverity.Warning);
    expect(diags[0]?.message).toContain("'be_typo'");
  });

  it('accepts dynamic default_backend values while still warning on missing static names', () => {
    expect(undefinedRefs([
      ...PREAMBLE,
      'frontend fe_prefixed',
      '    bind :8080',
      '    default_backend be_"${APP_ENV}"',
      'frontend fe_var',
      '    bind :8081',
      '    default_backend "${BACKEND}"',
    ])).toEqual([]);

    const missing = undefinedRefs([
      ...PREAMBLE,
      'frontend fe',
      '    bind :8080',
      '    default_backend be_typo',
    ]);
    expect(missing).toHaveLength(1);
    expect(missing[0]?.severity).toBe(DiagnosticSeverity.Warning);
    expect(missing[0]?.message).toContain("'be_typo'");
  });

  it('accepts dynamic use-server targets while still reporting static undefined servers', () => {
    const diags = undefinedRefs([
      ...PREAMBLE,
      'frontend fe',
      '    bind :8080',
      '    default_backend app',
      'backend app',
      '    use-server %[req.hdr(x-srv)] if { path_beg /a }',
      '    use-server srv_%[var(txn.slot)] if { path_beg /b }',
      '    use-server srv_"${SLOT}" if { path_beg /c }',
      '    use-server "${SLOT}" if { path_beg /d }',
      '    use-server srv_typo if { path_beg /e }',
      '    server s1 127.0.0.1:8080',
    ]);
    expect(diags).toHaveLength(1);
    expect(diags[0]?.severity).toBe(DiagnosticSeverity.Error);
    expect(diags[0]?.message).toContain("'srv_typo'");
  });
});
