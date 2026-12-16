/**
 * Returns true when a HAProxy target name (backend, server, stick-table) is
 * computed dynamically via a log-format expression (`%[...]`, `%...`) or
 * environment variable reference (`$VAR`, `${VAR}`), including prefixed or
 * mixed-quote forms such as `be_%[req.hdr(host),lower]` or `be_"${ENV}"`.
 *
 * @param value - Decoded token value produced by the HAProxy tokenizer.
 * @returns True if the name cannot be resolved statically against config definitions.
 */
export function isDynamicName(value: string): boolean {
  return value.includes('%[') || value.startsWith('%') || value.includes('$');
}
