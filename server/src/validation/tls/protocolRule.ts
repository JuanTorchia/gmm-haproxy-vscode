import { Diagnostic } from 'vscode-languageserver/node';
import { DirectiveArg, HaproxyDirective, SourceRange } from '../../parser/ast';
import { TlsProfile } from '../../registry/tlsProfiles';
import { TLS_RULES, TextFix, TlsRuleId, tlsDiagnostic } from './tlsDiagnostics';
import { globalDefault, SslLine, TlsRuleContext, valueAfter } from './tlsEndpoints';
import { FORCE_FLAGS, MIN_VERSION_OPTION, LayersByDirective, layersByDirective, minimumConflict } from './versionRange';

const WEAK_VERSIONS: ReadonlySet<string> = new Set(['SSLv3', 'TLSv1.0', 'TLSv1.1']);
/** Versions enabled when nothing sets a minimum: HAProxy defaults to TLSv1.2 since 2.2. */
const DEFAULT_VERSIONS: readonly string[] = ['TLSv1.2', 'TLSv1.3'];

const NO_FLAGS: ReadonlyMap<string, string> = new Map([
  ['no-tlsv12', 'TLSv1.2'],
  ['no-tlsv13', 'TLSv1.3'],
]);

/** A change to the minimum version: applied by a quick fix, or explained when it would break the config. */
interface MinimumChange {
  readonly fix?: TextFix;
  readonly conflict?: string;
}

/** HAProxy spells TLS 1.0 `TLSv1.0`; the Mozilla guideline spells it `TLSv1`. */
function haproxyVersion(mozillaName: string): string {
  return mozillaName === 'TLSv1' ? 'TLSv1.0' : mozillaName;
}

class ProtocolCheck {
  private readonly allowed: readonly string[];
  private readonly minimum: string;
  private readonly profile: TlsProfile;
  private readonly lines: LayersByDirective;

  constructor(context: TlsRuleContext) {
    this.profile = context.profile;
    this.lines = layersByDirective(context);
    this.allowed = this.profile.protocols.map(haproxyVersion);
    this.minimum = this.allowed[0] ?? 'TLSv1.2';
  }

  /** Checks a version named explicitly by `ssl-min-ver` or a `force-*` flag. */
  explicit(version: string, token: DirectiveArg, directive: HaproxyDirective): Diagnostic | undefined {
    const isValue = !FORCE_FLAGS.has(token.value);
    const words = isValue ? [this.minimum] : [MIN_VERSION_OPTION, this.minimum];
    const args = directive.args.flatMap((a) => (a === token ? words : [a.value]));
    const change = (): MinimumChange => this.change(directive, args,
      { title: `Use the Mozilla ${this.profile.name} minimum (${this.minimum})`, newText: words.join(' ') });
    if (WEAK_VERSIONS.has(version)) {
      return this.diagnostic(TLS_RULES.weakProtocol, token.range,
        `${version} is enabled. SSLv3, TLSv1.0 and TLSv1.1 are insecure; ${this.profileWords()}. ` +
        `Use '${this.minimumOption}'.`, change());
    }
    if (DEFAULT_VERSIONS.includes(version) && !this.allowed.includes(version)) {
      return this.diagnostic(TLS_RULES.protocolNotInProfile, token.range, this.notInProfileMessage(version), change());
    }
    return undefined;
  }

  /** Reports a listener's default minimum on `keyword`, with a fix that adds the profile's after it. */
  byDefault(version: string, keyword: DirectiveArg, directive: HaproxyDirective): Diagnostic {
    const args = [MIN_VERSION_OPTION, this.minimum, ...directive.args.map((a) => a.value)];
    return this.diagnostic(TLS_RULES.protocolNotInProfile, keyword.range, this.notInProfileMessage(version, true),
      this.change(directive, args,
        { title: `Add '${this.minimumOption}'`, newText: `${keyword.value} ${this.minimumOption}` }));
  }

  /** Checks the versions HAProxy enables by default when no minimum is set. */
  implicit(disabled: ReadonlySet<string>): string | undefined {
    const lowest = DEFAULT_VERSIONS.find((v) => !disabled.has(v));
    return lowest && !this.allowed.includes(lowest) ? lowest : undefined;
  }

  private notInProfileMessage(version: string, byDefault = false): string {
    const hint = this.profile.name === 'modern'
      ? ', or set \'haproxy.tls.profile\' to "intermediate" if older clients must connect'
      : '';
    return `${version} is enabled${byDefault ? ' by default' : ''} but ${this.profileWords()}. ` +
      `Use '${MIN_VERSION_OPTION} ${this.minimum}'${hint}.`;
  }

  private change(directive: HaproxyDirective, args: readonly string[], fix: TextFix): MinimumChange {
    const conflict = minimumConflict(this.lines, { directive, args });
    return conflict ? { conflict } : { fix };
  }

  private diagnostic(code: TlsRuleId, range: SourceRange, message: string, { fix, conflict }: MinimumChange): Diagnostic {
    return tlsDiagnostic(code, range, conflict ? `${message} ${conflict}` : message, fix);
  }

  private get minimumOption(): string {
    return `${MIN_VERSION_OPTION} ${this.minimum}`;
  }

  private profileWords(): string {
    return `the Mozilla ${this.profile.name} profile allows only ${this.allowed.join(' and ')}`;
  }
}

function explicitDiagnostics(directive: HaproxyDirective, check: ProtocolCheck): Diagnostic[] {
  const { args } = directive;
  const out: Diagnostic[] = [];
  const minimum = valueAfter(args, MIN_VERSION_OPTION);
  const minDiag = minimum ? check.explicit(minimum.value, minimum, directive) : undefined;
  if (minDiag) out.push(minDiag);
  for (const arg of args) {
    const forced = FORCE_FLAGS.get(arg.value);
    const diag = forced ? check.explicit(forced, arg, directive) : undefined;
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
    if (globalOptions) return [check.byDefault(version, globalOptions.keyword, globalOptions)];
    out.push(check.byDefault(version, bind.sslToken, bind.directive));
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
  const check = new ProtocolCheck(context);
  const out: Diagnostic[] = [];
  for (const global of endpoints.globals) {
    if (global.kind === 'options') out.push(...explicitDiagnostics(global.directive, check));
  }
  for (const line of endpoints.sslLines) out.push(...explicitDiagnostics(line.directive, check));
  const binds = endpoints.sslLines.filter((l) => l.side === 'bind');
  out.push(...implicitDiagnostics(binds, globalDefault(endpoints, 'bind', 'options'), check));
  return out;
}
