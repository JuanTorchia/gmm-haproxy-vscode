import { Diagnostic } from 'vscode-languageserver/node';
import { DirectiveArg } from '../../parser/ast';
import { keywordOf } from '../rules/shared';
import { TLS_RULES, tlsDiagnostic } from './tlsDiagnostics';
import { TlsRuleContext } from './tlsEndpoints';

const MAX_DHPARAM_BYTES = 16 * 1024;
const DH_PEM = /-----BEGIN DH PARAMETERS-----([A-Za-z0-9+/=\s]{1,16384}?)-----END DH PARAMETERS-----/;
/** A size in the file name: `dhparam1024.pem`, `ffdhe2048.txt`, `dh-4096.pem`. */
const SIZE_IN_NAME = /(?:dh|dhparams?|ffdhe)[-_]?(\d{3,5})(?!\d)/i;
const MAX_NAME_LENGTH = 128;
const ASN1_SEQUENCE = 0x30;
const ASN1_INTEGER = 0x02;

/** Reads a DER length at `offset`; returns [length, offset of the content]. */
function derLength(der: Buffer, offset: number): [number, number] | undefined {
  const first = der[offset];
  if (first === undefined) return undefined;
  if (first < 0x80) return [first, offset + 1];
  const bytes = first & 0x7f;
  if (bytes === 0 || bytes > 4 || offset + 1 + bytes > der.length) return undefined;
  let length = 0;
  for (let i = 1; i <= bytes; i++) length = length * 256 + (der[offset + i] ?? 0);
  return [length, offset + 1 + bytes];
}

/**
 * Size in bits of the prime in a PEM `DH PARAMETERS` block
 * (`DHParameter ::= SEQUENCE { prime INTEGER, base INTEGER, … }`).
 *
 * @param pem - File contents.
 * @returns Prime size in bits, or `undefined` when the block is absent or malformed.
 */
export function dhPrimeBits(pem: string): number | undefined {
  const body = DH_PEM.exec(pem)?.[1];
  if (!body) return undefined;
  const der = Buffer.from(body.replace(/\s+/g, ''), 'base64');
  const sequence = der[0] === ASN1_SEQUENCE ? derLength(der, 1) : undefined;
  if (!sequence || der[sequence[1]] !== ASN1_INTEGER) return undefined;
  const prime = derLength(der, sequence[1] + 1);
  if (!prime) return undefined;
  let [length, start] = prime;
  while (length > 0 && der[start] === 0) { start++; length--; }
  const top = der[start];
  if (top === undefined || length === 0) return undefined;
  return (length - 1) * 8 + (32 - Math.clz32(top));
}

function fileBits(file: DirectiveArg, context: TlsRuleContext): number | undefined {
  const contents = context.files?.readInWorkspace?.(file.value, MAX_DHPARAM_BYTES);
  const fromContents = contents ? dhPrimeBits(contents.toString('latin1')) : undefined;
  if (fromContents !== undefined) return fromContents;
  const name = file.value.split(/[\\/]/).pop()?.slice(0, MAX_NAME_LENGTH) ?? '';
  const fromName = SIZE_IN_NAME.exec(name)?.[1];
  return fromName ? Number(fromName) : undefined;
}

function sizeOf(keyword: string, value: DirectiveArg, context: TlsRuleContext): number | undefined {
  if (keyword === 'tune.ssl.default-dh-param') return /^\d{1,5}$/.test(value.value) ? Number(value.value) : undefined;
  if (keyword === 'ssl-dh-param-file') return fileBits(value, context);
  return undefined;
}

/**
 * Reports DH parameters smaller than the profile (`tls-weak-dhparam`), from
 * `tune.ssl.default-dh-param` or from the `ssl-dh-param-file` file — its
 * contents when it is inside the workspace, else a size in its name.
 *
 * @param context - TLS rule context.
 * @returns Diagnostics for undersized DH parameters.
 */
export function dhparamRule(context: TlsRuleContext): Diagnostic[] {
  const minimum = context.profile.dhParamSize;
  if (minimum === null) return [];
  const out: Diagnostic[] = [];
  for (const directive of context.endpoints.globalDirectives) {
    const value = directive.args[0];
    const bits = value ? sizeOf(keywordOf(directive), value, context) : undefined;
    if (!value || bits === undefined || bits >= minimum) continue;
    out.push(tlsDiagnostic(TLS_RULES.weakDhparam, value.range,
      `DH parameters are ${bits} bits; the Mozilla ${context.profile.name} profile requires at least ${minimum}. ` +
      `Use a ${minimum}-bit group such as ffdhe${minimum} (RFC 7919).`));
  }
  return out;
}
