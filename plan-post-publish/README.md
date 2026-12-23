# plan-post-publish

Plans what happens after a release has been made public, and **changes nothing**. It fails, before anything is changed, with everything that stops it. It reads the milestones, the tag and the branches through the GitHub API, and the generations of the project from the `*.x` milestones of the two repositories, so it needs no checkout.

## A train

With the input `version` (any version of a release train) or `train` (its date), it plans **all the versions of the project in the train**, as a plan of its own for each, and writes one plan file: `train`, `versions`, `missing`, `complete`, `proceed`, `tags` (the plans, oldest first), `deleteBranches` and `copyMilestones` of all of them. Nothing is changed.

- **The train.** The date is the input `train`. For a `version`, the milestone titled with it says which: the first line of its description, `Release Train: 2026.11.19`, and else, for an OSS milestone, its due date (read in UTC). A version with neither fails with **No release train**.
- **Its versions** are the ones of the project in `release-versions.json` of the branch of the train in `release-train-repository` (the token reads it), hotfixes included.
- **Where each tag is.** The OSS repository if it has the milestone with that title; a hotfix (four numbers) and a version that only the commercial repository has the milestone for are in the commercial repository. A version with no milestone, that is not a hotfix, cannot be told, and counts as missing (`no milestone 7.1.3 was found`).
- **All the tags must exist.** If some do not, `proceed` is `false` and nothing is planned, and the summary lists the versions by generation, with a link to each tag that exists, and to where each missing one will be. `process-existing: true` plans the ones that exist. A **dry run** uses the release branch `release/<version>` of the commercial repository for a tag that does not exist, and says that it is missing (`complete` is `false`, `proceed` is `true`); a version with neither is missing.
- Each version is then planned as below.

Its outputs are `plan-file`, `train`, `complete`, `proceed`, `missing`, `merge` (`true` if any tag is merged), `delete-branches` and `copy-milestones` (one per line), and `tags` (the planned tags, a JSON list).

## What it decides (for one tag)

- **The kind.** `oss` if the OSS repository has the milestone titled with the tag; else `hotfix` if the version has a fourth number (`7.0.9.1`); else `lts`, a commercial long-term support version.
- **Whether the issues are copied.** Only for `oss`, and only if the commercial repository has the milestone too: the milestones are never created. The other cases are skipped and logged: an OSS milestone with no commercial one is a warning, a tag that no repository has a milestone for is a warning, and a commercial only one (a hotfix or a long-term support version) is information.
- **The branches to delete**: `release/<version>` and the snapshot branch `embargoed/<snapshot version>`. The snapshot version is the version without its `-M<n>` or `-RC<n>` and with `-INTERNAL-SNAPSHOT` for `oss` (only OSS has an internal snapshot) and `-SNAPSHOT` otherwise.
- **The merges**, none for a hotfix, which never comes back into the branches of its generation. The tag has to exist: in OSS for `oss`, in the commercial repository for `lts`. The candidates are the generations that the milestones say (an open `7.2.x` milestone in the OSS repository is an OSS generation, one that is only open in the commercial repository is long-term support, and a `Branch: <name>` line in its description is its branch, `Branch: main` for main): the OSS branches (`7.0.x`, `7.1.x`, `main`) for `oss`, and the commercial generations for `lts`, in the order of the versions of their branches. The branch of a commercial generation is `embargoed/lts/<branch>` (`embargoed/lts/2.7.x` for the milestone `2021.2.x` with `Branch: 2.7.x`); a branch that does not exist is listed as missing, and nothing guesses another. The OSS branches of these generations are never read. The branch of the tag is the candidate named after its generation (`7.0.x`); a generation that is no candidate fails. The chain is that branch and every newer one of its kind. Each OSS branch of the chain needs `embargoed/frozen/<branch>` and `embargoed/active/<branch>` in the commercial repository, and every missing branch is listed.
- **A dry run before the tag exists.** The input `ref`, a branch or a commit of the commercial repository (`release/7.1.3` for `7.1.3`), stands in for the tag, and the plan records the commit that it is. The tag stays the name of the release for everything else (the kind, the milestones, the snapshot branch, the branches to delete). `ref` is only for a dry run, and only while the tag does not exist: a real run with it fails (**Ref only for a dry run**), and so does a dry run when the tag exists (**Tag exists**), unless the ref is the tag itself, which is a plain dry run. A tag that does not exist with no `ref` fails naming both ways out, and a `ref` that does not exist fails (**Ref not found**). A hotfix is not merged, so it does not use the ref.

## Inputs

| Input | Required | What it is |
|---|---|---|
| `version` or `train` | for a train | A version of the train, or the date of the train. Not both. |
| `release-train-repository` | no | `owner/repo` of the release trains. The default is `spring-io/release-train`. |
| `process-existing` | no | `true` plans the versions that exist when some are missing. |
| `release-version`, `base-version`, `generation`, `hotfix` | for one tag (`hotfix` no) | The outputs of `compute-tag-versions`. |
| `oss-repository` | yes | `owner/repo`, the OSS repository. |
| `commercial-repository` | yes | `owner/repo`, the commercial repository. |
| `project` | yes | The name of the project, `spring-security`. |
| `dry-run` | no | `true` if the run is a dry run, which the summary says. |
| `ref` | no | A branch or a commit of the commercial repository that stands in for the tag, for a dry run before the tag exists. Only with `dry-run: true`. |
| `plan-file` | no | Where the plan is written. The default is `post-publish/plan.json` in `RUNNER_TEMP`. |
| `token` | yes | A token that can read both repositories. |

## Outputs

`plan-file`, `kind`, `copy` (`true` or `false`), `merge` (`oss`, `lts` or `none`), `snapshot-version` and `delete-branches` (one per line). The plan file has the rest: the ref that was used, the milestones, the reason for the copy, and the branches of the merge with their frozen and active branches.

## Secrets and permissions

A token that reads both repositories: contents and issues.

## Trying it

`npm ci`, then `npm test`: the tests need no network. They use a fake of GitHub that can only read.
