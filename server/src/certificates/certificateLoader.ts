import { X509Certificate } from 'crypto';
import { FileLookup } from '../validation/rules/shared';
import { parseCertificates, parsePrivateKey, PrivateKeyInfo } from './certificateFile';

/** Upper bound for certificate, key and crt-list files. */
export const MAX_CERTIFICATE_FILE_BYTES = 256 * 1024;

/** The certificates of a PEM file and where its private key came from. */
export interface LoadedCertificates {
  /** Absolute path that was read. */
  readonly file: string;
  readonly certificates: readonly X509Certificate[];
  /** The private key in the same PEM or in its `.key` sidecar; `undefined` when there is none. */
  readonly key: PrivateKeyInfo | undefined;
}

/** `site.pem` → `site.pem.key`, then `site.key`, as HAProxy's `ssl-load-extra-files` does. */
function sidecarKeyNames(reference: string): string[] {
  const stem = reference.replace(/\.(?:pem|crt)$/, '');
  return stem === reference ? [`${reference}.key`] : [`${reference}.key`, `${stem}.key`];
}

/**
 * Reads certificate and key files referenced by a config. Files outside the
 * workspace are never read unless `allowOutsideWorkspace` is set; anything that
 * cannot be resolved, read or parsed yields `undefined`, so callers stay silent.
 * Key material never leaves this module except as a KeyObject and a description.
 */
export class CertificateLoader {
  private readonly cache = new Map<string, LoadedCertificates | undefined>();

  /**
   * @param files - File lookup of the document; without it nothing is read.
   * @param allowOutsideWorkspace - The user's opt-in to read outside the workspace.
   */
  constructor(
    private readonly files: FileLookup | undefined,
    private readonly allowOutsideWorkspace: boolean
  ) {}

  /**
   * @param reference - Path HAProxy opens.
   * @returns The certificates in the file and its key, or `undefined` when unreadable or without certificates.
   */
  certificates(reference: string): LoadedCertificates | undefined {
    if (this.cache.has(reference)) return this.cache.get(reference);
    const loaded = this.load(reference);
    this.cache.set(reference, loaded);
    return loaded;
  }

  /**
   * @param reference - Path HAProxy opens.
   * @returns The file as text with its absolute path, or `undefined` when it cannot be read.
   */
  text(reference: string): { readonly file: string; readonly text: string } | undefined {
    const read = this.files?.readReferenced?.(reference, MAX_CERTIFICATE_FILE_BYTES, this.allowOutsideWorkspace);
    return read ? { file: read.path, text: read.contents.toString('utf8') } : undefined;
  }

  private load(reference: string): LoadedCertificates | undefined {
    const read = this.text(reference);
    if (!read) return undefined;
    const certificates = parseCertificates(read.text);
    if (certificates.length === 0) return undefined;
    return { file: read.file, certificates, key: parsePrivateKey(read.text) ?? this.sidecarKey(reference) };
  }

  private sidecarKey(reference: string): PrivateKeyInfo | undefined {
    for (const name of sidecarKeyNames(reference)) {
      const read = this.text(name);
      const key = read ? parsePrivateKey(read.text) : undefined;
      if (key) return key;
    }
    return undefined;
  }
}
