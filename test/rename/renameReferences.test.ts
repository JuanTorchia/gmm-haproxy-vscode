import { FIXTURE_SETS, Fixture, definitions, readFiles, renameIn } from './renameFixtures';

const [single, split] = FIXTURE_SETS as [Fixture, Fixture];

/** `file: line` of every line a rename started on the definition `label` changes. */
function changedLines(fixture: Fixture, label: string, newName: string): string[] {
  const at = definitions(fixture).find((d) => d.label === label);
  if (!at) throw new Error(`No definition '${label}'`);
  const before = readFiles(fixture.root);
  return Object.entries(renameIn(fixture, at, newName)).flatMap(([file, text]) => {
    const old = (before[file] ?? '').split('\n');
    return text.split('\n').filter((line, i) => line !== old[i]).map((line) => `${file}: ${line.trim()}`);
  });
}

function changedInSingle(label: string, newName = 'NEW'): string[] {
  return changedLines(single, label, newName).map((line) => line.replace('haproxy.cfg: ', ''));
}

describe('references a rename follows', () => {
  it('a stick table: track-sc, stick, bracketed, src_ and converter forms', () => {
    expect(changedInSingle('backend st_abuse')).toEqual([
      'http-request track-sc0 src table NEW',
      'http-request deny deny_status 429 if { sc_http_req_rate(0,NEW) gt 50 } or { sc0_http_req_rate(NEW) gt 50 }',
      'http-request deny if { src,table_http_req_rate(mesh/shared) gt 100 } or { src,in_table(NEW) } is_api',
      'stick on src table NEW',
      'backend NEW from base',
    ]);
    expect(changedInSingle('backend st_copy')).toContain(
      'stick-table type ip size 1k store http_req_rate(10s) peers mesh write-to NEW');
    expect(changedInSingle('backend bandwidth')).toContain('filter bwlim-out slow limit 1m key src table NEW');
  });

  it('a frontend, including the table after an array index', () => {
    expect(changedInSingle('frontend edge')).toEqual([
      'frontend NEW from base',
      'http-request deny if { src_http_req_rate(NEW) gt 100 } { sc_get_gpc(0,2,NEW) gt 1 }',
      'http-request deny if { fe_conn(NEW) gt 1000 } or { fe_conn(metrics) gt 10 }',
    ]);
  });

  it('a backend, without touching the one that differs only in case', () => {
    expect(changedInSingle('backend api')).toEqual([
      'stats scope NEW',
      'acl api_down nbsrv(NEW) lt 1',
      `http-request set-header X-Load "%[be_conn(NEW)]/%[nbsrv('NEW')] %[srv_conn(NEW/s1)]"`,
      'use_backend NEW if is_api !api_down || IS_API',
      'default_backend NEW',
      'backend NEW from base',
      'use-server web2 unless { srv_is_up(NEW/web2) }',
      'server s2 127.0.0.1:82 track NEW/web3',
    ]);
    expect(changedInSingle('backend API')).toEqual([
      'use_backend NEW if any_api', 'server S1 app.internal:80 track NEW/s1', 'backend NEW from base',
    ]);
  });

  it('a server, within its own backend and as backend/server', () => {
    expect(changedInSingle('server s1')).toEqual([
      `http-request set-header X-Load "%[be_conn(api)]/%[nbsrv('api')] %[srv_conn(api/NEW)]"`,
      'use-server NEW if { srv_is_up(NEW) }',
      'server NEW app.internal:80 check',
      'server s2 app.internal:80 track NEW',
    ]);
  });

  it('the prefix of the servers a server-template creates', () => {
    expect(changedInSingle('server web')).toEqual([
      'use-server NEW2 unless { srv_is_up(api/NEW2) }',
      'server-template NEW 1-3 app.internal:80 check resolvers dns',
      'server s2 127.0.0.1:82 track api/NEW3',
    ]);
  });

  it('an ACL, skipping the patterns of an anonymous ACL', () => {
    expect(changedInSingle('acl is_api')).toEqual([
      'acl NEW path_beg /api',
      'acl any_api acl(NEW,!is_api:v2)',
      'http-request deny if { src,table_http_req_rate(mesh/shared) gt 100 } or { src,in_table(st_abuse) } NEW',
      'http-request deny if ! NEW { path_beg is_api }',
      'http-request cache-use static if NEW',
      'use_backend api if NEW !api_down || IS_API',
    ]);
  });

  it('userlists, resolvers, peers and caches', () => {
    expect(changedInSingle('userlist ops')).toEqual([
      'userlist NEW', 'http-request auth realm ops if !{ http_auth(NEW) }', 'acl is_ops http_auth_group(NEW) admins',
    ]);
    expect(changedInSingle('resolvers dns')).toEqual([
      'httpclient.resolvers.id NEW', 'resolvers NEW', 'http-request do-resolve(txn.dst,NEW,ipv4) hdr(host),lower',
      'default-server resolvers NEW init-addr none', 'server-template web 1-3 app.internal:80 check resolvers NEW',
    ]);
    expect(changedInSingle('peers mesh')).toHaveLength(4);
    expect(changedInSingle('cache static')).toHaveLength(4);
  });

  it('files loaded with the config, SPOE agents included', () => {
    expect(changedLines(split, 'backend api', 'NEW')).toEqual([
      'conf.d/10-frontend.cfg: use_backend NEW if { srv_is_up(NEW/s1) }',
      'conf.d/20-backends.cfg: backend NEW from web',
      'conf.d/20-backends.cfg: server s1 127.0.0.1:81 track NEW/s1',
    ]);
    expect(changedLines(split, 'backend waf_agents', 'NEW')).toEqual([
      'conf.d/20-backends.cfg: backend NEW from web', 'spoe/waf.conf: use-backend NEW',
    ]);
    expect(changedLines(split, 'defaults web', 'NEW')).toHaveLength(6);
  });
});
