import { FoldingRange, FoldingRangeKind } from 'vscode-languageserver/node';
import { HaproxyDocument, HaproxySection } from '../parser/ast';

/** A whole-line `# region` / `# endregion` comment; bounded whitespace keeps the match linear. */
const REGION_MARKER = /^\s{0,256}#\s{0,16}(end)?region(?![\w-])/;

/**
 * Folds matched `# region` / `# endregion` comment pairs, innermost pairs
 * closing first. Unmatched markers are ignored.
 */
function regionRanges(text: string): FoldingRange[] {
  const ranges: FoldingRange[] = [];
  const open: number[] = [];
  text.split(/\r?\n/).forEach((line, lineNumber) => {
    const marker = REGION_MARKER.exec(line);
    if (!marker) return;
    if (!marker[1]) {
      open.push(lineNumber);
      return;
    }
    const startLine = open.pop();
    if (startLine !== undefined) ranges.push({ startLine, endLine: lineNumber, kind: FoldingRangeKind.Region });
  });
  return ranges;
}

/**
 * Provides folding ranges — one per HAProxy section, plus one per
 * `# region` / `# endregion` comment pair.
 * A section fold spans from the section header to the line before the
 * next section (or to the last directive, for the final section).
 */
export class FoldingProvider {
  /**
   * @param doc - Parsed document.
   * @param text - Document text, scanned for region comments (absent from the AST).
   * @returns Section and region folding ranges.
   */
  provideFoldingRanges(doc: HaproxyDocument, text: string): FoldingRange[] {
    const ranges: FoldingRange[] = regionRanges(text);

    for (let i = 0; i < doc.sections.length; i++) {
      const section = doc.sections[i];
      const nextSection = doc.sections[i + 1];

      const startLine = section.headerRange.startLine;
      const endLine = this.sectionEndLine(section, nextSection);

      // A fold needs at least 2 lines to be useful
      if (endLine <= startLine) continue;

      ranges.push({
        startLine,
        endLine,
        kind: FoldingRangeKind.Region,
      });
    }

    return ranges;
  }

  private sectionEndLine(
    section: HaproxySection,
    nextSection: HaproxySection | undefined
  ): number {
    if (nextSection) {
      // Fold ends on the line before the next section header,
      // skipping any blank lines between sections
      return Math.max(section.headerRange.startLine, nextSection.headerRange.startLine - 1);
    }

    // Last section: fold ends at last directive
    if (section.directives.length > 0) {
      return section.directives[section.directives.length - 1].range.endLine;
    }

    return section.headerRange.startLine;
  }
}
