import { Diagnostic } from 'vscode-languageserver/node';
import { HaproxyDirective, HaproxyDocument, HaproxySection, SectionType, Token } from '../../parser/ast';
import { VersionRegistry } from '../../registry/versionRegistry';
import { PROXY_SECTIONS, VersionContext, isTemplate, keywordOf, ruleError, versionContext } from './shared';

/** Upper bound on an address we are willing to inspect: config content is untrusted input. */
const MAX_ADDRESS_LENGTH = 256;

/** 2.4 skips a `listen` or `frontend` with an address when nothing follows it; later versions refuse the header itself. */
const HEADER_REFUSED_SINCE = '2.6';
/** Up to 2.6 HAProxy splits the headers off the version and only warns. */
const HTTPCHK_HEADERS_REFUSED_SINCE = '2.8';
/** Before, HAProxy read the leading digits of a port and dropped the rest. */
const PORT_SUFFIX_REFUSED_SINCE = '3.0';

/** An address with a port or a port range, such as `:80`, `*:80` or `[::1]:8080-8090`. */
const LISTEN_ADDRESS = /^[\w.*:[\]-]*:\d[\d-]{0,10}$/;

/** Position of the address in the lines that define servers. */
const ADDRESS_INDEX: ReadonlyMap<string, number> = new Map([['server', 1], ['server-template', 2]]);
const SERVER_SECTIONS: ReadonlySet<SectionType> = new Set<SectionType>(['backend', 'listen', 'peers', 'ring']);

/** Socket addresses, which have no port. */
const SOCKET_ADDRESS = /^(?:(?:stream|dgram|quic)\+)?(?:\/|(?:unix|uxdg|uxst|abnsz?|fd|sockpair|rhttp)@)/;
/** The host and what HAProxy takes for the port: everything after the last colon. */
const HOST_AND_PORT = /^(.*):([^:\]]*)$/;
/** `80-90`: only `bind` accepts a range. */
const PORT_RANGE = /^\d+-\d*$/;
/** Digits followed by a path (`8443/auth`), punctuation or letters. */
const PORT_WITH_SUFFIX = /^[+-]?\d+(?:\/[\w./~-]*|[,;.]|[a-z]+)$/;
/** `80xx`, `80nn`: digits to fill in. */
const PLACEHOLDER_DIGITS = /\d(?:x+|n+)$/;
/** What is left of a URL without a port, such as `http://app1`. */
const URL_REST = /^\/\/[\w./~-]+$/;

/** `listen stats *:1936`, the form HAProxy used before `bind`. */
function headerAddress(section: HaproxySection, context: VersionContext): Diagnostic[] {
  if ((section.type !== 'listen' && section.type !== 'frontend') || section.conditional) return [];
  const address = section.headerArgs[0];
  if (!section.nameToken || !address || address.value.length > MAX_ADDRESS_LENGTH) return [];
  if (!address.value.split(',').every((part) => LISTEN_ADDRESS.test(part))) return [];
  if (!context.isAtLeast(HEADER_REFUSED_SINCE) && !section.directives.some((d) => !d.conditional)) return [];
  return [ruleError(address.range,
    `HAProxy does not accept an address after the ${section.type} name. Write 'bind ${address.value}' on its own line in the section.`)];
}

/** `option httpchk GET / HTTP/1.1\r\nHost:\ app`: headers hidden after the HTTP version. */
function httpchkHeaders({ args }: HaproxyDirective, context: VersionContext): Diagnostic[] {
  const version = args[3];
  if (args[0]?.value.toLowerCase() !== 'httpchk' || !version?.value.includes('\r\n')) return [];
  if (!context.isAtLeast(HTTPCHK_HEADERS_REFUSED_SINCE)) return [];
  return [ruleError(version.range,
    `HAProxy ${HTTPCHK_HEADERS_REFUSED_SINCE} and later do not accept headers or a body after the HTTP version in 'option httpchk'. ` +
    `Move them to a separate line, such as 'http-check send hdr Host example.com'.`)];
}

/** Says what is wrong with a port HAProxy refuses; undefined for valid ports and for placeholders such as `PORT` or `{{ port }}`. */
function portProblem(host: string, port: string, context: VersionContext): string | undefined {
  if (/^https?$/.test(host) && URL_REST.test(port)) {
    return `'${host}:${port}' is a URL, and HAProxy only accepts '<host>:<port>' here.`;
  }
  // A colon in the host means IPv6 without brackets or a list, where the port cannot be told apart.
  if (host.includes(':') && !host.endsWith(']') && !/^https?:\/\//.test(host)) return undefined;
  if (PORT_RANGE.test(port)) return `'${port}' is a port range, which only 'bind' accepts. Write one port per server.`;
  if (/^https?$/.test(port)) return `'${port}' is not a port number. HAProxy does not accept service names here.`;
  if (!PORT_WITH_SUFFIX.test(port) || PLACEHOLDER_DIGITS.test(port) || !context.isAtLeast(PORT_SUFFIX_REFUSED_SINCE)) return undefined;
  const problem = `'${port}' is not a port number, and HAProxy ${PORT_SUFFIX_REFUSED_SINCE} and later refuse it.`;
  return port.includes('/')
    ? `${problem} A server address has no path: remove it, and use 'http-request set-path' if requests need it.`
    : problem;
}

/** `server app app1:8443/auth`: a port that is not a number. */
function serverPort(address: Token | undefined, context: VersionContext): Diagnostic[] {
  if (!address || address.value.length > MAX_ADDRESS_LENGTH || SOCKET_ADDRESS.test(address.value)) return [];
  const [, host, port] = HOST_AND_PORT.exec(address.value) ?? [];
  if (host === undefined || port === undefined) return [];
  const problem = portProblem(host, port, context);
  return problem ? [ruleError(address.range, problem)] : [];
}

function directiveProblems(section: HaproxySection, directive: HaproxyDirective, context: VersionContext): Diagnostic[] {
  if (directive.conditional) return [];
  const keyword = keywordOf(directive);
  if (keyword === 'option' && (PROXY_SECTIONS.has(section.type) || section.type === 'defaults')) {
    return httpchkHeaders(directive, context);
  }
  const addressIndex = ADDRESS_INDEX.get(keyword);
  return addressIndex !== undefined && SERVER_SECTIONS.has(section.type) ? serverPort(directive.args[addressIndex], context) : [];
}

/**
 * Reports syntax from older releases that keeps the selected version of HAProxy from starting: an
 * address in a `listen` or `frontend` header, headers inside `option httpchk`, and server ports
 * that are not a number. No setting turns it off, because these configs do not load. Lines inside
 * `.if` blocks and templates with branches are skipped: HAProxy may never read them as written.
 *
 * @param doc - Parsed document.
 * @param registry - Registry used to compare versions.
 * @param version - HAProxy version being validated against.
 * @returns One error per refused line.
 */
export function oldSyntaxRule(doc: HaproxyDocument, registry: VersionRegistry, version: string): Diagnostic[] {
  if (isTemplate(doc)) return [];
  const context = versionContext(registry, version);
  return doc.sections.flatMap((section) => [
    ...headerAddress(section, context),
    ...section.directives.flatMap((directive) => directiveProblems(section, directive, context)),
  ]);
}
