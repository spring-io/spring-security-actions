# apply-generation

Makes a new generation locally, from the plan of [plan-generation](../plan-generation/README.md). Nothing is pushed, and nothing of the clone is changed: the work is done in the namespaces `refs/generation/oss/*` and `refs/generation/commercial/*`, on a detached `HEAD`, as [apply-freeze](../apply-freeze/README.md) does. It needs a clean working tree and an identity ([git-identity](../git-identity/README.md)).

## What it does

For the generation `7.2.x`, with `main` at `7.2.0-SNAPSHOT` and the next version `7.3.0-SNAPSHOT`:

1. **The branches start** where the branches that they are made from are, before anything is changed: `7.2.x` at OSS `main`, `embargoed/frozen/7.2.x` at `embargoed/frozen/main`, and `embargoed/active/7.2.x` at `embargoed/active/main`. They keep the version `7.2.0-SNAPSHOT`.
2. **OSS `main`** gets a commit `Next Development Version (7.3.0-SNAPSHOT)`, which changes only the line `version=` of `gradle.properties`, and, if the plan has a What's New file whose title is not at the next version, a commit `Update What's New to 7.3`.
3. **`embargoed/frozen/main` merges OSS `main`**, and **`embargoed/active/main` merges `embargoed/frozen/main`**. A branch that can be fast forwarded is. Otherwise it is a merge commit `Merge branch 'main' into main` (it names no embargoed branch, as it is public once the branch is) with the version of the source. A file that both sides changed is a conflict.

The commits are signed off with the identity that git has, and not signed with a key. The `main` of the commercial repository is not touched.

## What's New

The file of the plan is made an empty section of the next `<major>.<minor>`: the lines before the title (the anchor `[[new]]` or `[[whats-new]]`, or none) and the title stay, with the version replaced, and everything below the title goes. A placeholder sentence right below the title (`This is a placeholder for updates to Spring Security 7.2`) stays, with the version replaced.

| Before | After |
|---|---|
| `[[new]]`, `= What's New in Spring Security 7.2`, sections | `[[new]]`, `= What's New in Spring Security 7.3` |
| `[[whats-new]]`, `= What's New in Spring LDAP 4.2`, sections | `[[whats-new]]`, `= What's New in Spring LDAP 4.3` |
| `= What's New in 4.2`, sections | `= What's New in 4.3` |

## Problems

A merge that conflicts is a problem, with the merge undone, and the merge that depends on it is not made (`skipped`). Everything else is done all the same, so that a dry run says all that is wrong. With `dry-run: false` a problem fails the action.

## Inputs

| Input | Default | Description |
|---|---|---|
| `plan-file` | `create-generation/plan.json` in `RUNNER_TEMP` | The plan. It must have no problems, unless `dry-run` is `true`. |
| `apply-file` | `create-generation/apply.json` in `RUNNER_TEMP` | Where to write what was done. |
| `dry-run` | `false` | `true` goes on with a plan that has problems and does not fail for problems. |
| `commercial-remote`, `oss-remote` | `origin`, `oss` | The remotes. |
| `path` | `.` | The clone of the commercial repository. |

## Outputs

`apply-file`: the branches (with their work refs, where they were before and after, and whether they are new), the version commit, What's New, the merges, `skipped`, the commits that were made for OSS (each with its kind and its file) and for the commercial repository, and the `problems`. `problems`: `true` if there are some.

## Trying it

`npm ci`, then `npm test`: the tests make bare repositories in a temporary directory.
