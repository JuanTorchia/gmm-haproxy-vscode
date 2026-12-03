import { UPDATE_PARAMS, UpdateParamDef } from '../data/update-params';

const BY_NAME: ReadonlyMap<string, UpdateParamDef> = new Map(UPDATE_PARAMS.map((p) => [p.name, p]));

/** One keyword position on an `update` line, with the values it consumed. */
export interface UpdateArgSlot {
  /** Index of the keyword in the argument list. */
  readonly index: number;
  /** Definition, or undefined for an unknown keyword. */
  readonly def: UpdateParamDef | undefined;
  /** Number of values that followed the keyword. */
  readonly valueCount: number;
  /** Required values that are missing because the line ended. */
  readonly missing: number;
}

/**
 * Looks up an `update` keyword.
 *
 * @param name - Keyword as written.
 * @returns Its definition, or undefined when it is not a documented keyword.
 */
export function findUpdateParam(name: string): UpdateParamDef | undefined {
  return BY_NAME.get(name);
}

/**
 * Splits the arguments of an `update` directive into keywords and their values.
 *
 * Required values are consumed whatever they look like; optional values (for
 * `purge`) only while the next word is not a keyword. An unknown word in a
 * keyword position becomes a slot of its own with no values.
 *
 * @param args - Argument words after `update`.
 * @returns One slot per keyword position, in order.
 */
export function scanUpdateArgs(args: readonly string[]): UpdateArgSlot[] {
  const slots: UpdateArgSlot[] = [];
  let i = 0;
  while (i < args.length) {
    const def = BY_NAME.get(args[i] ?? '');
    const available = args.length - i - 1;
    let valueCount = Math.min(def?.values ?? 0, available);
    const missing = (def?.values ?? 0) - valueCount;
    for (let extra = 0; extra < (def?.optionalValues ?? 0); extra++) {
      const next = args[i + 1 + valueCount];
      if (next === undefined || BY_NAME.has(next)) break;
      valueCount++;
    }
    slots.push({ index: i, def, valueCount, missing });
    i += 1 + valueCount;
  }
  return slots;
}
