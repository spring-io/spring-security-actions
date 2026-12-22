# plan-generation

Plans a new generation of a project, from the OSS repository and the commercial one, and changes nothing but the remote of the OSS repository that it fetches (`oss`, as `refs/remotes/oss/*`). It is the first step of the [create-generation workflow](../docs/create-generation.md).

## What it decides

From `version=` of `gradle.properties` on OSS `main`, which is `<major>.<minor>.<patch>` with or without `-SNAPSHOT` (`7.2.0-SNAPSHOT`, `7.2.1-SNAPSHOT` and `7.2.0` all work):

| What | Rule | Example |
|---|---|---|
| Old version | the version without `-SNAPSHOT` | `7.2.0` |
| Generation | `<major>.<minor>.x` | `7.2.x` |
| Next version | `<major>.<minor + 1>.0-SNAPSHOT`, or `next-version` | `7.3.0-SNAPSHOT` (`8.0.0-SNAPSHOT` with the override) |
| Frozen milestone | the next version without `-SNAPSHOT`, and `-M1` | `7.3.0-M1` |
| Active milestone | the same, and `-M2` | `7.3.0-M2` |

The branches that the generation makes are `7.2.x` (OSS, from `main`), `embargoed/frozen/7.2.x` (from `embargoed/frozen/main`) and `embargoed/active/7.2.x` (from `embargoed/active/main`), both in the commercial repository. The `main` of the commercial repository is not one of them.

## Problems

Every problem is collected, and none stops the others from being looked for. It is the plan's `problems`, and the action fails for them unless `dry-run` is `true` (a dry run goes on, to find more).

- the version of `main` is not `<major>.<minor>.<patch>[-SNAPSHOT]`, or the override is not `<major>.<minor>.0-SNAPSHOT` of a later minor or major,
- `7.2.x` exists in OSS, or in the commercial repository, or `embargoed/frozen/7.2.x` or `embargoed/active/7.2.x` exists,
- `embargoed/frozen/main` or `embargoed/active/main` does not exist in the commercial repository,
- `whats-new-file` is given, and it is not a relative path that stays in the repository, or it is not a file of OSS `main`, or its title does not end with a `<major>.<minor>` (nothing is guessed).

Not problems: no `whats-new-file` (What's New is skipped), a What's New that has the section of the next version already (left alone), milestones that exist (they are used as they are), and a commercial milestone of the old version that does not exist (the issues are not copied).

## Inputs

| Input | Default | Description |
|---|---|---|
| `oss-repository` | required | The OSS repository, `owner/repo` (the output of `name-repositories`). |
| `next-version` | | The version that `main` moves to, `<major>.<minor>.0-SNAPSHOT`. |
| `whats-new-file` | | The path of What's New in the repository. Without it, What's New is left alone. |
| `dry-run` | `false` | `true` writes the plan with the problems and does not fail. |
| `token` | | A token that reads the milestones of both repositories. |
| `host-repository` | `GITHUB_REPOSITORY` | The commercial repository. Its name must end with `-commercial`. |
| `oss-url` | the server and `oss-repository` | Where to fetch the OSS repository from. For a test. |
| `path` | `.` | The clone of the commercial repository, with all its branches. |
| `plan-file` | `create-generation/plan.json` in `RUNNER_TEMP` | Where to write the plan. |

## Outputs

`plan-file`, `generation` (`7.2.x`), `old-version` (`7.2.0`), `next-version` (`7.3.0-SNAPSHOT`), `frozen-milestone`, `active-milestone`, `copy-source` (`true` if the commercial repository has the milestone of the old version) and `problems` (`true` if there are some).

## Secrets and permissions

The OSS repository is fetched with the credentials that `actions/checkout` stored for the same host, and the milestones are read with `token` (`RELEASE_AUTOMATION_TOKEN`).

## Trying it

`npm ci`, then `npm test`: the tests make bare repositories in a temporary directory and a fake of GitHub for the milestones.
