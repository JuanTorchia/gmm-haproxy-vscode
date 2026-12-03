import { Diagnostic } from 'vscode-languageserver/node';
import { TLS_RULES, TlsRuleId, tlsDiagnostic } from './tlsDiagnostics';
import { findArg, globalDefault, SslLine, TlsRuleContext } from './tlsEndpoints';

/** A listener option the profile expects on every `bind … ssl` line. */
interface RequiredFlag {
  readonly code: TlsRuleId;
  readonly flag: string;
  readonly message: string;
  /** Option that makes a listener exempt, e.g. explicitly managed ticket keys. */
  readonly exemptBy?: string;
}

/**
 * Reports listeners missing a required option: once on the global
 * `ssl-default-bind-options` when it exists (that is where the option belongs),
 * otherwise on the `ssl` keyword of each listener.
 */
function missingFlag(context: TlsRuleContext, required: RequiredFlag): Diagnostic[] {
  const globalOptions = globalDefault(context.endpoints, 'bind', 'options');
  if (globalOptions && findArg(globalOptions.args, required.flag)) return [];
  const lacking = context.endpoints.sslLines.filter((line) => isLacking(line, required));
  if (lacking.length === 0) return [];
  const title = `Add '${required.flag}'`;
  if (globalOptions) {
    return [tlsDiagnostic(required.code, globalOptions.keyword.range, required.message,
      { title, newText: `${globalOptions.keyword.value} ${required.flag}` })];
  }
  return lacking.map((line) => tlsDiagnostic(required.code, line.sslToken.range, required.message,
    { title, newText: `ssl ${required.flag}` }));
}

function isLacking(line: SslLine, required: RequiredFlag): boolean {
  const { args } = line.directive;
  if (line.side !== 'bind' || findArg(args, required.flag)) return false;
  return !(required.exemptBy && findArg(args, required.exemptBy));
}

/**
 * Reports listeners that keep the server's cipher order when the profile asks
 * for the client's (`tls-prefer-server-ciphers`): HAProxy needs
 * `prefer-client-ciphers`.
 *
 * @param context - TLS rule context.
 * @returns Diagnostics for listeners without `prefer-client-ciphers`.
 */
export function preferServerCiphersRule(context: TlsRuleContext): Diagnostic[] {
  // Every pinned profile prefers the client order; a profile preferring the server order needs no option.
  if (context.profile.serverPreferredOrder) return [];
  return missingFlag(context, {
    code: TLS_RULES.preferServerCiphers,
    flag: 'prefer-client-ciphers',
    message: `HAProxy uses the server's cipher order, but the Mozilla ${context.profile.name} profile lets the ` +
      "client choose (all its ciphers are strong). Add 'prefer-client-ciphers'.",
  });
}

/**
 * Reports listeners with TLS session tickets enabled (`tls-session-tickets`).
 * HAProxy generates its ticket keys at startup and never rotates them unless
 * `tls-ticket-keys` is managed, which weakens forward secrecy.
 *
 * @param context - TLS rule context.
 * @returns Diagnostics for listeners without `no-tls-tickets`, and for `tls-tickets` re-enabling them.
 */
export function sessionTicketsRule(context: TlsRuleContext): Diagnostic[] {
  const message = 'TLS session tickets are enabled with keys that are never rotated, which weakens forward ' +
    "secrecy. Add 'no-tls-tickets' as the Mozilla profiles do, or rotate keys with 'tls-ticket-keys'.";
  const out = missingFlag(context, {
    code: TLS_RULES.sessionTickets, flag: 'no-tls-tickets', message, exemptBy: 'tls-ticket-keys',
  });
  for (const line of context.endpoints.sslLines) {
    const reenabled = findArg(line.directive.args, 'tls-tickets');
    if (line.side === 'bind' && reenabled && !findArg(line.directive.args, 'tls-ticket-keys')) {
      out.push(tlsDiagnostic(TLS_RULES.sessionTickets, reenabled.range, message));
    }
  }
  return out;
}
