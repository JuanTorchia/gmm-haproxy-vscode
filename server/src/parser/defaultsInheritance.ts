import { HaproxySection, SectionType } from './ast';

/** What a section header says about the `defaults` section it inherits from. */
export interface DefaultsLink {
  readonly type: SectionType;
  readonly name: string;
  /** Name given with `from <name>`, if any. */
  readonly fromName: string | undefined;
}

/** The section's index when it inherits from a `defaults` section of this file. */
export type DefaultsParent = number | 'none' | 'unknown';

/**
 * Resolves which `defaults` section every section inherits from, as HAProxy does:
 * the one named with `from <name>` (defined above it), or, without `from`, the last
 * `defaults` section written above. A `defaults` section only inherits through `from`.
 *
 * @param sections - Section headers in document order.
 * @returns Per section, the parent's index, `'none'` when it inherits nothing, or
 *          `'unknown'` when `from` names a `defaults` section not defined above it in this file.
 */
export function resolveDefaultsParents(sections: readonly DefaultsLink[]): DefaultsParent[] {
  const parents: DefaultsParent[] = [];
  const namedDefaults = new Map<string, number>();
  let lastDefaults: number | undefined;
  sections.forEach((section, index) => {
    if (section.fromName) {
      parents.push(namedDefaults.get(section.fromName.toLowerCase()) ?? 'unknown');
    } else {
      parents.push(section.type !== 'defaults' && lastDefaults !== undefined ? lastDefaults : 'none');
    }
    if (section.type === 'defaults') {
      lastDefaults = index;
      if (section.name) namedDefaults.set(section.name.toLowerCase(), index);
    }
  });
  return parents;
}

/**
 * Reads the inheritance link of a parsed section.
 *
 * @param section - Parsed section.
 * @returns Its type, name and `from` name.
 */
export function defaultsLink(section: HaproxySection): DefaultsLink {
  return { type: section.type, name: section.name, fromName: section.from?.value };
}
