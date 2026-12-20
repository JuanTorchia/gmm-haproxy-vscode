import {
  HaproxyDocument,
  HaproxySection,
  HaproxyDirective,
  SectionType,
  SourceRange,
  Token,
  ParseError,
} from './ast';
import { makeRange, readLogicalLine } from './tokenizer';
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

    for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
      const logicalLine = readLogicalLine(lines, lineIndex);
      if (!logicalLine) continue;

      const startLineIndex = lineIndex;
      const { tokens, endCharacter } = logicalLine;
      const rawLine = lines[lineIndex] ?? '';
      lineIndex = logicalLine.endLineIndex;

      const firstToken = tokens[0];
      if (!firstToken) continue;
      const keyword = firstToken.value.toLowerCase();

      if (PREPROCESSOR_DIRECTIVES.has(keyword)) continue;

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
          makeRange(startLineIndex, 0, startLineIndex, rawLine.length)
        );
      } else if (currentSection) {
        currentSection.addDirective({
          keyword: firstToken,
          args: tokens.slice(1),
          range: makeRange(startLineIndex, 0, lineIndex, endCharacter),
          raw: rawLine,
        });
      } else {
        parseErrors.push({
          message: `Directive '${firstToken.value}' appears outside of any section.`,
          range: makeRange(startLineIndex, 0, startLineIndex, rawLine.length),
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

class SectionBuilder {
  private readonly directives: HaproxyDirective[] = [];

  constructor(
    private readonly type: SectionType,
    private readonly name: string,
    private readonly sectionNameToken: Token | undefined,
    private readonly fromToken: Token | undefined,
    private readonly headerRange: SourceRange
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
      directives: this.directives,
      mode,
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
