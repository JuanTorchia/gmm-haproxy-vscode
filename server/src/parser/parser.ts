import {
  HaproxyDocument,
  HaproxySection,
  HaproxyDirective,
  SectionType,
  SourceRange,
  Token,
  ParseError,
} from './ast';
import { TrailingBackslash, makeRange, scanLine } from './tokenizer';
import { resolveDefaultsParents } from './defaultsInheritance';

const SECTION_KEYWORDS = new Set<string>([
  'global', 'defaults', 'frontend', 'backend', 'listen',
  'userlist', 'peers', 'resolvers', 'mailers', 'ring',
  'log-forward', 'program', 'http-errors', 'cache', 'acme',
  'dynamic-update',
  'log-profile',
  'crt-store', 'traces', 'fcgi-app', 'healthcheck', 'http-hardening', 'loggers',
]);

const PREPROCESSOR_DIRECTIVES = new Set<string>([
  '.alert', '.else', '.elif', '.endif', '.if', '.notice', '.warning',
]);

/**
 * Fault-tolerant HAProxy config parser.
 * Produces a typed AST even for partial or broken configs.
 */
export class HaproxyParser {
  parse(text: string, uri: string): HaproxyDocument {
    const lines = text.split(/\r?\n/);
    const sectionBuilders: SectionBuilder[] = [];
    const parseErrors: ParseError[] = [];

    let currentSection: SectionBuilder | null = null;
    let conditionalDepth = 0;

    for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
      const rawLine = lines[lineIndex] ?? '';
      const tokens: Token[] = [];
      const { endCharacter, trailingBackslash } = scanLine(rawLine, tokens, lineIndex);
      if (trailingBackslash) {
        parseErrors.push(trailingBackslashError(trailingBackslash, makeRange(lineIndex, endCharacter - 1, lineIndex, endCharacter)));
      }

      const firstToken = tokens[0];
      if (!firstToken) continue;
      const keyword = firstToken.value.toLowerCase();

      if (PREPROCESSOR_DIRECTIVES.has(keyword)) {
        if (keyword === '.if') conditionalDepth++;
        else if (keyword === '.endif' && conditionalDepth > 0) conditionalDepth--;
        continue;
      }
      const inConditional = conditionalDepth > 0;

      if (SECTION_KEYWORDS.has(keyword)) {
        if (currentSection) {
          sectionBuilders.push(currentSection);
        }

        // Detect optional `from <defaults-name>` clause in the section header
        const fromIdx = tokens.findIndex((t, i) => i > 0 && t.value.toLowerCase() === 'from');
        const fromToken = fromIdx !== -1 ? tokens[fromIdx + 1] : undefined;

        // tokens[1] is the section name unless it is the `from` keyword itself
        const rawNameToken = tokens[1];
        const nameToken = rawNameToken?.value.toLowerCase() !== 'from' ? rawNameToken : undefined;
        const name = nameToken?.value ?? '';

        currentSection = new SectionBuilder(
          keyword as SectionType,
          name,
          nameToken,
          fromToken,
          makeRange(lineIndex, 0, lineIndex, rawLine.length),
          tokens.slice(nameToken ? 2 : 1),
          inConditional
        );
      } else if (currentSection) {
        currentSection.addDirective({
          keyword: firstToken,
          args: tokens.slice(1),
          range: makeRange(lineIndex, 0, lineIndex, endCharacter),
          raw: rawLine,
          ...(inConditional || currentSection.conditional ? { conditional: true } : {}),
        });
      } else {
        parseErrors.push({
          message: `Directive '${firstToken.value}' appears outside of any section.`,
          severity: 'error',
          range: makeRange(lineIndex, 0, lineIndex, rawLine.length),
        });
      }
    }

    if (currentSection) {
      sectionBuilders.push(currentSection);
    }

    const sections = buildSections(sectionBuilders);
    return { uri, sections, parseErrors };
  }
}

function trailingBackslashError(kind: TrailingBackslash, range: SourceRange): ParseError {
  const message = "HAProxy does not continue a line after '\\'. Write the whole directive on one line";
  return kind === 'refused'
    ? { message: `${message}.`, severity: 'error', range }
    : { message: `${message}, or '\\\\' if the value ends in a backslash.`, severity: 'warning', range };
}

class SectionBuilder {
  private readonly directives: HaproxyDirective[] = [];

  constructor(
    private readonly type: SectionType,
    private readonly name: string,
    private readonly sectionNameToken: Token | undefined,
    private readonly fromToken: Token | undefined,
    private readonly headerRange: SourceRange,
    private readonly headerArgs: readonly Token[],
    readonly conditional: boolean
  ) {}

  get sectionType(): SectionType {
    return this.type;
  }

  get sectionName(): string {
    return this.name;
  }

  get inheritedFrom(): Token | undefined {
    return this.fromToken;
  }

  addDirective(directive: HaproxyDirective): void {
    this.directives.push(directive);
  }

  ownMode(): 'http' | 'tcp' | undefined {
    const modeDirective = this.directives.find((d) => d.keyword.value === 'mode');
    const modeValue = modeDirective?.args[0]?.value;
    return modeValue === 'http' || modeValue === 'tcp' ? modeValue : undefined;
  }

  /** True when `tcp-request content switch-mode http` upgrades the TCP stream to HTTP. */
  switchesToHttp(): boolean {
    return this.directives.some((d) => {
      const words = [d.keyword, ...d.args].map((t) => t.value.toLowerCase());
      return words.slice(0, 4).join(' ') === 'tcp-request content switch-mode http';
    });
  }

  build(mode: 'http' | 'tcp' | undefined): HaproxySection {
    return {
      type: this.type,
      name: this.name,
      nameToken: this.sectionNameToken,
      from: this.fromToken,
      headerRange: this.headerRange,
      headerArgs: this.headerArgs,
      directives: this.directives,
      mode,
      ...(this.conditional ? { conditional: true } : {}),
    };
  }
}

type Mode = 'http' | 'tcp';

const INHERITING_SECTIONS: ReadonlySet<SectionType> = new Set(['defaults', 'frontend', 'backend', 'listen']);

function buildSections(sectionBuilders: readonly SectionBuilder[]): HaproxySection[] {
  const parents = resolveDefaultsParents(sectionBuilders.map((builder) => ({
    type: builder.sectionType,
    name: builder.sectionName,
    fromName: builder.inheritedFrom?.value,
  })));
  const inheritedModes: (Mode | undefined)[] = [];
  return sectionBuilders.map((builder, index) => {
    const parent = parents[index];
    const parentMode = typeof parent === 'number' && INHERITING_SECTIONS.has(builder.sectionType)
      ? inheritedModes[parent]
      : undefined;
    const mode = builder.ownMode() ?? parentMode;
    inheritedModes.push(mode);
    // A stream upgraded with switch-mode runs both TCP and HTTP rules, so the mode is mixed.
    return builder.build(builder.switchesToHttp() ? undefined : mode);
  });
}
