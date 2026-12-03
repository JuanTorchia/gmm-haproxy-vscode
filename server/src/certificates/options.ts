/** `haproxy.certificates.*` settings, shared in name and meaning with gmm-nginx-vscode. */
export interface CertificateSettings {
  /** Report expiry, key, name and chain problems of referenced certificates. */
  readonly diagnostics: boolean;
  /** Warn when a certificate expires within this many days. */
  readonly expiryWarningDays: number;
  /** Also read certificate and key files outside the workspace folders. */
  readonly allowOutsideWorkspace: boolean;
}

export const DEFAULT_CERTIFICATE_SETTINGS: CertificateSettings = {
  diagnostics: true,
  expiryWarningDays: 30,
  allowOutsideWorkspace: false,
};
