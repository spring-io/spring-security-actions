# push-generation

Checks that **no commercial code goes to OSS**, and pushes the branches of a new generation: atomically, without force, **OSS first**, and then the commercial repository.

## The tripwire

It does not trust how the branches were made. For every OSS branch it looks at what a push would send, the commits that the OSS remote lacks, and reports every one that

- was not made by this run (`apply-generation` lists them, each with its kind and its file),
- is in the commercial repository (a commit that its branches have and OSS lacks),
- has `embargoed` in its message,
- does not have one parent, or changes another file than the one of its kind: `gradle.properties` for the version, the What's New file for What's New.

The generation branch has no new commit, as it is at a commit of OSS `main`. The pushes name each branch with an explicit refspec (`refs/generation/oss/main:refs/heads/main`): never `--all`, `--mirror`, tags or a force. A branch that exists already, which the plan reported, is not pushed.

## The modes

- `check`: the tripwire, and `git push --atomic --dry-run` to both remotes, which says that a branch is not a fast forward (someone pushed in the meantime) while nothing has happened. The problems are in the result. With `dry-run: false` they fail the action, and with `dry-run: true` they do not, so that a dry run says everything that is wrong.
- `push`: the tripwire again, then OSS, then the commercial repository, each in one atomic push: if one branch is refused, none of that push is made. It fails for any problem, and pushes nothing. If the commercial repository is refused after OSS, the error says so, and what is left to push by hand. Run the workflow again only after that is settled: the branches of OSS exist, and the plan reports them.

## Inputs

| Input | Default | Description |
|---|---|---|
| `mode` | required | `check` or `push`. |
| `apply-file` | `create-generation/apply.json` in `RUNNER_TEMP` | What was done, from `apply-generation`. |
| `push-file` | `create-generation/push.json` in `RUNNER_TEMP` | Where to write what was checked and pushed. |
| `dry-run` | `false` | `true` does not fail for the problems of a check. |
| `commercial-remote`, `oss-remote` | `origin`, `oss` | The remotes. |
| `path` | `.` | The clone. |

## Outputs

`push-file`, and `problems` (`true` if the check found some).

## Secrets and permissions

It pushes with the credentials that `actions/checkout` stored, for the same host, so the token of the checkout (`RELEASE_AUTOMATION_TOKEN`) needs **Contents: Read and write** on both repositories, and to be allowed to push to their protected branches.

## Trying it

`npm ci`, then `npm test`: the tests make bare repositories in a temporary directory, and try to leak commercial commits into OSS in several ways.
