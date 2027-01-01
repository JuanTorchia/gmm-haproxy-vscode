import { Diagnostic } from 'vscode-languageserver/node';
import { HaproxyDocument } from '../../parser/ast';
import { sourceSpan } from '../../shared/symbolResolver';
import { NameReference, collectNameReferences } from '../configReferences';
import { NameKind, isDefined, similarName } from '../definedNames';
import { PROXY_SECTIONS, ruleError, ruleWarning } from './shared';

const SCOPE = 'in this file or the other configs of the workspace';
const SECTION_LABELS: Readonly<Record<Exclude<NameKind, 'table' | 'server'>, string>> = {
  resolvers: 'Resolvers', peers: 'Peers', mailers: 'Mailers', userlist: 'Userlist', 'http-errors': 'HTTP errors',
};

function problem({ kind, name }: NameReference, doc: HaproxyDocument): string {
  if (kind === 'table') {
    const proxy = doc.sections.find((s) => PROXY_SECTIONS.has(s.type) && s.name === name);
    return proxy
      ? `${proxy.type} '${name}' has no stick table, so HAProxy does not load the config. Add a 'stick-table' line to it.`
      : `Stick table '${name}' is not defined ${SCOPE}, so HAProxy does not load the config.`;
  }
  if (kind === 'server') {
    const [backend = '', server = ''] = name.split('/');
    return `Server '${server}' is not defined in backend '${backend}', so HAProxy cannot track it and does not load the config.`;
  }
  return `${SECTION_LABELS[kind]} section '${name}' is not defined ${SCOPE}, so HAProxy does not load the config.`;
}

/**
 * Reports references HAProxy cannot resolve while loading: server `resolvers` and `track`, `stick-table … peers`,
 * `email-alert mailers`, `http_auth()`, stick tables and `errorfiles`. Only a file with a `global` or `defaults`
 * section is checked, because any other file is part of a config defined elsewhere.
 *
 * @param doc - Parsed document.
 * @param names - Names defined by this document and the other configs loaded with it.
 * @returns A warning per undefined name, as for backends; an error for `track` when the backend is in this file.
 */
export function undefinedReferenceRule(doc: HaproxyDocument, names: ReadonlySet<string>): Diagnostic[] {
  if (!doc.sections.some((s) => s.type === 'global' || s.type === 'defaults')) return [];
  const backends = new Set(doc.sections.filter((s) => s.type === 'backend' || s.type === 'listen').map((s) => s.name));
  return collectNameReferences(doc).filter(({ kind, name }) => !isDefined(names, kind, name)).map((reference) => {
    const { kind, name, token, offset, length } = reference;
    const similar = similarName(names, kind, name);
    const message = problem(reference, doc) + (similar ? ` Names are case-sensitive: did you mean '${similar}'?` : '');
    const isLocal = kind === 'server' && backends.has(name.split('/')[0] ?? '');
    return (isLocal ? ruleError : ruleWarning)(sourceSpan(token, offset, length).range, message);
  });
}
