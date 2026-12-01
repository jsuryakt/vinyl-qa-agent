/**
 * Optional GitHub write-back: comment the report on the issue and, if the
 * labels exist, mark the run outcome. Failures here must never fail the QA run
 * itself — the evidence on disk is the source of truth.
 */

export interface CommentArgs {
  repo: string;
  issueNumber: number;
  token: string;
  body: string;
  labels?: { pass?: string; fail?: string; status: 'PASS' | 'FAIL' | 'BLOCKED' };
}

export interface CommentResult {
  commented: boolean;
  labelled: boolean;
  error?: string;
}

export async function postIssueComment(args: CommentArgs): Promise<CommentResult> {
  const { repo, issueNumber, token, body } = args;
  const headers = {
    accept: 'application/vnd.github+json',
    authorization: `Bearer ${token}`,
    'content-type': 'application/json',
    'user-agent': 'vinyl-qa-agent',
    'x-github-api-version': '2022-11-28',
  };

  try {
    // GitHub rejects comments over 65,536 characters.
    const safeBody = body.length > 60_000 ? `${body.slice(0, 59_000)}\n\n…(truncated)` : body;

    const response = await fetch(
      `https://api.github.com/repos/${repo}/issues/${issueNumber}/comments`,
      { method: 'POST', headers, body: JSON.stringify({ body: safeBody }) },
    );
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      return { commented: false, labelled: false, error: `GitHub ${response.status}: ${text.slice(0, 300)}` };
    }

    const label =
      args.labels?.status === 'PASS'
        ? args.labels.pass
        : args.labels?.status === 'FAIL'
          ? args.labels.fail
          : undefined;

    if (!label) return { commented: true, labelled: false };

    const labelResponse = await fetch(
      `https://api.github.com/repos/${repo}/issues/${issueNumber}/labels`,
      { method: 'POST', headers, body: JSON.stringify({ labels: [label] }) },
    );

    return { commented: true, labelled: labelResponse.ok, error: labelResponse.ok ? undefined : `label ${label} could not be applied` };
  } catch (error) {
    return { commented: false, labelled: false, error: (error as Error).message };
  }
}
