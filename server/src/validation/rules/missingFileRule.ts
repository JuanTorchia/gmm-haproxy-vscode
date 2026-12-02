import * as path from 'path';
import { Diagnostic } from 'vscode-languageserver/node';
import { DirectiveArg, HaproxyDocument, SourceRange } from '../../parser/ast';
import { DocumentRuleContext, FileLookup, ruleInfo } from './shared';

const MAX_PATH_LENGTH = 1024;
const MAX_REFERENCES = 50;
const FILE_SECTIONS: ReadonlySet<string> = new Set(['defaults', 'frontend', 'backend', 'listen']);
/** `map(<file>)` and its variants (`map_str`, `map_beg_int`, …) as a converter inside an expression. */
const MAP_CONVERTER = /(?:^|[,[(\s])map[_a-z]{0,18}\(([^,()\s]{1,1024})/g;
/** HAProxy prefixes for files that need not exist on disk (`virt@`, `opt@`). */
const VIRTUAL_PREFIX = /^(?:virt|opt)@/;

interface FileReference {
  readonly path: string;
  readonly range: SourceRange;
}

function isCheckablePath(value: string): boolean {
  return value.length > 0 && value.length <= MAX_PATH_LENGTH &&
    !VIRTUAL_PREFIX.test(value) && !value.includes('$') && !value.includes('%');
}

function referencesIn(args: readonly DirectiveArg[]): FileReference[] {
  const refs: FileReference[] = [];
  args.forEach((arg, i) => {
    const next = args[i + 1];
    if (arg.value === '-f' && next) refs.push({ path: next.value, range: next.range });
    for (const match of arg.value.matchAll(MAP_CONVERTER)) {
      if (match[1]) refs.push({ path: match[1], range: arg.range });
    }
  });
  return refs.filter((r) => isCheckablePath(r.path));
}

function isInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return !relative.startsWith('..') && !path.isAbsolute(relative);
}

/**
 * Candidate locations for a referenced file: every trailing part of it under each
 * search root. `/etc/haproxy/maps/hosts.map` is found as
 * `<root>/etc/haproxy/maps/hosts.map`, `<root>/maps/hosts.map`, … so a repository
 * that mirrors the production layout is recognised.
 *
 * The reference itself is never probed: it comes from untrusted config text, and
 * an absolute or UNC path (`\\host\share`) would reach outside the workspace.
 * Candidates that `..` would lead out of their root are dropped for the same reason.
 */
function candidates(reference: string, roots: readonly string[]): string[] {
  const parts = reference.split(/[\\/]+/).filter((p) => p.length > 0 && p !== '.');
  const out: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const suffix = parts.slice(i);
    for (const root of roots) {
      const candidate = path.join(root, ...suffix);
      if (isInside(root, candidate)) out.push(candidate);
    }
  }
  return out;
}

function isFound(reference: string, files: FileLookup): boolean {
  return candidates(reference, files.searchRoots).some((p) => files.exists(p));
}

/**
 * Reports ACL (`-f`) and map (`map(...)`) files that cannot be found next to the
 * config or anywhere in the workspace. Production paths often only exist on the
 * load balancer, so this is information only and can be turned off.
 *
 * @param doc - Parsed document.
 * @param context - Supplies the file lookup; without it nothing is reported.
 * @returns An information diagnostic per file reference that was not found.
 */
export function missingFileRule(doc: HaproxyDocument, context: DocumentRuleContext): Diagnostic[] {
  const { files } = context;
  if (!files) return [];
  const out: Diagnostic[] = [];
  let checked = 0;
  for (const section of doc.sections) {
    if (!FILE_SECTIONS.has(section.type)) continue;
    for (const directive of section.directives) {
      for (const ref of referencesIn(directive.args)) {
        if (++checked > MAX_REFERENCES) return out;
        if (isFound(ref.path, files)) continue;
        out.push(ruleInfo(ref.range,
          `File '${ref.path}' was not found next to this config or in the workspace. ` +
          'HAProxy refuses to start if it is missing on the load balancer. ' +
          "If it only exists in production, disable this check with 'haproxy.validate.missingFiles'."));
      }
    }
  }
  return out;
}
