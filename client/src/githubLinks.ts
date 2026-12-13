/** Source repository of the extension. */
export const REPOSITORY_URL = 'https://github.com/JuanTorchia/gmm-haproxy-vscode';

/** Command that opens the GitHub quick pick. */
export const GITHUB_COMMAND = 'haproxy.openGitHub';

/** An entry of the GitHub quick pick. */
export interface GitHubLink {
  readonly label: string;
  readonly detail: string;
  readonly url: string;
}

/** Destinations offered by the GitHub quick pick, in display order. */
export const GITHUB_LINKS: readonly GitHubLink[] = [
  {
    label: '$(star) Star on GitHub',
    detail: 'Open the repository. A star helps other operators find the extension.',
    url: REPOSITORY_URL,
  },
  {
    label: '$(issues) Report an issue',
    detail: 'Report a bug or a missing directive, with a sanitized config snippet.',
    url: `${REPOSITORY_URL}/issues/new/choose`,
  },
  {
    label: '$(comment-discussion) Ask in Discussions',
    detail: 'Ask a question or propose an idea.',
    url: `${REPOSITORY_URL}/discussions`,
  },
];
