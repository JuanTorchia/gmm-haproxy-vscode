import { describe, expect, it } from '@jest/globals';
import { HaproxyParser } from '../../server/src/parser/parser';
import { collectDefinedNames } from '../../server/src/validation/definedNames';
import { undefinedReferenceRule } from '../../server/src/validation/rules/undefinedReferenceRule';
import { IMAGE, check } from './haproxyCheck';

const TIMEOUTS = ['mode http', 'timeout connect 5s', 'timeout client 5s', 'timeout server 5s'];
const section = (header: string, ...lines: string[]): string[] => [header, ...lines.map((l) => `    ${l}`)];
const fe = (...lines: string[]): string[] => section('frontend f', 'bind :8080', ...lines);
const be = (...lines: string[]): string[] => section('backend b', ...lines, 'server s 127.0.0.1:80 check');
const defaults = (...lines: string[]): string[] => section('defaults d', ...TIMEOUTS, ...lines);
const fromDefaults = (...lines: string[]): string[] => section('backend c from d', ...lines);
const server = (params: string, ...lines: string[]): string[] => section('backend c', ...lines, `server t 127.0.0.1:80 ${params}`);

const DNS = section('resolvers dns', 'nameserver a 127.0.0.1:53');
const PEERS = section('peers p', 'peer local 127.0.0.1:1000', 'table t type ip size 1m store http_req_rate(10s),gpc0');
const MAILERS = section('mailers m', 'mailer a 127.0.0.1:25');
const USERS = section('userlist u', 'user a insecure-password b');
const ERRORS = section('http-errors e', 'errorfile 503 /dev/null');
const TABLE = be('stick-table type ip size 1m store http_req_rate(10s),gpc0');
const ADDRESSES = ['email-alert from a@b', 'email-alert to a@b'];

const RESOLVERS = [
  server('resolvers nope'), [...DNS, ...server('resolvers dns')], [...server('resolvers dns'), ...DNS], [...DNS, ...server('resolvers DNS')],
  server('disabled resolvers nope'), server('resolvers nope', 'disabled'), section('backend c', 'server-template t 2 127.0.0.1:80 resolvers nope'),
  server('', 'default-server resolvers nope'), section('backend c', 'default-server resolvers nope'), [...DNS, ...server('resolvers dns', 'default-server resolvers nope')],
  section('backend c', 'server t 127.0.0.1:80', 'default-server resolvers nope'), [...DNS, ...server('resolvers nope resolvers dns')],
  [...defaults('default-server resolvers nope'), ...fromDefaults('server t 127.0.0.1:80')], [...defaults('default-server resolvers nope'), ...fromDefaults()],
  [...DNS, ...defaults('default-server resolvers nope'), ...fromDefaults('default-server resolvers dns', 'server t 127.0.0.1:80')],
];
const TRACK = [
  server('track nope/s'), server('track nope'), [...be(), ...server('track b/s')], [...be(), ...server('track b/nope')], [...be(), ...server('track b/S')], [...be(), ...server('track B/s')],
  server('track u', 'server u 127.0.0.1:81 check'), [...fe(), ...server('track f/s')], server('track nope/s', 'disabled'), [...be('disabled'), ...server('track b/s')],
  server('', 'default-server track nope/s'), section('backend c', 'default-server track nope/s'), section('backend c', 'server-template t 2 127.0.0.1:80 track nope/s'),
  ...['w2', 'w4', 'w'].map((name) => [...section('backend b', 'server-template w 3 127.0.0.1:80 check'), ...server(`track b/${name}`)]),
  [...section('listen l', 'bind :8083', 'server s 127.0.0.1:80 check'), ...server('track l/s')],
];
const STICK_PEERS = [be, fe].flatMap((proxy) => [
  proxy('stick-table type ip size 1m peers nope'), [...PEERS, ...proxy('stick-table type ip size 1m peers p')], [...PEERS, ...proxy('stick-table type ip size 1m peers P')],
  proxy('disabled', 'stick-table type ip size 1m peers nope'),
]);
const MAIL = [
  be('email-alert mailers nope', ...ADDRESSES), fe('email-alert mailers nope', ...ADDRESSES), be('email-alert mailers nope'), be('email-alert mailers nope', ADDRESSES[1]),
  [...MAILERS, ...be('email-alert mailers m', ...ADDRESSES)], [...MAILERS, ...be('email-alert mailers M', ...ADDRESSES)],
  [...MAILERS, ...be('email-alert mailers nope', 'email-alert mailers m', ...ADDRESSES)], defaults('email-alert mailers nope', ...ADDRESSES),
  [...defaults('email-alert mailers nope', ...ADDRESSES), ...fromDefaults()], [...defaults('email-alert mailers nope'), ...fromDefaults(...ADDRESSES)],
  [...MAILERS, ...defaults('email-alert mailers nope', ...ADDRESSES), ...fromDefaults('email-alert mailers m')],
  [...defaults(...ADDRESSES), ...fromDefaults('email-alert mailers nope')], be('disabled', 'email-alert mailers nope', ...ADDRESSES),
];
const AUTH = [
  ...['u', 'U', 'nope'].map((name) => [...USERS, ...fe(`http-request auth if !{ http_auth(${name}) }`)]), [...fe('acl a http_auth(u)'), ...USERS],
  be('acl a http_auth_group(nope) admins'), fe('http-request set-header X %[http_auth(nope)]'), fe('http-request set-header X "a %[http_auth(nope)] b"'),
  fe('http-request set-header X http_auth(nope)'), fe('http-request set-header X %%[http_auth(nope)]'), fe('acl a hdr(x) http_auth(nope)'), fe('acl a "http_auth(nope)"'),
  fe('disabled', 'acl a http_auth(nope)'), fe('http-request return status 200 content-type text/plain string %[http_auth(nope)]'),
  fe('http-request return status 200 content-type text/plain lf-string %[http_auth(nope)]'), fe('stats enable', 'stats http-request auth unless { http_auth(nope) }'),
  be('use-server s if { http_auth(nope) }'), fe('http-request redirect location /%[http_auth(nope)]'),
  [...defaults('http-request auth if !{ http_auth(nope) }'), ...fromDefaults()],
];
const TRACK_SC = ['http-request track-sc0', 'tcp-request connection track-sc0', 'tcp-request session track-sc1', 'tcp-request content track-sc2'].map((rule) => fe(`${rule} src table nope`));
const TABLES = [
  ...TRACK_SC, be('http-request track-sc0 src table nope if TRUE'), fe('mode tcp', 'http-request track-sc0 src table nope'),
  ...['b', 'B', 'f', 'p/t', 'p/nope', 'nope/t'].map((name) => [...TABLE, ...PEERS, ...fe(`http-request track-sc0 src table ${name}`)]), [...be(), ...fe('http-request track-sc0 src table b')],
  [...be('disabled', 'stick-table type ip size 1m'), ...fe('http-request track-sc0 src table b')], fe('disabled', 'http-request track-sc0 src table nope'),
  be('disabled', 'http-request track-sc0 src table nope', 'enabled'), [...defaults('http-request track-sc0 src table nope'), ...fromDefaults()],
  [...defaults('disabled'), ...fromDefaults('http-request track-sc0 src table nope')], [...defaults('disabled'), ...fromDefaults('enabled', 'http-request track-sc0 src table nope')],
  ...['src,table_http_req_rate(', 'src,table_gpc0(', 'src,in_table(', 'sc_http_req_rate(0,', 'sc0_http_req_rate(', 'src_http_req_rate(']
    .flatMap((call) => ['b', 'nope', 'p/t', 'p/nope'].map((name) => [...TABLE, ...PEERS, ...fe(`http-request deny if { ${call}${name}) gt 5 }`)])),
  fe('http-request set-var(txn.x) src,table_gpc0(nope)'), fe('http-request set-header X %[src,table_gpc0(nope)]'), be('acl unused src_http_req_rate(nope) gt 5'),
  be('stick on src table nope'), be('stick match src table nope'), be('stick store-request src table nope'), [...TABLE, ...section('backend c', 'stick on src table b')], fe('stick on src table nope'),
];
const ERRORFILES = [
  fe('errorfiles nope'), fe('errorfiles nope 503'), be('errorfiles nope'), [...ERRORS, ...fe('errorfiles e')], [...fe('errorfiles e 503'), ...ERRORS], [...ERRORS, ...fe('errorfiles E')],
  fe('disabled', 'errorfiles nope'), fe('mode tcp', 'errorfiles nope'), [...defaults('errorfiles nope'), ...fromDefaults()], [...ERRORS, ...defaults('errorfiles nope'), ...fromDefaults('errorfiles e')],
  ...['http-request return status 503', 'http-request deny status 503', 'http-response deny status 503'].flatMap((rule) => [fe(`${rule} errorfiles nope`), [...ERRORS, ...fe(`${rule} errorfiles e`)]]),
];
const CONDITIONAL = [
  section('backend c', '.if defined(X)', 'server t 127.0.0.1:80 resolvers nope', '.endif'), ['.if defined(X)', ...be('errorfiles nope'), '.endif'],
];

const CONFIGS = [...RESOLVERS, ...TRACK, ...STICK_PEERS, ...MAIL, ...AUTH, ...TABLES, ...ERRORFILES, ...CONDITIONAL]
  .map((lines) => ['global', '    maxconn 100', ...section('defaults', ...TIMEOUTS), ...section('frontend main', 'bind :8079'), ...lines, ''].join('\n'));

describe.each([['2.4', 'haproxy:2.4.36'], ['3.0', 'haproxy:3.0.35'], ['3.4', IMAGE]])('references to undefined names in HAProxy %s', (_version, image) => {
  it('are reported exactly where HAProxy does not load the config', () => {
    const results = check(CONFIGS.map((text) => ({ label: text, load: 'haproxy.cfg', files: { 'haproxy.cfg': text } })), image);
    const wrong = CONFIGS.filter((text, i) => {
      const doc = new HaproxyParser().parse(text, 'file:///haproxy.cfg');
      return (results[i] !== 'ok') !== (undefinedReferenceRule(doc, collectDefinedNames(doc)).length > 0);
    });
    expect(wrong).toEqual([]);
  }, 120_000);
});
