import { HaproxyParser } from '../../server/src/parser/parser';
import { FoldingProvider } from '../../server/src/folding/foldingProvider';

const parser = new HaproxyParser();
const provider = new FoldingProvider();

function getFolds(text: string) {
  const doc = parser.parse(text, 'test://folding');
  return provider.provideFoldingRanges(doc, text);
}

describe('FoldingProvider', () => {
  it('returns empty array for empty document', () => {
    expect(getFolds('')).toHaveLength(0);
  });

  it('returns one range for a single section', () => {
    const text = 'backend web\n    balance roundrobin\n    server s1 10.0.0.1:80\n';
    const folds = getFolds(text);
    expect(folds).toHaveLength(1);
  });

  it('fold starts at the section header line', () => {
    const folds = getFolds('backend web\n    balance roundrobin\n');
    expect(folds[0]?.startLine).toBe(0);
  });

  it('fold ends at the last directive line for the final section', () => {
    const text = 'backend web\n    balance roundrobin\n    server s1 10.0.0.1:80\n';
    const folds = getFolds(text);
    expect(folds[0]?.endLine).toBe(2);
  });

  it('returns one range per section', () => {
    const text = [
      'global',
      '    daemon',
      '',
      'defaults',
      '    mode http',
      '',
      'frontend http',
      '    bind *:80',
      '',
      'backend web',
      '    balance roundrobin',
    ].join('\n');
    const folds = getFolds(text);
    expect(folds).toHaveLength(4);
  });

  it('first section fold ends before the next section starts', () => {
    const text = 'frontend http\n    bind *:80\n\nbackend web\n    balance roundrobin\n';
    const folds = getFolds(text);
    expect(folds[0]?.endLine).toBeLessThan(folds[1]?.startLine ?? Infinity);
  });

  it('fold kind is Region', () => {
    const folds = getFolds('backend web\n    balance roundrobin\n');
    expect(folds[0]?.kind).toBe('region');
  });

  it('section with only a header (no directives) produces no fold', () => {
    // Header alone → startLine === endLine → filtered out
    const folds = getFolds('backend web\n');
    expect(folds).toHaveLength(0);
  });

  describe('# region / # endregion markers', () => {
    const text = [
      'global',                    // 0
      '    daemon',                // 1
      '',                          // 2
      '# region frontends',        // 3
      'frontend http',             // 4
      '    # region binds',        // 5
      '    bind *:80',             // 6
      '    bind *:8080',           // 7
      '    #endregion',            // 8
      '    default_backend web',   // 9
      '# endregion',               // 10
      'backend web',               // 11
      '    server s1 10.0.0.1:80', // 12
    ].join('\n');
    const regions = () => getFolds(text).filter((f) => f.startLine === 3 || f.startLine === 5);

    it('folds each matched marker pair, nested ones included', () => {
      expect(regions()).toEqual(
        expect.arrayContaining([
          { startLine: 3, endLine: 10, kind: 'region' },
          { startLine: 5, endLine: 8, kind: 'region' },
        ])
      );
      expect(regions()).toHaveLength(2);
    });

    it('keeps the section folds', () => {
      const sections = getFolds(text).filter((f) => [0, 4, 11].includes(f.startLine));
      expect(sections).toHaveLength(3);
    });

    it('ignores unmatched markers', () => {
      const folds = getFolds('# endregion\n# region open\nbackend web\n    balance roundrobin\n');
      expect(folds.filter((f) => f.startLine !== 2)).toEqual([]);
    });

    it('does not take a marker word inside a directive for a region', () => {
      const folds = getFolds('backend web\n    http-request set-header X "# region"\n    # endregion\n');
      expect(folds.filter((f) => f.startLine !== 0)).toEqual([]);
    });

    it('does not match words that merely start with region', () => {
      expect(getFolds('# regional\n\n# endregion\n')).toEqual([]);
    });
  });
});
