import { CodeLens, commands, extensions, Uri, window } from 'vscode';

export const CERTVIEW_EXTENSION_ID = 'gmm.certview';
export const OPEN_IN_CERTVIEW_COMMAND = 'haproxy.openInCertView';
const CERTVIEW_OPEN_COMMAND = 'certview.openCertificate';

/**
 * @returns Whether the CertView extension is installed.
 */
export function isCertViewInstalled(): boolean {
  return extensions.getExtension(CERTVIEW_EXTENSION_ID) !== undefined;
}

/**
 * The server always offers "Open in CertView"; only show it when CertView can handle it.
 *
 * @param lenses - Lenses from the language server.
 * @param installed - Whether CertView is installed.
 * @returns The lenses to show.
 */
export function filterCertViewLenses<T extends Pick<CodeLens, 'command'>>(lenses: readonly T[], installed: boolean): T[] {
  return installed ? [...lenses] : lenses.filter((lens) => lens.command?.command !== OPEN_IN_CERTVIEW_COMMAND);
}

/**
 * Opens a certificate file in CertView, or explains how to get it.
 *
 * @param target - File URI, as a string from the server or a Uri.
 * @returns Resolves once CertView has been asked to open the file.
 */
export async function openInCertView(target: string | Uri): Promise<void> {
  const uri = typeof target === 'string' ? Uri.parse(target) : target;
  if (!isCertViewInstalled()) {
    const install = 'Show CertView';
    const choice = await window.showInformationMessage('Install the CertView extension to inspect certificates.', install);
    if (choice === install) await commands.executeCommand('workbench.extensions.search', CERTVIEW_EXTENSION_ID);
    return;
  }
  const certView = extensions.getExtension(CERTVIEW_EXTENSION_ID);
  if (certView && !certView.isActive) await certView.activate();
  await commands.executeCommand(CERTVIEW_OPEN_COMMAND, uri);
}
