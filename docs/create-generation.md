# Creating a generation

The create-generation workflow makes a new generation of a project (`7.2.x`): its branches, the next version of `main`, an empty What's New, and the milestones. It is run by hand, typically in December and in June, once the releases are done.

It runs with a **dry run on by default**: it plans, makes everything in a clone of the runner, checks that the pushes would be accepted, and says in the summary what it would do. Nothing is pushed or written, and **it finds every problem and lists them all at once**, then fails.

## Setup checklist

1. **The caller**, `.github/workflows/create-generation.yml`, on the default branch of the commercial repository (`main`), and **only there**: GitHub lists a workflow that is run by hand only if its file is on the default branch. The commercial `main` branch has nothing to do with the one of OSS, and a run never changes it: this file is the one thing that it has.
2. **The secret** `RELEASE_AUTOMATION_TOKEN` in the commercial repository, with the permissions of [the token](#the-token), and the variable `UBUNTU_RUNS_ON` (the runners of the organization).

## What it does

An example, with `gradle.properties` of OSS `main` at `version=7.2.0-SNAPSHOT`:

| Value | Rule | Example |
|---|---|---|
| Old version | the version without `-SNAPSHOT` | `7.2.0` |
| Generation | `<major>.<minor>.x` | `7.2.x` |
| Next version | `<major>.<minor + 1>.0-SNAPSHOT`, or the input `next-version` | `7.3.0-SNAPSHOT` (`8.0.0-SNAPSHOT`) |
| Frozen milestone | the next version without `-SNAPSHOT`, and `-M1` | `7.3.0-M1` |
| Active milestone | the same, and `-M2` | `7.3.0-M2` |

1. **Plan** ([plan-generation](../plan-generation/README.md), nothing is changed). It stops, and lists all at once:
   - a branch of the generation exists already: `7.2.x` in OSS or in the commercial repository, `embargoed/frozen/7.2.x`, or `embargoed/active/7.2.x`,
   - the version of `main` is not `<major>.<minor>.<patch>[-SNAPSHOT]`, or the override is not a `<major>.<minor>.0-SNAPSHOT` after the generation,
   - `embargoed/frozen/main` or `embargoed/active/main` does not exist,
   - the input `whats-new-file` is not a file of OSS `main`, or its title does not end with a version.
2. **Apply**, in a clone ([apply-generation](../apply-generation/README.md)):
   - `7.2.x` starts at OSS `main`, and `embargoed/frozen/7.2.x` and `embargoed/active/7.2.x` start at `embargoed/frozen/main` and `embargoed/active/main`, all before the bump, so they keep `7.2.0-SNAPSHOT`.
   - OSS `main` gets `Next Development Version (7.3.0-SNAPSHOT)` and, with `whats-new-file`, `Update What's New to 7.3`.
   - `embargoed/frozen/main` merges OSS `main`, and `embargoed/active/main` merges `embargoed/frozen/main`: a fast forward if it can be one, else a merge commit. A merge that conflicts is reported, and what depends on it is not made.
3. **Check** ([push-generation](../push-generation/README.md)): nothing commercial goes to OSS, and both pushes would be accepted. **A dry run goes on to the milestones, which it does not write, and fails at the end if there was a problem.**
4. **Push**: OSS (`main` and `7.2.x`), then the commercial repository (the embargoed branches), each in one atomic push without force.
5. **Milestones**, last, so a failed push leaves them as they were:
   - `7.3.0-M1` in OSS and in the commercial repository, and `7.3.0-M2` in the commercial one, are made with a title and nothing else. A milestone that exists is used as it is.
   - [copy-milestone-issues](../copy-milestone-issues/README.md) copies all the issues of the commercial milestone of the old version (`7.2.0`, closed or open, as are its issues) into the commercial `7.3.0-M1`. If there is no `7.2.0`, nothing is copied, and the summary says so.
   - [ensure-milestone](../ensure-milestone/README.md) closes the commercial `7.3.0-M1`, even if nothing was copied. One that is closed already is left alone.
   - [sync-generations](../sync-generations/README.md) makes the OSS milestone `7.3.x` of the generation that main moves to, with the line `Branch: main` (the milestones of the generations say which branch main is: [list-branches](../list-branches/README.md) and `spring-versions` read it), and takes that line out of the milestone of the generation before it (`7.2.x`, which now has a branch of its own).

### What's New

The input `whats-new-file` is the path of the file in the repository, which differs by project, and is not searched for. Without it, What's New is left alone, and the summary says so. With it, the file becomes an empty section of the next `<major>.<minor>`: the lines before the title (the anchor) and the title stay, with the new version, and everything below goes. A placeholder sentence right below the title stays, with the new version.

| Project | `whats-new-file` |
|---|---|
| Spring Security | `docs/modules/ROOT/pages/whats-new.adoc` |
| Spring LDAP | `modules/ROOT/pages/whats-new.adoc` |
| Spring Session | `spring-session-docs/modules/ROOT/pages/whats-new.adoc` |

A file with the section of the next version already is left alone, so the workflow can be run again. A path that does not exist on `main`, or one that leaves the repository, is a problem.

### Nothing commercial reaches OSS

- OSS is worked on in `refs/generation/oss/*`, made from the OSS repository alone, and no OSS branch is ever the commercial branch of the same name (`main` is a branch of both).
- Before anything is pushed, `push-generation` checks every commit that the OSS push would send: it must be one that the run made (the version commit, or the What's New commit), not be in the commercial repository, have no `embargoed` in its message, and change only its one file.
- The pushes have an explicit refspec for each branch, never a force, a tag or `--all`.
- It refuses to run unless the repository that runs it is a commercial one (its name ends with `-commercial`).

## The caller

A workflow on the default branch of the commercial repository, run by hand. It checks out every branch of the repository and never reads the branch it was started from: leave **Use workflow from** at `main`.

```yaml
name: "Create Generation"
run-name: "Create Generation${{ inputs.dry-run && ' (dry run)' || '' }}"
"on":
  workflow_dispatch:
    inputs:
      next-version:
        description: "The version that main moves to, <major>.<minor>.0-SNAPSHOT. Empty: the next minor"
        required: false
        type: string
      dry-run:
        description: "Only log what would happen: nothing is pushed or written"
        default: true
        type: boolean
permissions:
  contents: read
jobs:
  create-generation:
    uses: spring-io/spring-security-actions/.github/workflows/create-generation.yml@<the commit of a tag>
    with:
      next-version: ${{ inputs.next-version }}
      # the path of What's New in the project, for example Spring Security's:
      whats-new-file: docs/modules/ROOT/pages/whats-new.adoc
      dry-run: ${{ inputs.dry-run }}
      runs-on: ${{ vars.UBUNTU_RUNS_ON }}
    secrets:
      RELEASE_AUTOMATION_TOKEN: ${{ secrets.RELEASE_AUTOMATION_TOKEN }}
```

In the Actions tab, **Run workflow** has the next version and the dry run, ticked. A run is listed as `Create Generation (dry run)`.

## The token

`RELEASE_AUTOMATION_TOKEN` is the one of the release workflow and the code freeze:

| Where | What for | Fine-grained token | Classic token |
|---|---|---|---|
| the commercial repository | check out, push the branches, make and close milestones, copy issues | **Contents: Read and write**, **Issues: Read and write** | `repo` |
| the OSS repository | fetch, push `main` and the generation branch, make the milestone | **Contents: Read and write**, **Issues: Read and write** | `repo` |

Both repositories must let the token push to their protected branches (a bypass in the ruleset), as the workflow pushes the version commit and the merges directly to `main` and the embargoed branches.

## Reading a run

The summary has the versions, What's New, the branches (and the ones that exist already, marked), the merges in order, the push with the OSS leak check, and the milestones. A dry run says so in the title, and says `would be` for what it does not do.

| What the run says | What to do |
|---|---|
| `7.2.x exists already in ...` | The generation was made already, or the branch was made by hand. Nothing is pushed. If a run failed halfway, see below. |
| `embargoed/frozen/main` or `embargoed/active/main` is missing | The new embargoed branches are made from them. Make them, or fix the repository. |
| `What's New ... is not a file of main` | Fix the input `whats-new-file`, as the file is not searched for. |
| `What's New ...: its title ... does not end with a <major>.<minor> version` | The title has to be `= What's New in ... 7.2`. Fix the file, or leave the input out. |
| **Merge conflict** | A fix was made on an embargoed branch and conflicts with the new OSS `main`. Merge by hand, then run it again. Nothing was pushed. |
| **Commercial code would reach OSS** | Do not push. The message lists the commits. The cause is a bug here or a changed history: nothing was pushed. |
| `Pushing the OSS branches would be refused` (the check) | Someone pushed to an OSS branch since the plan. Run it again. |
| `The OSS branches were pushed, and the commercial ones were refused` | The OSS push worked, and the commercial one did not. The message has the command to push the commercial branches by hand. Running the workflow again would report `7.2.x exists already`. |
| The copy is left out | The commercial repository has no milestone of the old version (`7.2.0`). Nothing to copy. |
