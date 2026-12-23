# After a release is public

When the releases of a **release train** have been made public, days after they were built, three things are left to do for each of them: copy its issues to the OSS repository, merge its tag (which has the fixes that were embargoed until now) into its branch and forward, and delete the branches that were built for the testing and the staging. The reusable workflow [`post-publish.yml`](../.github/workflows/post-publish.yml) does it for **the whole train in one run**, in the commercial repository of the project. The tags of a train are merged in an order that makes the merges clean: every tag is merged into its own branch first, the oldest tag first, and only then is everything merged forward, once. Run one tag at a time, the tag of an older branch can be merged forward into a newer branch before the tag of that branch is in it, and conflict with a fix that the newer tag already has resolved.

The tag is the release version: `7.1.3`, and not `v7.1.3`. A train is named by its date, `2026.11.19`. Its versions are the ones of the project in `release-versions.json` of the branch of the train in the release train repository, **hotfixes included**: a hotfix is not merged, but the whole train must be released before anything is done.

What a tag does when it is pushed, in the repository that has it (the OSS one, or the commercial one for a hotfix or a long-term support release), is in [`publish-tag.yml`](../.github/workflows/publish-tag.yml): it dispatches `post-publish` to the commercial repository (see [dispatch-post-publish](../dispatch-post-publish/README.md)), and it calls `release-announcements-publish.yml` to deploy the docs, publish the release notes and update the learn page for that tag, in its own repository.

## Setup checklist

1. **The callers.** In the OSS repository and in the commercial one, a workflow that runs when a tag is pushed ([the tag caller](#the-callers)). In the commercial one, also the workflow that runs Post Publish ([the train caller](#the-callers)). It must be on the default branch: a dispatched event, and a workflow run by hand, only run the file of the default branch.
2. **The secret** `RELEASE_AUTOMATION_TOKEN`, in each repository that has a caller, with the permissions of [the token](#the-token).
3. **The milestones.** The milestone titled with each version of the train, in the repository that has the issues (see [the kinds](#the-kinds-of-release)). Milestones are never created or changed. A version with no milestone anywhere, and not a hotfix, counts as missing.
4. **For a release of the OSS repository**, the tag in the OSS repository, and `embargoed/frozen/<branch>` and `embargoed/active/<branch>` in the commercial one, for every branch that the tag is merged through.
5. **The train**, a branch of the release train repository (`RELEASE_TRAIN_REPOSITORY`, `spring-io/release-train` by default) with `release-versions.json`.

## The inputs

Give one of them:

| Input | What it is |
|---|---|
| `version` | A version of the train, for example `7.1.3`. The milestone with that title says which train it is in: the first line of its description, `Release Train: 2026.11.19`, which the release gets once it has joined the train, and else, for an OSS milestone, its due date (`2026-11-19` is the train `2026.11.19`). |
| `train` | The date of the train, `2026.11.19` or `2026-11-19`. |

and, as needed, `dry-run` (a run by hand is a dry run unless it is unticked), and `process-existing`.

## What it does

| # | Step | A real run | A dry run |
|---|---|---|---|
| 1 | **Plan** (`plan-post-publish`). Nothing is changed. | works out the train and its versions, checks that all the tags exist, and plans each version, or fails with everything that stops it | same, with the release branch (`release/<version>`) for a tag that does not exist yet |
| 2 | **Back up** (`backup-branches`), and attach the backup to the run. | a clone with the branches to delete | same |
| 3 | **Copy** the issues (`copy-milestone-issues`), for the OSS releases whose milestone is in both repositories. | copies | lists |
| 4 | **Merge** (`merge-tag`), not for a hotfix. | merges in a clone of the runner, and nothing is pushed | same |
| 5 | **Export** the merged branches (`export-merges`), and attach them to the run. | not done | a clone with the merged branches, to look at |
| 6 | **Check, and push** (`push-merges`). | the check, then **one atomic push** to OSS, then **one** to the commercial repository, for the whole train | the check only (`git push --atomic --dry-run`) |
| 7 | **Delete** the branches (`delete-branches`). | one atomic push | lists |

A step that fails stops the run, so a branch is never deleted while a copy or a merge failed, and nothing is pushed while a merge failed: the run says what the error is, so that it can be fixed by hand, and then the run is made again. A copy that is skipped (see below) does not stop it. Every step can be run again: the copy skips what has the comment with the link to its copy, a branch that has the tag is not merged again, and a branch that is gone is not deleted twice.

### When the train is not complete

If some tag of the train does not exist, **nothing is done**: the run ends without an error, so that the tag that is pushed last starts it again, and the summary says what is missing. It lists the versions **by generation**, with a link to each tag that exists, and, for each that does not, a link to where the tag will be (the tags of its repository, and the release branch):

| Generation | Version | Kind | Tag | Links |
|---|---|---|---|---|
| 5.8.x | `5.8.30` | Long-term support | published | [tag 5.8.30](https://github.com/spring-projects/spring-security-commercial/releases/tag/5.8.30) |
| 7.1.x | `7.1.3` | OSS | **missing** | [where the tag will be](https://github.com/spring-projects/spring-security/tags) |

A train that will never be complete (a release that was skipped) is processed by hand: run it with `process-existing` ticked, and it does what exists. A dry run says what is missing too, so use it to see what a train waits for.

### The kinds of release

The plan works out the kind from the milestone titled with the tag:

| Kind | How it is found | Copy | Merge | Snapshot branch deleted |
|---|---|---|---|---|
| **OSS release** (`7.1.3`, `7.2.0-RC1`) | the OSS repository has the milestone | yes, if the commercial repository has it too | the tag of the OSS repository, into the OSS branches, and then the frozen and active ones | `embargoed/7.1.3-INTERNAL-SNAPSHOT` (a milestone or a release candidate has no `-M1` or `-RC1` in it) |
| **Hotfix** (`7.0.9.1`) | four numbers, and no OSS milestone | no (information) | none: a hotfix never comes back into its generation | `embargoed/7.0.9.1-SNAPSHOT` |
| **Long-term support** (`5.8.30`) | neither | no (information) | the tag of the commercial repository, through `embargoed/lts/*` only | `embargoed/5.8.30-SNAPSHOT` |

`release/<version>` is deleted in every case. Only an OSS release has an internal snapshot. The copy is skipped with a **warning** if the OSS repository has the milestone and the commercial one has none, or if neither has it, and with information for a hotfix or a long-term support release, whose milestone is only in the commercial repository.

### The merges

All the merges are made first, in a clone of the runner, and nothing is pushed until every one of them was made. They are made in two steps:

1. **Every tag is merged into its own branch, the oldest first:** an OSS tag into its OSS branch (`Merge tag '7.1.3' into 7.1.x`), a long-term support tag into its `embargoed/lts/<generation>` branch. A tag has the fix, and the merge that resolves it for its branch, so the older branches do not have to be merged forward before it.
2. **Then everything is merged forward, once.** The long-term support branches first, each into the next, in the order in which the generations were released (not the order of their numbers: Spring Session's `2021.2.x` comes before `3.4.x`). Then the OSS branches, each into the next (`Merge branch '7.1.x' into main`). Then, for each generation, its frozen branch merges the frozen one before it and the OSS branch (`Merge branch '7.1.x' into 7.1.x`), and its active branch the active one before it and its frozen branch.

A long-term support release never reads the OSS branches, and the OSS repository is only read when the train has an OSS release. The branch of a long-term support generation is `embargoed/lts/<branch>`, where the branch is the generation, or the `Branch:` line of its milestone (`embargoed/lts/2.7.x` for `2021.2.x`); one that does not exist is listed as missing, and nothing guesses another. The branches come from the generations of the `*.x` milestones of the repositories: the one that is named after the generation of the tag, and a generation that is no candidate fails before anything is changed. [merge-tag](../merge-tag/README.md) has the rules for `gradle.properties` and for the version catalog: the branch keeps its own versions.

### Nothing commercial reaches OSS

This is required, and it is checked in code, not left to the order of the steps. [push-merges](../push-merges/README.md) looks at every commit that the OSS push would send: it must be a merge that was made for the tag, with parents that OSS has already, and no `embargoed` in its message. The commits of the tag are not new, as the tag came from OSS. A hotfix or a long-term support release never pushes to OSS, and for them the OSS repository is never read.

### The back-up

Once a branch is deleted its commits are gone from the remote, so the shas are not enough to bring it back. The back-up is a clone with only the branches to delete, attached to the run as the artifact `restore-deleted-branches-2026.11.19` (in the **Artifacts** of the run, not in the repository), with the commands in the summary:

```
git push git@github.com:spring-projects/spring-security-commercial.git fc6c49669dfe4c8aa137d56855f01d9f1d1b3375:refs/heads/release/7.1.3
```

Download it, unzip it, and run the commands from inside. It has no credentials. It is kept for the default retention of artifacts, and whoever can read the commercial repository can download it. A dry run attaches it too.

### The merged branches of a dry run

A dry run merges in a clone of the runner, which is gone when the run ends, so it attaches the result too: the artifact `merged-branches-2026.11.19`, a repository with only the merged branches, each named as in its repository (`7.1.x`, `embargoed/active/main`), and a `README.md` with the commits and the commit before each merge. The summary has the same table:

```
git log --graph --oneline main
git diff 8e7d6c5 main
```

It is **for looking only**: it has no remote and no command that pushes, as in a dry run before the tag exists its OSS branches have commercial commits. It is attached before the check, so it is there when the check fails. Whoever can read the commercial repository can download it.

### A dry run before the tags exist

The tags are pushed when the releases are made public, and a dry run is most useful before that. A tag that does not exist is replaced by the release branch of the **commercial** repository, `release/7.1.3`, and the summary says that it is missing. There is nothing to give: a tag that exists is used.

- The tag stays the name of the release: the kind, the milestones, the snapshot branch, the branches to delete, the artifacts and the messages of the merges (`Merge tag '7.1.3' into 7.1.x`) are the ones of the tag. The version is never worked out from a real tag.
- The plan records the commit of the branch, and that commit is merged, from the commercial repository for an OSS release and for a long-term support one.
- **Only a dry run may use it.** A real run always uses the tags, so a branch is never merged forward by mistake: it waits for the tags instead.
- **The check of OSS is simulated.** Until the tag is public, the commits of the branch only exist in the commercial repository, so the check that nothing commercial reaches OSS would always stop. It treats the commits of the branch as public, and the summary says so: "Simulated: the tag does not exist yet". Any other commit that only the commercial repository has is still rejected.
- A version that has neither the tag nor a release branch is missing, and a dry run ends there, as a real run does.

## The callers

**In the OSS repository and in the commercial one**, a workflow that runs when a tag is pushed. A tag event is real, and a run by hand is a dry run unless it is unticked (a dry run asks for a dry run of Post Publish and does nothing else). A tag that is pushed runs the file of the commit that it points to, so the caller must be in the history of the tagged commit.

```yaml
name: "Publish Tag"
run-name: "${{ inputs.tag || github.ref_name }}: Publish Tag${{ github.event_name == 'workflow_dispatch' && inputs.dry-run && ' (dry run)' || '' }}"
"on":
  push:
    tags:
      - "[0-9]*.[0-9]*.[0-9]*"
  workflow_dispatch:
    inputs:
      tag:
        description: "The tag, which is the version of the release, for example 7.1.3"
        required: true
        type: string
      dry-run:
        description: "Only ask for a dry run of Post Publish: nothing is dispatched, published or edited"
        default: true
        type: boolean
permissions:
  actions: write
  contents: write
  issues: read
  pull-requests: read
jobs:
  publish-tag:
    uses: spring-io/spring-security-actions/.github/workflows/publish-tag.yml@<the commit of a tag>
    with:
      tag: ${{ inputs.tag || github.ref_name }}
      dry-run: ${{ github.event_name == 'workflow_dispatch' && inputs.dry-run }}
      runs-on: ${{ vars.UBUNTU_RUNS_ON }}
    secrets:
      RELEASE_AUTOMATION_TOKEN: ${{ secrets.RELEASE_AUTOMATION_TOKEN }}
      GH_WEBSITE_COMMERCIAL_CONTENT_TOKEN: ${{ secrets.GH_WEBSITE_COMMERCIAL_CONTENT_TOKEN }}
      GH_ACTIONS_REPO_TOKEN: ${{ secrets.GH_ACTIONS_REPO_TOKEN }}
```

**In the commercial repository**, the workflow that runs Post Publish, when the tag callers dispatch it, and by hand:

```yaml
name: "Post Publish"
run-name: "${{ inputs.train || inputs.version || github.event.client_payload.version }}: Post Publish${{ (github.event_name == 'workflow_dispatch' && inputs.dry-run || github.event.client_payload.dry_run == 'true') && ' (dry run)' || '' }}"
"on":
  repository_dispatch:
    types: [post-publish]
  workflow_dispatch:
    inputs:
      version:
        description: "A version of the release train, for example 7.1.3. Give this or the train"
        required: false
        type: string
      train:
        description: "The date of the release train, for example 2026.11.19. Give this or a version"
        required: false
        type: string
      process-existing:
        description: "Do what exists when some tags of the train are missing, which is to wait for them by default"
        default: false
        type: boolean
      dry-run:
        description: "Only say what would be done: nothing is copied, pushed or deleted. A tag that does not exist yet is replaced by its release branch"
        default: true
        type: boolean
permissions:
  contents: read
jobs:
  post-publish:
    uses: spring-io/spring-security-actions/.github/workflows/post-publish.yml@<the commit of a tag>
    with:
      version: ${{ github.event.client_payload.version || inputs.version }}
      train: ${{ inputs.train }}
      process-existing: ${{ github.event_name == 'workflow_dispatch' && inputs.process-existing }}
      dry-run: ${{ github.event_name == 'workflow_dispatch' && inputs.dry-run || github.event.client_payload.dry_run == 'true' }}
      release-train-repository: ${{ vars.RELEASE_TRAIN_REPOSITORY }}
      runs-on: ${{ vars.UBUNTU_RUNS_ON }}
    secrets:
      RELEASE_AUTOMATION_TOKEN: ${{ secrets.RELEASE_AUTOMATION_TOKEN }}
```

A run by hand needs the file on the default branch, as does the dispatched event: both only run the default branch. A tag that is not a version fails the run at the start, and nothing is changed.

### One run at a time

Every run changes the same branches (an OSS tag is merged forward into `main` and the frozen and active branches), and the tags of a train are pushed in quick succession, each one dispatching a run. The workflow makes the runs wait for one another, so a caller has nothing to add. It has this at its top level:

```yaml
concurrency:
  group: post-publish
  queue: max
```

- **One queue, in the commercial repository.** A group belongs to the repository that calls the workflow, and the workflow is called only there, so every run of a project is in the same queue, and the name needs no repository or train in it. The first run of a train that finds it complete does the work, and the others, which wait, find every branch merged and have nothing to push.
- **`queue: max` matters.** By default GitHub keeps one run waiting and cancels an older waiting run when a new one arrives, so three tags pushed together would lose the middle one. With `queue: max` up to 100 runs wait, in the order they arrived, and only the runs past 100 are cancelled.
- **`cancel-in-progress` is left out,** as `false` is its default and `queue: max` does not accept `true`.
- **A caller must not have a group of the same name,** as a group shared by the caller and the called workflow cancels the caller.
- **The linter** `actionlint` (1.7.12, the latest release) does not know the key `queue` yet and reports `unexpected key "queue"`, although GitHub accepts it. The CI of this repository ignores that one message (see `ci.yml`); the callers do not have the key, so they are not affected.

## Was a train processed?

GitHub does not always deliver the event of a tag (and creates none when more than three tags are pushed at once), and a dispatched event can be lost, so a train can be left with no run. There is no scheduled check: look, and run it again.

1. **Look for the run.** The runs of the train caller are named after the version or the train, `7.1.3: Post Publish`, in the Actions tab of the commercial repository. A train with no run, or with a red one, was not processed. A green run that says `Nothing was done` is a train that was waiting for tags.
2. **Run it for the train.** Run the caller of the commercial repository by hand with a version of the train (or its date) and the dry run **unticked**. Every step can be repeated, so a train that is half done just finishes. If a tag will never exist, tick `process-existing`.
3. **Check the result with a dry run.** Run it by hand again, with the dry run ticked. A train that is done has nothing left to do: the pushes say `Nothing to push: every branch has the tag already`, the branches to delete are `not found`, and the copy has `skipped` all of its issues, whose originals have the comment already. Anything else in the summary is what is left.

Runs wait for one another (see [one run at a time](#one-run-at-a-time)), so several can be started at once.

## The token

`RELEASE_AUTOMATION_TOKEN` is the one of the other workflows, and needs, on **both** repositories:

| What for | Fine-grained token | Classic token |
|---|---|---|
| fetch and push the branches, delete the branches, dispatch `post-publish` to the commercial repository | **Contents: Read and write** | `repo` |
| read the milestones, copy the issues and comment on the originals, create labels | **Issues: Read and write** | `repo` |

It also needs **Contents: Read** on the release train repository. Both repositories must let the token push to their protected branches (a bypass in the ruleset), as the merges are pushed directly, and the branches are deleted.

## Reading a run

The summary has the plan, the back-up, the copy, the merges with what each changed in the version catalog, the merged branches (a dry run), the pushes, and the branches.

| What the run says | What to do |
|---|---|
| `... is not a version` | A tag is the release version, `7.1.3`, and not `v7.1.3`. |
| **Nothing was done: N of the M versions of the train are missing** | The run waits for the tags: it starts again when the tag of the last one is pushed. The summary lists them by generation, with where they will be. Tick `process-existing` for a train that will never be complete. |
| **No release train** | The milestone of the version has no `Release Train:` line and (for an OSS milestone) no due date, or there is no milestone. Give the train. |
| **Release train not found** | The release train repository has no branch of that date with a `release-versions.json`. |
| **No versions in the train** | `release-versions.json` of the train has no versions of the project. |
| **Ref only for a dry run** | The merges were made from a release branch that stands in for a tag, and only a dry run may use it. Nothing was pushed. |
| **No branch for the tag** | No open milestone of a generation (`7.0.x`) in the repository of the release has the generation of the tag. Look at the milestones of the generations, or merge by hand. |
| **Branches missing** | A frozen, active or long-term support branch of the chain does not exist. Create it, or merge by hand. |
| **No commercial milestone**, **No milestone** (warnings) | The issues were not copied. Create the milestone and run it again if they should be. |
| **Merge conflict** | A file that is not a version file conflicts. Merge by hand, then run it again. Nothing was pushed. |
| **Commercial code would reach OSS** | Do not push. The message lists the commits. Nothing was pushed or deleted. |
| `Pushing the OSS branches was refused` | Someone pushed to an OSS branch since the plan, or a protection refused it. Nothing was pushed. Run it again. |
| `The OSS branches were pushed, and the commercial branches were refused` | The message has the command to push the commercial branches by hand. Run it again once that is settled: a branch that has the tag is not merged again. |
| `Nothing was deleted: ... is the default branch` | A branch to delete is the default branch of the repository. Nothing is deleted. |

A line of the version catalog that both sides changed, next to a line that only one changed, is one conflict for git, and one side wins both. The summary of the merges shows what changed in the versions, so look at it.
