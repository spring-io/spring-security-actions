# The milestones of a release, and its release train

A release of a project has milestones in two repositories, and a **release train** that it joins. This is how they are made, kept and closed, and the workflow that keeps them in step when someone edits one.

## The milestones of a cycle

The active embargoed branch (`embargoed/active/7.0.x`) is at the version of the release that the frozen branch builds now (`7.0.9-SNAPSHOT` builds `7.0.9`), so its fixes ship twice: as the hotfix `7.0.9.1`, and in the next release of OSS, `7.0.10`. The [CVE issues](cve-issues.md) are filed in both.

| Milestone | Repository | Made by | Closed by |
|---|---|---|---|
| `7.0.9` | OSS | the [code freeze](code-freeze.md) before it, or the release workflow, with a title only | the code freeze that releases it |
| `7.0.9` | commercial | the code freeze before it (it was the tracker of the next release), with the link to the OSS milestone, or the release workflow | closed by the code freeze before it |
| `7.0.9.1`, the hotfix | commercial | the code freeze before it, or the release workflow | the code freeze |
| `7.0.10`, the next release | commercial | the code freeze before it | the code freeze |

A freeze from `7.0.9-SNAPSHOT` to `7.0.10-SNAPSHOT` closes `7.0.9` (OSS), `7.0.9.1` and `7.0.10` (commercial), and makes OSS `7.0.10` and the commercial `7.0.10.1` and `7.0.11`. It does it from the version that the branches have after the bump, `7.0.10-SNAPSHOT`, with the step [ensure-milestones](../ensure-milestones/README.md): the version `7.0.9-SNAPSHOT` gives the same state one release earlier, so the same step checks a project that has not been frozen yet. [The code freeze guide](code-freeze.md#the-milestones-of-a-cycle) has the rules, and what a `.0` version does. The due dates and the release trains are not made by the freeze: they are set by people, and followed by the workflow below.

## The milestones of the generations

A generation of a project (`7.2.x`) has a milestone of that title, and these milestones say which generations are developed and supported. [list-branches](../list-branches/README.md) (the code freeze), [plan-post-publish](../plan-post-publish/README.md) and `spring-versions` (zsh-plugins) read them, and nothing else: a project with no milestone of a generation fails. (`spring-versions` adds the Spring projects API for what they lack.)

### EOL and EOD

Two things end for a generation, in OSS and in the commercial repository:

- **EOL (end of life)** is the last day of support. The Spring projects API has it (`ossSupportEndDate`, `commercialSupportEndDate`), and it is the **due date of the milestone** `7.2.x`, which the nightly run copies from the API when the milestone has none. A milestone with no due date has no EOL.
- **EOD (end of development)** is the **milestone being closed**. The EOL implies the EOD: the nightly run closes a milestone the day after its EOL. A milestone can be closed earlier, by hand, when nothing is developed any more: that is an EOD before the EOL, and support goes on until the EOL.

The EOD decides the branch structure: a generation has OSS development (frozen and active branches) until its OSS EOD, and then commercial development (`embargoed/lts/<branch>`) until its commercial EOD. Between the commercial EOD and the commercial EOL it is only supported (`SUPPORT_ONLY`, `COMMERCIAL SUPPORT, NO DEVELOPMENT` in `spring-versions`): nothing is frozen or merged for it.

| The milestone of `7.2.x` | What it says |
|---|---|
| open in the OSS repository | the generation is **OSS**: it is frozen, and a tag of it is merged forward through its OSS branches |
| closed in the OSS repository, open in the commercial one | the OSS EOD has come: the generation is **commercial** (long-term support): `embargoed/lts/7.2.x`. Close the OSS milestone when OSS development ends before the OSS EOL, for example because the next release would come after it |
| closed in the commercial repository before its due date | the commercial EOD has come, but not the EOL: **supported, no development**. Nothing is frozen or merged for it, and `spring-versions` shows it apart |
| a title that is no generation: `Planning: 8.0.x` | a generation that is only planned: it has no branch, and nothing reads it. Rename it to `8.0.x` when the work starts |
| the line `Branch: main` in the description (OSS) | this is the generation that main is: **nothing else says it**. The workflow [create-generation](create-generation.md) moves the line to the next one |
| the line `Branch: 2.7.x` in the description | the branch is not named after the generation: Spring Session's `2021.2.x` is `embargoed/lts/2.7.x` |
| the due date | the **EOL** (the last day of support) of that kind. None: no EOL |

The nightly run ([sync-generations](../sync-generations/README.md)) gives an open milestone with no due date its EOL from the API (the OSS EOL in OSS, the commercial EOL in the commercial repository), and **closes a milestone the day after its EOL**, which is its EOD. A date that is set by hand is never changed. Where an EOD and an EOL disagree (a milestone that is open after its EOL, or that is closed before it: `OSS EOD before OSS EOL 2026-12-31`), the code freeze and `spring-versions` warn.

## The due date is the release train

The **due date of the OSS milestone** of a release is the date of its release train: `2026-11-19` is the train `2026.11.19`, the branch of that name in the release train repository. The release (`release/7.0.9`) joins it, and the hotfix (`release/7.0.9.1`) joins it too, **through the release workflow**, once it has built the branch against the train. A release that is not built is not joined: a hotfix has no branch when the active branch has nothing that the frozen one lacks, and that is not an error. The milestone of the hotfix is due on the **commercial general availability** of the train (`schedule.publication.commercial-general-availability`), and the commercial milestone `7.0.9` is due when the OSS one is.

The description of the milestones says whether they asked for a train and whether they joined it. The handler owns its first lines, and keeps the rest:

| The line | Meaning |
|---|---|
| `Release Train Requested: 2026.11.19` | the release asked for the train (a due date, a typed line, or the bulk move), and has not joined |
| `Release Train: 2026.11.19` | the train says that the release joined |
| `Hotfix: no changes. ...` | written by the release workflow, which compared the active branch with the frozen one and found nothing to build: it says whether the hotfix will join the train of its OSS version if changes are made. A missing branch alone does not say it (the hotfix may not be built yet) |
| `INFO: ...` | why a request waits: the train does not exist yet. Not an error |
| `ERROR: ...` | what stops it: the join date passed, the EOD came, the hotfix is not aligned, the train is ready. **Next to the state line, never in its place, and it fails the build** |

The full table, with an example of every state, is in [the README of sync-milestone](../sync-milestone/README.md#the-header-of-a-description). A release that is not in a train has no lines. A person asks for a train with the due date of the OSS milestone, or by typing `Release Train Requested: <train>` on any milestone.

| The milestone | Its description |
|---|---|
| OSS `7.0.9` | the state line first, then any text after it |
| commercial `7.0.9` | the same header as the OSS milestone, and `OSS milestone: <url>` after any text |
| commercial `7.0.9.1` | the state line, or the `Hotfix:` line |
| commercial `5.8.30` (long-term support) | typed by a person, with the line `Release Train Requested: 2026.11.19`, anywhere in it |

A long-term support version has no OSS milestone, so its line is what names its train, and its due date follows. A typed `Release Train:` is put back to what the train says.

Two more checks fail the build, and each has an override that is a line of the milestone, and is said in the error:

- **The EOL and the EOD.** The due date must be before the EOD of the generation (see [EOL and EOD](#eol-and-eod)): the OSS EOD for an OSS milestone, the commercial EOD for a hotfix or long-term support. It has come if the milestone of the generation (`7.0.x`) in the OSS or the commercial repository is closed, or if its EOL (its due date) is before the due date. A generation with no milestone cannot be checked. `Support Override: <reason>` allows it.
- **The release that a hotfix implies.** The fixes of `7.0.9.1` ship again in `7.0.10`, due the same day. It must be before the OSS EOD too, or the hotfix does not join (and `7.0.10` is not asked for): the error is on the milestone of the hotfix, and `Support Override: <reason>` allows it.
- **The hotfix and the next patch.** When `7.0.9.1` joined, `7.0.10` is due on the commercial general availability of its train. The commercial `7.0.10` asks for the train of that date until OSS has its milestone, which the code freeze makes from it (due date and description). If the OSS due date is another, the commercial milestone has the error. `Alignment Override: <reason>` allows it.

## What happens when a milestone is edited

[`sync-milestone.yml`](../.github/workflows/sync-milestone.yml) runs when a milestone is edited, in the OSS repository or in the commercial one, and the action [`sync-milestone`](../sync-milestone/README.md) does the rest:

| The edit | What it does |
|---|---|
| a due date is set on the OSS `7.0.9` | the commercial `7.0.9` gets the due date, the hotfix gets the commercial general availability. If the train exists and the release has not joined it, the release workflow is **started** on `embargoed/frozen/7.0.x`, and then on `embargoed/active/7.0.x` (the hotfix merges the new release), which builds the branches against the train and joins it, and writes the line |
| the due date of the OSS `7.0.9` changes | the release and the hotfix **leave** the train of the previous date (the workflow `Release Train - Leave`), and the same rebuild joins the new one |
| the due date is cleared | they leave the train, the lines are taken out, and the due dates of the commercial milestones are cleared. Nothing is rebuilt |
| the commercial milestone of an OSS version, or its hotfix, is edited | it is put back as the OSS milestone says |
| the line of a long-term support milestone changes | the release leaves the train that the old line named, the due date is set, and the release workflow is started on `embargoed/lts/5.8.x`, which joins the new one |

It never leaves a train that the release did not join, it never joins a train itself, and it writes nothing that is right already.

### When it cannot

Errors are written next to the state, and **every one fails the run** that finds it (it does everything else first), so we are notified. Two things are **not** errors:

- **A due date whose train does not exist (yet)** is kept. The milestones ask for the train, with an `INFO:` line that says that they will join it once it exists. Nothing is rebuilt until it does. The nightly run, or a run by hand with no milestone, finds the train later.
- **A release branch that does not exist.** Not building a branch means not joining it, on purpose: a hotfix with nothing to build has none, and says so. The release workflow ends with "Nothing to build", which is a success.

| The error line | What happened | What to do |
|---|---|---|
| `ERROR: Cannot leave the Release Train 2026.11.19: it is ready` | The release is ready in the train that the due date moved it out of, and a ready train cannot be left. It keeps `Release Train: 2026.11.19`. | Sort it out in the release train, then edit the milestone again. |
| `ERROR: The Release Train 2026.11.19 has no commercial-general-availability` | The hotfix has no date to be due on. | Add `schedule.publication.commercial-general-availability` to the train. |
| `ERROR: The join date of the Release Train 2026.11.19 (2026-11-04) has passed` | The train is closed to new releases. It keeps its request. | Ask for the next train (move the due date), or have the join date of the train moved. |
| `ERROR: OSS EOL of 7.0.x is ..., and its EOD comes with it, ...` (or `Commercial EOL`, or `OSS EOD of 7.0.x: the milestone ... is closed`) | The due date is after the EOL of the generation, or its milestone is closed (the EOD). | Move the due date, or add `Support Override: <reason>`. |
| `ERROR: OSS 7.0.10 is due ..., but hotfix 7.0.9.1 joined ...` | The OSS milestone of the next patch is not due on the commercial general availability of the train of the hotfix. | Set the due date that the error says, or add `Alignment Override: <reason>`. |

The release workflow ([release-branches](release-branches.md)) runs the same action after the release joins (`dispatch: false`, which assumes the release joined, unless the join failed: `join-failed`): it writes the `Release Train:` line, or leaves the request with its error.

## Setup

1. **The reusable workflow** is this repository's `sync-milestone.yml`. It runs in the commercial repository.
2. **The callers in the commercial repository**, on its **default branch** (`main`): GitHub runs the event `milestone` and the schedule only from there. `sync-milestone.yml` runs for an edit of a commercial milestone, every night, and by hand. `sync-milestone-oss.yml` runs for the OSS caller.
3. **The caller in the OSS repository**, on its default branch: it runs for an edit of an OSS milestone, and runs the caller of the commercial repository.
4. **The secret `RELEASE_AUTOMATION_TOKEN`** in both repositories (the one of the other workflows), and the permissions below. An edit by the user of the token is the handler's own, and is ignored, so that it does not run itself again. The owner of the token can still ask for a run: see [Setting a date as the owner of the token](#setting-a-date-as-the-owner-of-the-token).

### The callers of the commercial repository

Two files on the default branch, both calling the same reusable workflow (it has one concurrency group, so their runs queue one after the other). The first is for people and the clock, and its form has two inputs. The second is only for the caller of the OSS repository, so that its plumbing is not in that form.

`sync-milestone.yml`: the schedule, an edit of a commercial milestone, and a run by hand.

```yaml
name: sync-milestone
on:
  # every night: sync all the milestones, and build the release branches again
  schedule:
    - cron: "0 8 * * *"
  milestone:
    types: [edited]
  workflow_dispatch:
    inputs:
      milestone:
        description: "The title of the milestone, 7.0.9. Empty is all of them, and builds all the release branches again"
        required: false
      release-train:
        description: "The train to move the current releases into, 2026.12.17. Only with no milestone"
        required: false
      milestones:
        description: "With a train, the versions to move instead of the current releases: 7.0.10, 7.1.4, 6.5.15"
        required: false
      dry-run:
        description: "Only say what would be done"
        type: boolean
        default: true
permissions:
  contents: read
jobs:
  sync-milestone:
    uses: spring-io/spring-security-actions/.github/workflows/sync-milestone.yml@<tag>
    with:
      repository: ${{ github.repository }}
      milestone: ${{ inputs.milestone || github.event.milestone.title }}
      release-train: ${{ inputs.release-train }}
      milestones: ${{ inputs.milestones }}
      dry-run: ${{ github.event_name == 'workflow_dispatch' && inputs.dry-run }}
      changes: ${{ toJSON(github.event.changes) }}
      sender: ${{ (github.event_name == 'milestone' && github.event.sender.login) || '' }}
      release-train-repository: ${{ vars.RELEASE_TRAIN_REPOSITORY }}
      runs-on: ${{ vars.UBUNTU_RUNS_ON }}
    secrets:
      RELEASE_AUTOMATION_TOKEN: ${{ secrets.RELEASE_AUTOMATION_TOKEN }}
```

`sync-milestone-oss.yml`: run by the OSS dispatcher below, never by hand. An edit of an OSS milestone is always a real run.

```yaml
name: sync-milestone-oss
on:
  workflow_dispatch:
    inputs:
      repository:
        description: "The OSS repository of the milestone (the dispatcher gives it)"
        required: true
      milestone:
        description: "The title of the milestone that was edited (the dispatcher gives it)"
        required: true
      changes:
        description: "The changes of the event, as JSON (the dispatcher gives them)"
        required: true
      sender:
        description: "Who made the edit (the dispatcher gives it)"
        required: true
permissions:
  contents: read
jobs:
  sync-milestone:
    uses: spring-io/spring-security-actions/.github/workflows/sync-milestone.yml@<tag>
    with:
      repository: ${{ inputs.repository }}
      milestone: ${{ inputs.milestone }}
      changes: ${{ inputs.changes }}
      sender: ${{ inputs.sender }}
      release-train-repository: ${{ vars.RELEASE_TRAIN_REPOSITORY }}
      runs-on: ${{ vars.UBUNTU_RUNS_ON }}
    secrets:
      RELEASE_AUTOMATION_TOKEN: ${{ secrets.RELEASE_AUTOMATION_TOKEN }}
```

The schedule and an edit of a commercial milestone are real runs. Only a run by hand has a dry run, and it is on by default.

### Syncing by hand, with a dry run

Run `sync-milestone` of the commercial repository from the Actions tab (**Run workflow**, on its default branch):

| What you want | Inputs |
|---|---|
| see what would be done for every release of the project | `milestone` empty, `dry-run` on (the default) |
| do it | the same with `dry-run` off |
| one milestone, and what follows it | `milestone` `7.0.9` |

With no milestone the run starts with the step `ensure-milestones`, from the version of `gradle.properties` as the branches are now: it closes the milestones that are done, makes what is missing (a tracker that was never made), and says what is not as it should be. The summary of that step comes first. Then the trains are synced, and all the release branches are built again. A dry run writes nothing and runs nothing: the summary lists, for each milestone, what it would change (`would change spring-projects/spring-security 7.0.9: description is now: Release Train: 2026.11.19`), which releases would leave a train, and which branches it would build again, and ends with the totals. A real run does the same, and the totals say what was done.

All of them means the open milestones that have a release, in the OSS repository (each with its commercial milestone and its hotfix), and the open commercial milestones of long-term support (those with no OSS milestone, that have a `Release Train:` or `Release Train Requested:` line or a long-term support branch). Closed milestones, the milestones that track the next release (`7.0.10`), titles that are not the version of a release (`7.0.x`), and an OSS milestone that has no due date and no request (it has never been in a train, and its commercial milestone may be one that was released long ago) are left out. It knows no previous due date, so a release leaves the train that its description names. It writes the line of a release that the train says has joined.

A run for one milestone builds its releases again (`would be rebuilt (requested)` in a dry run), because the dependency updates of its train may have changed. An edit builds them again only when it changed the train (`(train changed)`): a typo in the description starts nothing.

It is how to bring the milestones of a project to what the handler would have made, after this was set up: run the dry run, read the summary, and run it again with `dry-run` off.

### Moving the current releases into a train

To put every release that is built now into a train, run `sync-milestone` of the commercial repository with `release-train` (`2026.12.17`) and no `milestone`, and `dry-run` on first. It is one run, instead of one edit for each release (an edit of the owner of the token needs a `!`, and each edit queues runs):

| What you want | Inputs |
|---|---|
| the current releases into the train | `release-train` `2026.12.17`, `milestone` empty |
| only some of them | the same, and `milestones` `7.0.10, 6.5.15` (a hotfix follows its release, and is not named) |

The current releases are the release of each frozen branch (`7.0.10`, `7.1.4`, `7.2.1`) and each long-term support one (`6.5.15`, `5.8.31`), found from the branches. **The release of an active branch is not one**: it is the hotfix of the frozen release (`7.0.10.1`), which follows it, and the milestone after it (`7.0.11`, `7.1.5`, `7.2.2`) is the tracker of the next train, which only the commercial repository has. They are not touched. The train must exist.

The run, in order:

1. Each release leaves the train that its old due date, or its line, names, if it joined it. One that is ready there cannot: its description says `ERROR: Cannot leave...`, and nothing else of it changes.
2. The due date of the OSS milestone is set to the date of the train, the commercial milestone follows, and the hotfix is due on the commercial general availability of the train. A long-term support milestone gets the line `Release Train Requested: 2026.12.17` (the rest of its description is kept), and its due date follows the train.
3. The release workflow is started on the embargoed branches of those releases (frozen and long-term support first, then the active ones for the hotfixes), and the run waits for them. Nothing else is built.
4. The lines `Release Train: ...` are written for what has joined, in the same run, hotfixes included. A hotfix with nothing to build has its due date only.

**Why the branches are built again, and not just joined.** The release branch (`release/7.0.10`) has the dependency updates of the train that it was built against, one commit for each dependency with its issue. A release that moves to another train needs the updates of that train, and joining the branch that exists would put it in a train whose updates it does not have. So the embargoed branch is built again, and that run joins the train. It is also why every change of a milestone that changes the train builds the branches again, and why the nightly run builds them until a release is ready.

The writes of this run are edits of the user of the token, so the runs that they start (the caller of the commercial repository, and the one that the OSS caller dispatches) end as skipped. They are decided by a job of their own that has no queue, so they do not wait behind this run: the queue holds only the runs that have work.

### The nightly run

The run starts with the milestones of the generations (see above): due dates from the API, and a milestone is closed when it is past due.

The schedule of the caller runs all the milestones every night (08:00 UTC, which is 2 AM in US Central in winter and 3 AM in summer), on the default branch of the commercial repository. First it syncs all the milestones, which writes the train lines that the train now supports. Then it starts the release workflow on the embargoed branches, so that each release branch and snapshot branch is built again with the dependency updates that the train has now, a fresh build runs the tests, and the snapshot is published:

- `embargoed/frozen/<generation>` and `embargoed/lts/<generation>` first, all at once, and `embargoed/active/<generation>` after them. The hotfix merges the release, so it needs the new one.
- It rebuilds a release **until it is ready** in its train, and skips it after that. It also skips every branch while the code freeze runs, because the freeze marks releases ready and bumps the versions. A release with no train is built too, without dependency updates.
- A branch that has nothing to build (a hotfix, right after a freeze) is not an error: the run ends with "Nothing to build". Only a run that fails makes the nightly run fail, and it names the branch.
- Cost: about 20 runs of the release workflow a night for spring-security and spring-session together.

The same also starts when a due date, or the line of a long-term support milestone, changes: the handler leaves the old train, and builds the frozen branch, and then the active one, once.

### The caller of the OSS repository

The title of a milestone is typed by a person, so it is given to the script as an environment variable and not written into it.

```yaml
name: sync-milestone
on:
  milestone:
    types: [edited]
permissions: {}
jobs:
  dispatch:
    runs-on: ubuntu-latest
    steps:
      - name: Run the sync in the commercial repository
        env:
          GH_TOKEN: ${{ secrets.RELEASE_AUTOMATION_TOKEN }}
          TITLE: ${{ github.event.milestone.title }}
          CHANGES: ${{ toJSON(github.event.changes) }}
          SENDER: ${{ github.event.sender.login }}
        run: |
          gh workflow run sync-milestone-oss.yml \
            --repo "${GITHUB_REPOSITORY}-commercial" --ref main \
            --field repository="$GITHUB_REPOSITORY" \
            --field milestone="$TITLE" \
            --field changes="$CHANGES" \
            --field sender="$SENDER"
```

### The token

`RELEASE_AUTOMATION_TOKEN` needs:

| What for | On | Fine-grained token | Classic token |
|---|---|---|---|
| read and write the milestones | both repositories | **Issues: Read and write** | `repo` |
| run `release-train-leave.yml` on the release branches, the release workflow on the embargoed branches (and read its runs and the code freeze's), and the sync in the commercial repository from the OSS one | the commercial repository | **Actions: Read and write** | `repo` |
| read the release train | the release train repository | **Contents: Read-only** | `repo` |

## Setting a date as the owner of the token

An edit by the user of the token is the handler's own, and is ignored. If you are that user (the token is yours), start the **description** of the milestone with **`!`**, in the same save as the due date: the handler runs for that edit, and takes the `!` out first. For the OSS milestone `7.0.9`:

```
Due date:     2026-11-19
Description:  !Release Train Requested: 2026.11.19
              Notes of the release
```

becomes `Release Train Requested: 2026.11.19` and the notes, and `Release Train: 2026.11.19` once the release has joined. If there are no notes, the description is just `!`: that is enough, and it becomes `Release Train Requested: 2026.11.19`. The edit that takes the `!` out is the handler's own, and is ignored, so it runs once. Only the first character of the description counts, and a `!` typed by another user is not taken out.

## Reading a run

The summary of the run lists what it did, one line each: the milestones written, the releases that joined or left, and why it did nothing (`neither the due date nor the description changed`, `is not the version of a release`). A run for an edit of the handler's own (the user of the token, without `!`) ends with `Skipped`.
