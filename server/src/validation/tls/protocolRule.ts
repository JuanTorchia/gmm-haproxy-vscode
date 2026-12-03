import { Diagnostic } from 'vscode-languageserver/node';
import { DirectiveArg, HaproxyDirective } from '../../parser/ast';
import { TlsProfile } from '../../registry/tlsProfiles';
import { TLS_RULES, TextFix, tlsDiagnostic } from './tlsDiagnostics';
import { globalDefault, SslLine, TlsRuleContext, valueAfter } from './tlsEndpoints';

const WEAK_VERSIONS: ReadonlySet<string> = new Set(['SSLv3', 'TLSv1.0', 'TLSv1.1']);
/** Versions enabled when nothing sets a minimum: HAProxy defaults to TLSv1.2 since 2.2. */
const DEFAULT_VERSIONS: readonly string[] = ['TLSv1.2', 'TLSv1.3'];
const MIN_VERSION_OPTION = 'ssl-min-ver';

const FORCE_FLAGS: ReadonlyMap<string, string> = new Map([
  ['force-sslv3', 'SSLv3'],
  ['force-tlsv10', 'TLSv1.0'],
  ['force-tlsv11', 'TLSv1.1'],
  ['force-tlsv12', 'TLSv1.2'],
  ['force-tlsv13', 'TLSv1.3'],
]);

const NO_FLAGS: ReadonlyMap<string, string> = new Map([
  ['no-tlsv12', 'TLSv1.2'],
  ['no-tlsv13', 'TLSv1.3'],
]);

/** HAProxy spells TLS 1.0 `TLSv1.0`; the Mozilla guideline spells it `TLSv1`. */
function haproxyVersion(mozillaName: string): string {
  return mozillaName === 'TLSv1' ? 'TLSv1.0' : mozillaName;
}

class ProtocolCheck {
  private readonly allowed: readonly string[];
  readonly minimum: string;

  constructor(private readonly profile: TlsProfile) {
    this.allowed = profile.protocols.map(haproxyVersion);
    this.minimum = this.allowed[0] ?? 'TLSv1.2';
  }

  /** Checks a version named explicitly by `ssl-min-ver` or a `force-*` flag. */
  explicit(version: string, token: DirectiveArg, fixText: string): Diagnostic | undefined {
    const fix: TextFix = { title: `Use the Mozilla ${this.profile.name} minimum (${this.minimum})`, newText: fixText };
    if (WEAK_VERSIONS.has(version)) {
      return tlsDiagnostic(TLS_RULES.weakProtocol, token.range,
        `${version} is enabled. SSLv3, TLSv1.0 and TLSv1.1 are insecure; ${this.profileWords()}. ` +
        `Use '${MIN_VERSION_OPTION} ${this.minimum}'.`, fix);
    }
    if (DEFAULT_VERSIONS.includes(version) && !this.allowed.includes(version)) {
      return tlsDiagnostic(TLS_RULES.protocolNotInProfile, token.range, this.notInProfileMessage(version), fix);
    }
    return undefined;
  }

  /** Checks the versions HAProxy enables by default when no minimum is set. */
  implicit(disabled: ReadonlySet<string>): string | undefined {
    const lowest = DEFAULT_VERSIONS.find((v) => !disabled.has(v));
    return lowest && !this.allowed.includes(lowest) ? lowest : undefined;
  }

  notInProfileMessage(version: string, byDefault = false): string {
    const hint = this.profile.name === 'modern'
      ? ', or set \'haproxy.tls.profile\' to "intermediate" if older clients must connect'
      : '';
    return `${version} is enabled${byDefault ? ' by default' : ''} but ${this.profileWords()}. ` +
      `Use '${MIN_VERSION_OPTION} ${this.minimum}'${hint}.`;
  }

  get minimumOption(): string {
    return `${MIN_VERSION_OPTION} ${this.minimum}`;
  }

  private profileWords(): string {
    return `the Mozilla ${this.profile.name} profile allows only ${this.allowed.join(' and ')}`;
  }
}

function explicitDiagnostics(args: readonly DirectiveArg[], check: ProtocolCheck): Diagnostic[] {
  const out: Diagnostic[] = [];
  const minimum = valueAfter(args, MIN_VERSION_OPTION);
  const minDiag = minimum ? check.explicit(minimum.value, minimum, check.minimum) : undefined;
  if (minDiag) out.push(minDiag);
  for (const arg of args) {
    const forced = FORCE_FLAGS.get(arg.value);
    const diag = forced ? check.explicit(forced, arg, check.minimumOption) : undefined;
    if (diag) out.push(diag);
  }
  return out;
}

function setsVersion(args: readonly DirectiveArg[]): boolean {
  return args.some((a) => a.value === MIN_VERSION_OPTION || FORCE_FLAGS.has(a.value));
}

function disabledVersions(...argLists: (readonly DirectiveArg[])[]): Set<string> {
  const disabled = new Set<string>();
  for (const args of argLists) {
    for (const arg of args) {
      const version = NO_FLAGS.get(arg.value);
      if (version) disabled.add(version);
    }
  }
  return disabled;
}

/** Bind lines that rely on HAProxy's default minimum, reported on the global default or on each `ssl` keyword. */
function implicitDiagnostics(binds: readonly SslLine[], globalOptions: HaproxyDirective | undefined, check: ProtocolCheck): Diagnostic[] {
  const globalArgs = globalOptions?.args ?? [];
  if (setsVersion(globalArgs)) return [];
  const out: Diagnostic[] = [];
  for (const bind of binds) {
    if (setsVersion(bind.directive.args)) continue;
    const version = check.implicit(disabledVersions(globalArgs, bind.directive.args));
    if (!version) continue;
    const message = check.notInProfileMessage(version, true);
    const title = `Add '${check.minimumOption}'`;
    if (globalOptions) {
      return [tlsDiagnostic(TLS_RULES.protocolNotInProfile, globalOptions.keyword.range, message,
        { title, newText: `${globalOptions.keyword.value} ${check.minimumOption}` })];
    }
    out.push(tlsDiagnostic(TLS_RULES.protocolNotInProfile, bind.sslToken.range, message,
      { title, newText: `ssl ${check.minimumOption}` }));
  }
  return out;
}

/**
 * Reports insecure protocol versions (`tls-weak-protocol`) and versions the
 * profile does not list (`tls-protocol-not-in-profile`), on `ssl-min-ver`,
 * `force-*` and, for listeners, on HAProxy's TLSv1.2 default minimum.
 *
 * @param context - TLS rule context.
 * @returns Protocol diagnostics.
 */
export function protocolRule(context: TlsRuleContext): Diagnostic[] {
  const { endpoints } = context;
  const check = new ProtocolCheck(context.profile);
  const out: Diagnostic[] = [];
  for (const global of endpoints.globals) {
    if (global.kind === 'options') out.push(...explicitDiagnostics(global.directive.args, check));
  }
  for (const line of endpoints.sslLines) out.push(...explicitDiagnostics(line.directive.args, check));
  const binds = endpoints.sslLines.filter((l) => l.side === 'bind');
  out.push(...implicitDiagnostics(binds, globalDefault(endpoints, 'bind', 'options'), check));
  return out;
}
