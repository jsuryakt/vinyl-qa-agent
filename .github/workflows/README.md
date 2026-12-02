# GitHub Actions workflows

[`ready-for-qa.yml`](ready-for-qa.yml) runs on newly labeled issues. The job proceeds when the added label is `ready-for-qa`.

1. The runner installs the locked npm dependencies.
2. Issue labels select SauceDemo or a Vinyl Vault demo mode. For Vinyl Vault, the job starts the local server and waits for `/healthz`.
3. The workflow calls `npm run qa` with the current repository, issue number, and selected target. The CLI fetches the issue and checks its current labels using GitHub’s API.
4. The job uploads any run evidence and adds the verdict and artifact link to its summary when available. A FAIL or BLOCKED CLI result fails the job.

See the [GitHub setup instructions](../../README.md#run-automatically-on-github) for the secret and target labels.
