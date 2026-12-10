import { HaproxyParser } from '../../server/src/parser/parser';
import { ValidationProvider } from '../../server/src/validation/validator';
import { VersionRegistry } from '../../server/src/registry/versionRegistry';
import { HoverProvider } from '../../server/src/hover/hoverProvider';
import { CompletionProvider } from '../../server/src/completion/completionProvider';
import { Diagnostic, DiagnosticSeverity } from '../__mocks__/vscode-languageserver';

const parser = new HaproxyParser();
const registry = new VersionRegistry();

function validate(text: string, version: string): Diagnostic[] {
  return new ValidationProvider(registry, version).validate(parser.parse(text, 'test://catalog')) as Diagnostic[];
}

function errors(text: string, version: string): string[] {
  return validate(text, version)
    .filter((d) => d.severity === DiagnosticSeverity.Error)
    .map((d) => String(d.message));
}

/** Keywords added in 3.2 (native ACME, ssl-f-use, cpu-policy, pause). */
const HAPROXY_32 = `global
    expose-experimental-directives
    cpu-policy performance
    cpu-set drop-cpu 0
    acme.scheduler auto
    dns-accept-family ipv4

crt-store web
    load crt site.pem acme LE domains example.com

acme LE
    directory https://acme-v02.api.letsencrypt.org/directory
    account-key /etc/haproxy/acme.key
    contact admin@example.com
    challenge http-01
    keytype RSA
    bits 2048
    map virt@acme

defaults
    mode http
    timeout client 5s
    timeout server 5s
    timeout connect 5s
    option http-drop-request-trailers

frontend fe
    bind :443 ssl
    ssl-f-use crt site.pem acme LE
    http-request pause 100ms
    http-response pause 10ms
    default_backend be

backend be
    server s1 127.0.0.1:80 check idle-ping 1s check-reuse-pool strict-maxconn
`;

/** Keywords added in 3.4 (healthcheck section, large/small buffers, binary headers). */
const HAPROXY_34 = `global
    tune.bufsize.large 65536
    tune.bufsize.small 1024

healthcheck hc1
    type httpchk GET /health
    http-check expect status 200

acme LE
    directory https://acme.example.com/directory
    profile shortlived
    eab-key-id kid
    dns-delay 30s

defaults
    mode http
    timeout client 5s
    timeout server 5s
    timeout connect 5s
    option use-small-buffers

frontend fe
    bind :80
    http-request set-headers-bin var(txn.h)
    default_backend be

backend be
    server s1 127.0.0.1:80 check healthcheck hc1
`;

/** Keywords added in 3.5 (HTTP hardening profiles, decompression, OCSP from rules). */
const HAPROXY_35 = `http-hardening edge from basic-web
    reject-lowercase-method on
    delete-all-trailer-fields off

defaults
    mode http
    timeout client 5s
    timeout server 5s
    timeout connect 5s

frontend fe
    bind :80
    decompression
    http-request do-ocsp-request
    default_backend be

backend be
    server s1 127.0.0.1:80
`;

describe('HAProxy 3.2–3.5 keywords', () => {
  it('accepts the 3.2 additions from 3.2 on', () => {
    for (const version of ['3.2', '3.3', '3.4', '3.5']) {
      expect(errors(HAPROXY_32, version)).toEqual([]);
    }
  });

  it('rejects the 3.2 additions in 3.1 with the version that introduced them', () => {
    const found = errors(HAPROXY_32, '3.1');
    expect(found).toEqual(expect.arrayContaining([
      "Unknown directive 'cpu-policy'. It may be available since HAProxy 3.2.",
      "Unknown directive 'directory'. It may be available since HAProxy 3.2.",
      "Unknown directive 'ssl-f-use'. It may be available since HAProxy 3.2.",
      "'pause' is not available in HAProxy 3.1; it was added in HAProxy 3.2. Raise haproxy.version or use another action.",
    ]));
  });

  it('accepts the 3.4 additions from 3.4 on', () => {
    expect(errors(HAPROXY_34, '3.4')).toEqual([]);
    expect(errors(HAPROXY_34, '3.5')).toEqual([]);
  });

  it('rejects the 3.4 additions in 3.2', () => {
    const found = errors(HAPROXY_34, '3.2');
    expect(found).toEqual(expect.arrayContaining([
      "Unknown directive 'tune.bufsize.large'. It may be available since HAProxy 3.4.",
      "Unknown directive 'option use-small-buffers'. It may be available since HAProxy 3.4.",
      "Unknown directive 'profile'. It may be available since HAProxy 3.4.",
    ]));
  });

  it('accepts the 3.5 additions only in 3.5', () => {
    expect(errors(HAPROXY_35, '3.5')).toEqual([]);
    expect(errors(HAPROXY_35, '3.4')).toEqual(expect.arrayContaining([
      "Unknown directive 'reject-lowercase-method'. It may be available since HAProxy 3.5.",
      "Unknown directive 'decompression'. It may be available since HAProxy 3.5.",
    ]));
  });

  it('parses the crt-store, traces and fcgi-app sections', () => {
    const config = 'traces\n    trace h1 sink stderr\n\nfcgi-app php\n    docroot /var/www\n\ncrt-store\n    crt-base /etc/ssl\n';
    expect(parser.parse(config, 'test://sections').sections.map((s) => s.type)).toEqual(['traces', 'fcgi-app', 'crt-store']);
    expect(errors(config, '3.2')).toEqual([]);
  });
});

describe('keywords removed in HAProxy 3.5', () => {
  const removed: readonly [string, string][] = [
    ['backend be\n    dispatch 10.0.0.1:80\n', 'dispatch'],
    ['backend be\n    transparent\n', 'transparent'],
    ['backend be\n    option transparent\n', 'option transparent'],
    ['global\n    master-worker\n', 'master-worker'],
    ['global\n    tune.quic.frontend.max-idle-timeout 30s\n', 'tune.quic.frontend.max-idle-timeout'],
  ];

  for (const [config, name] of removed) {
    it(`reports '${name}' as removed in 3.5 with a migration hint`, () => {
      const [message] = errors(config, '3.5');
      expect(message).toContain(`'${name}' was removed in HAProxy 3.5`);
      expect(message).toMatch(/instead/);
    });

    it(`only warns about '${name}' in 3.4`, () => {
      expect(errors(config, '3.4')).toEqual([]);
      expect(validate(config, '3.4').some((d) => d.severity === DiagnosticSeverity.Warning)).toBe(true);
    });
  }

  it('reports no-quic as removed in 3.3', () => {
    expect(errors('global\n    no-quic\n', '3.3')[0]).toContain("Use 'tune.quic.listen off' instead.");
    expect(errors('global\n    no-quic\n', '3.2')).toEqual([]);
  });
});

describe('valid constructs that used to be reported', () => {
  const valid: readonly [string, string][] = [
    ['inverted option', 'defaults\n    mode http\n    no option abortonclose\n'],
    ['three-word keyword', 'frontend fe\n    bind :80\n    capture request header Host len 64\n'],
    ['action argument in parentheses', 'backend be\n    option httpchk\n    http-check set-var(check.path) str(/health)\n'],
    ['HTTP rules after switch-mode http', [
      'frontend fe', '    mode tcp', '    bind :80', '    tcp-request inspect-delay 1s',
      '    tcp-request content switch-mode http if HTTP', '    http-request set-header x-mode upgraded', '',
    ].join('\n')],
    ['HTTP timeout in a TCP defaults section', 'defaults\n    mode tcp\n    timeout http-request 10s\n'],
    ['HTTP health checks in a TCP backend', 'backend be\n    mode tcp\n    option httpchk\n    http-check send meth GET uri /\n'],
    ['global keyword missing from the manual list', 'global\n    thread-groups 2\n'],
    ['action named with its argument in the matrix', 'frontend fe\n    bind :80\n    tcp-request connection expect-proxy layer4\n'],
  ];

  for (const [label, config] of valid) {
    it(`accepts ${label}`, () => {
      expect(errors(config, '3.4')).toEqual([]);
    });
  }
});

describe('editor features on generated keywords', () => {
  const config = 'acme LE\n    directory https://acme.example.com/directory\n    \n';

  it('shows hover documentation from the manual', () => {
    const doc = parser.parse(config, 'test://hover');
    const hover = new HoverProvider(registry, '3.2').provideHover(doc, { line: 1, character: 6 });
    const value = hover && typeof hover.contents === 'object' && 'value' in hover.contents ? hover.contents.value : '';
    expect(value).toContain('directory');
    expect(value).toContain('docs.haproxy.org');
  });

  it('completes acme keywords inside an acme section', () => {
    const doc = parser.parse(config, 'test://completion');
    const items = new CompletionProvider(registry, '3.2').provideCompletions(doc, { line: 2, character: 4 });
    expect(items.map((i) => i.label)).toEqual(expect.arrayContaining(['directory', 'contact', 'challenge', 'keytype']));
  });
});
