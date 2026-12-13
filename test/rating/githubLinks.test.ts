import * as manifest from '../../package.json';
import { GITHUB_COMMAND, GITHUB_LINKS, REPOSITORY_URL } from '../../client/src/githubLinks';

describe('GitHub links', () => {
  it('points at the repository declared in package.json', () => {
    expect(REPOSITORY_URL).toBe(manifest.repository.url);
    expect(manifest.bugs.url).toBe(`${REPOSITORY_URL}/issues`);
  });

  it('offers star, issue and discussion destinations on GitHub', () => {
    expect(GITHUB_LINKS.map((link) => link.url)).toEqual([
      REPOSITORY_URL,
      `${REPOSITORY_URL}/issues/new/choose`,
      `${REPOSITORY_URL}/discussions`,
    ]);
  });

  it('is contributed to the command palette', () => {
    const command = manifest.contributes.commands.find((c) => c.command === GITHUB_COMMAND);
    expect(command?.title).toBe('HAProxy Config: Star on GitHub / Report an Issue');
  });
});
