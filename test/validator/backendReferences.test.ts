import { HaproxyParser } from '../../server/src/parser/parser';
import { ValidationProvider } from '../../server/src/validation/validator';
import { VersionRegistry } from '../../server/src/registry/versionRegistry';
import { FileLookup } from '../../server/src/validation/rules/shared';
import { Diagnostic } from '../__mocks__/vscode-languageserver';

const parser = new HaproxyParser();
const registry = new VersionRegistry();

function neverReferenced(lines: string[], files?: FileLookup): string[] {
  const doc = parser.parse(lines.join('\n'), 'file:///etc/haproxy/haproxy.cfg');
  const diags = new ValidationProvider(registry, '3.2', { files }).validate(doc) as Diagnostic[];
  return diags.filter((d) => d.message.includes('is never referenced')).map((d) => d.message);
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
});
