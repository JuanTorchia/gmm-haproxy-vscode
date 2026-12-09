const path = require('path');
const { runTests } = require('@vscode/test-electron');

async function main() {
  try {
    const extensionDevelopmentPath = path.resolve(__dirname, '../../');
    const extensionTestsPath = path.resolve(__dirname, './suite/index');

    await runTests({
      extensionDevelopmentPath,
      extensionTestsPath,
      version: process.env.VSCODE_VERSION || undefined,
      // test/fixtures is the workspace, so certificate files there may be read.
      launchArgs: [path.resolve(__dirname, '../fixtures'), '--disable-extensions'],
    });
  } catch (err) {
    console.error('Integration tests failed:', err);
    process.exit(1);
  }
}

main();
