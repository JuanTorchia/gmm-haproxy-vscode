import { HaproxyParser } from '../../server/src/parser/parser';
import { ValidationProvider } from '../../server/src/validation/validator';
import { VersionRegistry } from '../../server/src/registry/versionRegistry';
import { Diagnostic, DiagnosticSeverity } from '../__mocks__/vscode-languageserver';

const parser = new HaproxyParser();
const registry = new VersionRegistry();
const { Error: ERROR, Warning: WARNING } = DiagnosticSeverity;

/** Errors and warnings reported on the second line, the directive under test. */
function severities(section: string, line: string, version = '3.2'): number[] {
  return diagnose(section, line, version).map((d) => d.severity ?? 0);
}

function diagnose(section: string, line: string, version = '3.2'): Diagnostic[] {
  const doc = parser.parse(`${section}\n    ${line}\n`, 'test://capability');
  return (new ValidationProvider(registry, version).validate(doc) as Diagnostic[]).filter(
    (d) => d.range.start.line === 1 && (d.severity === ERROR || d.severity === WARNING)
  );
}

// Every expectation below was checked with `haproxy -c` on 2.4, 2.5, 2.6, 2.8, 3.0, 3.1, 3.2, 3.3, 3.4 and 3.5.
describe('directive of the other proxy type', () => {
  const ignoredInBackend = [
    'option httplog', 'option httplog clf', 'option tcplog', 'timeout client 30s', 'timeout client-fin 30s', 'bind :81',
    'monitor-uri /up', 'monitor fail if TRUE', 'backlog 10', 'maxconn 10', 'default_backend b', 'use_backend b',
    'capture request header Host len 10', 'log-format %ci', 'rate-limit sessions 10', 'clitcpka-cnt 1',
  ];
  const ignoredInFrontend = [
    'balance roundrobin', 'cookie SRV insert', 'fullconn 10', 'hash-type consistent', 'http-check send-state',
    'http-reuse safe', 'option httpchk', 'option redispatch', 'option tcp-check', 'retries 3', 'source 0.0.0.0',
    'stick on src', 'tcp-check connect', 'timeout connect 1s', 'timeout server 1s', 'timeout check 1s', 'force-persist if TRUE',
  ];
  for (const version of ['2.4', '2.8', '3.0', '3.2', '3.5']) {
    for (const line of ignoredInBackend) {
      it(`warns about '${line}' in a backend (${version})`, () => {
        expect(severities('backend b', line, version)).toEqual([WARNING]);
      });
    }
    for (const line of ignoredInFrontend) {
      it(`warns about '${line}' in a frontend (${version})`, () => {
        expect(severities('frontend f', line, version)).toEqual([WARNING]);
      });
    }
  }

  it("explains it like HAProxy, in the section's own terms", () => {
    expect(diagnose('backend web', 'timeout client 30s')[0]?.message).toBe(
      "'timeout client' is ignored because a 'backend' section has no frontend capability. " +
        'Remove it or move it to one of: defaults, frontend, listen.'
    );
    expect(diagnose('frontend f', 'balance roundrobin')[0]?.message).toContain(
      "'balance' is ignored because a 'frontend' section has no backend capability."
    );
  });

  it('does not add a mode error to an ignored directive', () => {
    const doc = parser.parse('backend b\n    mode tcp\n    monitor-uri /up\n', 'test://capability');
    const errors = (new ValidationProvider(registry, '3.2').validate(doc) as Diagnostic[]).filter((d) => d.severity === ERROR);
    expect(errors).toEqual([]);
  });

  it('says nothing about unique-id-header in a backend', () => {
    expect(severities('backend b', 'unique-id-header X-Id')).toEqual([]);
  });

  const refused: ReadonlyArray<readonly [string, string]> = [
    ['frontend f', 'server s 127.0.0.1:1'], ['frontend f', 'server-template s 1-2 127.0.0.1:1'],
    ['frontend f', 'default-server check'], ['frontend f', 'use-server s if TRUE'], ['frontend f', 'retry-on none'],
    ['frontend f', 'use-fcgi-app app'], ['frontend f', 'tcp-response content accept'],
    ['frontend f', 'tcp-response inspect-delay 1s'], ['backend b', 'declare capture request len 10'],
    ['backend b', 'tcp-request connection accept'], ['backend b', 'tcp-request session accept'],
    ['backend b', 'tcp-request content capture src len 10'],
    ['defaults', 'server s 127.0.0.1:1'], ['defaults', 'bind :81'], ['defaults', 'use_backend b'],
    ['defaults', 'monitor fail if TRUE'], ['defaults', 'stick on src'], ['defaults', 'force-persist if TRUE'],
    ['defaults', 'dispatch 127.0.0.1:1'],
  ];
  for (const version of ['2.4', '3.2', '3.4']) {
    for (const [section, line] of refused) {
      it(`keeps the error for '${line}' in ${section} (${version})`, () => {
        expect(severities(section, line, version)).toContain(ERROR);
      });
    }
  }

  it('keeps the error for newer refused directives', () => {
    expect(severities('frontend f', 'hash-preserve-affinity always', '3.2')).toEqual([ERROR]);
    expect(severities('frontend f', 'be-unpublished', '3.4')).toEqual([ERROR]);
    expect(severities('backend b', 'force-be-switch if TRUE', '3.4')).toEqual([ERROR]);
    expect(severities('backend b', 'quic-initial accept', '3.2')).toEqual([ERROR]);
  });

  // HAProxy 3.2 and later report these flags as an "unknown option" there and do not start.
  for (const [section, line] of [
    ['backend b', 'option dontlognull'], ['backend b', 'no option dontlognull'], ['backend b', 'option logasap'],
    ['backend b', 'option clitcpka'], ['frontend f', 'option allbackups'], ['frontend f', 'option srvtcpka'],
    ['frontend f', 'option prefer-last-server'],
  ] as const) {
    it(`warns about '${line}' in ${section} up to 3.1 and rejects it from 3.2`, () => {
      expect(severities(section, line, '3.0')).toEqual([WARNING]);
      expect(severities(section, line, '3.1')).toEqual([WARNING]);
      expect(severities(section, line, '3.2')).toEqual([ERROR]);
      expect(severities(section, line, '3.5')).toEqual([ERROR]);
    });
  }

  it("still rejects 'no' on an option that cannot be inverted", () => {
    expect(severities('backend b', 'no option httplog')).toEqual([ERROR]);
  });

});

describe('no log', () => {
  for (const section of ['defaults', 'frontend f', 'backend b', 'listen l']) {
    it(`is accepted in ${section}, while log still needs a target`, () => {
      expect(severities(section, 'no log')).toEqual([]);
      expect(severities(section, 'log')).toEqual([ERROR]);
      expect(severities(section, 'default log')).toEqual([ERROR]);
    });
  }

  it('does not excuse a directive that cannot be inverted', () => {
    expect(severities('frontend f', 'no maxconn')).toEqual([ERROR]);
  });
});
