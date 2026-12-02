import path from 'path';
import { missingFileRule } from '../../server/src/validation/rules/missingFileRule';
import { FileLookup } from '../../server/src/validation/rules/shared';
import { Diagnostic, DiagnosticSeverity } from '../__mocks__/vscode-languageserver';
import { linesOf, parseLines } from './lintHelpers';

function lookup(existing: string[], roots = ['/repo/haproxy', '/repo']): FileLookup {
  const files = new Set(existing.map((p) => path.normalize(p)));
  return { searchRoots: roots, exists: (p) => files.has(path.normalize(p)) };
}

function lint(files: FileLookup | undefined, ...lines: string[]): Diagnostic[] {
  return missingFileRule(parseLines(...lines), { files }) as Diagnostic[];
}

describe('missingFileRule', () => {
  it('reports an acl -f file that is not found as information', () => {
    const diags = lint(lookup([]), 'frontend fe', '    acl blocked src -f /etc/haproxy/blocklist.acl');
    expect(linesOf(diags)).toEqual([2]);
    expect(diags[0]?.severity).toBe(DiagnosticSeverity.Information);
    expect(diags[0]?.message).toMatch(/'\/etc\/haproxy\/blocklist\.acl' was not found.*haproxy\.validate\.missingFiles/);
    expect(diags[0]?.range.start.character).toBe(23);
  });

  it('finds production paths mirrored inside the workspace', () => {
    expect(lint(lookup(['/repo/etc/haproxy/blocklist.acl']),
      'frontend fe', '    acl blocked src -f /etc/haproxy/blocklist.acl')).toEqual([]);
    expect(lint(lookup(['/repo/haproxy/maps/hosts.map']),
      'frontend fe', '    use_backend %[req.hdr(host),lower,map_str(/etc/haproxy/maps/hosts.map,app)]')).toEqual([]);
  });

  it('resolves relative paths against the config directory', () => {
    expect(lint(lookup(['/repo/haproxy/acl/admins.lst']),
      'backend be', '    http-request deny unless { src -f acl/admins.lst }')).toEqual([]);
  });

  it('checks map converters and inline -f conditions', () => {
    const diags = lint(lookup([]),
      'frontend fe',
      '    http-request set-header X-Country %[src,map_ip(/etc/geo.map)]',
      '    http-request deny if { path_beg -i -f /etc/paths.lst }',
    );
    expect(linesOf(diags)).toEqual([2, 3]);
  });

  it('skips optional, virtual and variable paths', () => {
    expect(lint(lookup([]),
      'frontend fe',
      '    acl a src -f opt@/etc/haproxy/optional.acl',
      '    acl b src -f virt@runtime-list',
      '    acl c src -f "${ACL_DIR}/c.acl"',
    )).toEqual([]);
  });

  it('ignores -f outside proxy sections and when no file lookup is available', () => {
    expect(lint(lookup([]), 'program api', '    command haproxy -f /etc/other.cfg')).toEqual([]);
    expect(lint(undefined, 'frontend fe', '    acl a src -f /etc/a.acl')).toEqual([]);
  });
});

describe('missingFileRule probing', () => {
  function probed(reference: string): string[] {
    const seen: string[] = [];
    const files: FileLookup = { searchRoots: ['/repo/haproxy', '/repo'], exists: (p) => { seen.push(p); return false; } };
    missingFileRule(parseLines('frontend fe', `    acl a src -f ${reference}`), { files });
    return seen;
  }

  it('never probes the reference itself, only candidates inside the search roots', () => {
    for (const reference of ['/etc/haproxy/a.acl', '\\\\attacker\\share\\a.acl', '../../../../etc/passwd']) {
      const seen = probed(reference);
      expect(seen.length).toBeGreaterThan(0);
      for (const p of seen) expect(p.startsWith(path.join('/repo') + path.sep)).toBe(true);
    }
  });
});
