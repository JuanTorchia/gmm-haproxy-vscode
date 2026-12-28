import { DirectiveArg, HaproxyDirective, HaproxyDocument, HaproxySection } from '../../parser/ast';
import { TlsProfile } from '../../registry/tlsProfiles';
import { FileLookup, keywordOf } from '../rules/shared';

/** Which side of HAProxy a TLS setting applies to: listeners (`bind`) or outgoing connections (`server`). */
export type TlsSide = 'bind' | 'server';

/** A `bind`, `server` or `default-server` line that enables TLS with `ssl`. */
export interface SslLine {
  readonly side: TlsSide;
  readonly section: HaproxySection;
  readonly directive: HaproxyDirective;
  /** The `ssl` keyword argument. */
  readonly sslToken: DirectiveArg;
}

/** A global `ssl-default-<side>-<kind>` directive. */
export interface GlobalDefault {
  readonly side: TlsSide;
  readonly kind: 'options' | 'ciphers' | 'ciphersuites';
  readonly directive: HaproxyDirective;
}

/** Everything TLS-related the lint rules read, collected once per document. */
export interface TlsEndpoints {
  readonly globals: readonly GlobalDefault[];
  readonly sslLines: readonly SslLine[];
  /** All global directives, for settings like `tune.ssl.default-dh-param`. */
  readonly globalDirectives: readonly HaproxyDirective[];
}

const SSL_LINE_SIDES: ReadonlyMap<string, TlsSide> = new Map([
  ['bind', 'bind'],
  ['server', 'server'],
  ['default-server', 'server'],
  ['server-template', 'server'],
]);

/**
 * @param directive - Any directive outside `global`.
 * @returns The side it configures TLS for, or `undefined` when it is not a listener or server line.
 */
export function sideOf(directive: HaproxyDirective): TlsSide | undefined {
  return SSL_LINE_SIDES.get(keywordOf(directive));
}

const GLOBAL_DEFAULT = /^ssl-default-(bind|server)-(options|ciphers|ciphersuites)$/;

/**
 * Collects the global TLS defaults and every line that enables `ssl`.
 *
 * @param doc - Parsed document.
 * @returns The TLS endpoints of the document.
 */
export function collectTlsEndpoints(doc: HaproxyDocument): TlsEndpoints {
  const globals: GlobalDefault[] = [];
  const sslLines: SslLine[] = [];
  const globalDirectives: HaproxyDirective[] = [];
  for (const section of doc.sections) {
    for (const directive of section.directives) {
      const keyword = keywordOf(directive);
      if (section.type === 'global') {
        globalDirectives.push(directive);
        const match = GLOBAL_DEFAULT.exec(keyword);
        if (match) globals.push({ side: match[1] as TlsSide, kind: match[2] as GlobalDefault['kind'], directive });
        continue;
      }
      const side = sideOf(directive);
      const sslToken = side ? findArg(directive.args, 'ssl') : undefined;
      if (side && sslToken) sslLines.push({ side, section, directive, sslToken });
    }
  }
  return { globals, sslLines, globalDirectives };
}

/**
 * @param endpoints - Collected endpoints.
 * @param side - Listener or server side.
 * @param kind - Which default.
 * @returns The last matching global default (HAProxy keeps the last one).
 */
export function globalDefault(
  endpoints: TlsEndpoints,
  side: TlsSide,
  kind: GlobalDefault['kind']
): HaproxyDirective | undefined {
  const matches = endpoints.globals.filter((g) => g.side === side && g.kind === kind);
  return matches[matches.length - 1]?.directive;
}

/**
 * @param args - Directive arguments.
 * @param name - Option keyword, matched case-sensitively like HAProxy does.
 * @returns The first argument equal to `name`.
 */
export function findArg(args: readonly DirectiveArg[], name: string): DirectiveArg | undefined {
  return args.find((a) => a.value === name);
}

/**
 * @param args - Directive arguments.
 * @param name - Option keyword that takes one value, e.g. `ssl-min-ver`.
 * @returns The argument following the keyword.
 */
export function valueAfter(args: readonly DirectiveArg[], name: string): DirectiveArg | undefined {
  const index = args.findIndex((a) => a.value === name);
  return index === -1 ? undefined : args[index + 1];
}

/** What every TLS rule reads: the active profile, the collected endpoints and the file lookup. */
export interface TlsRuleContext {
  readonly profile: TlsProfile;
  readonly endpoints: TlsEndpoints;
  readonly sections: readonly HaproxySection[];
  /** Reads referenced files inside the workspace. Absent when the document is not on disk. */
  readonly files?: FileLookup;
}
