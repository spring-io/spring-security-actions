# sync-milestone

Keeps the milestones of a release in step with its release train. It runs when a milestone is edited (the reusable workflow [`sync-milestone.yml`](../.github/workflows/sync-milestone.yml) calls it), and does what the guide, [docs/milestones.md](../docs/milestones.md), describes.

## What it decides

A release of OSS (`7.0.9`) has its milestone in the OSS repository, and its **due date is the date of its release train**: `2026-11-19` is the train `2026.11.19`. The release (`release/7.0.9`) joins that train, and so does its hotfix (`release/7.0.9.1`), whose milestone is in the commercial repository and is due on the **commercial general availability** of the train. The commercial milestone of the release itself (`7.0.9`) is due when the OSS one is, and has the link to it.

**It never joins a train.** The release workflow joins, once it has built the release branch against the train (the dependency updates), and a release that is not built is not joined: a hotfix with nothing to build has no branch, and that is not an error. What this action does when a date or a line changes is **leave** the train that the release was in, **ask** for the new one, and start the release workflow on the embargoed branches (the frozen branch, and then the active one), which builds the branches again and joins the new train.

## The header of a description

The handler owns the first lines of a description, in this order, and keeps everything after them (notes, `OSS milestone: <url>`, and the lines that a person types, such as `Support Override: <reason>`):

1. **One state line.** `Release Train Requested: 2026.11.19` while the release has asked for the train and has not joined, and `Release Train: 2026.11.19` once the train says that it joined.
2. **A `Hotfix:` line** on the milestone of a hotfix that has no changes. The release workflow says so (`hotfix-no-changes`), because it compared the branches: a missing branch alone could be one that has not been built yet. Without being told, a line that is there is kept while the hotfix has no branch.
3. **`INFO:` lines**, which say why a request waits (the train does not exist yet). They are not errors.
4. **`ERROR:` lines**, next to the state and never in its place. **Every `ERROR:` fails the run** that wrote it (the edit, the nightly run, the release workflow), so that we are notified, after the run has done everything else it can. A dry run says them and does not fail.

A person asks for a train by setting the due date of the OSS milestone to the date of the train, or by typing `Release Train Requested: <train>` on any milestone (OSS too: its due date is set to the train, and if what was edited is the line it wins over the due date). A typed `Release Train:` is not a request: it is put back to what `train.yml` says.

| The milestone | State | Due date |
|---|---|---|
| OSS `7.0.9` | set by a person (the date of the train), or by a typed request | the date of the train |
| commercial `7.0.9` | the same header as the OSS milestone (errors too), and `OSS milestone: <url>` after any text | the one of the OSS milestone |
| commercial `7.0.9.1` (the hotfix) | `Release Train Requested:`, then `Release Train:` | the commercial general availability of the train (the date of the next train) |
| commercial `5.8.30` (long-term support) | typed by a person, as a request | the commercial general availability of the train, at once |

The examples (train `2026.11.19` has the commercial general availability `2026-12-17`, and the next train is `2026.12.17`):

| The milestone and what happened | Its description |
|---|---|
| OSS `7.0.9`, due 2026-11-19, not joined | `Release Train Requested: 2026.11.19` |
| the same, the train has not been created | `Release Train Requested: 2026.11.19` and `INFO: The Release Train 2026.11.19 does not exist yet. The release will join it once it does.` |
| the same, joined | `Release Train: 2026.11.19` |
| the join date of the train passed | `Release Train Requested: 2026.11.19` and `ERROR: The join date of the Release Train 2026.11.19 (2026-11-04) has passed` |
| the due date moved, the old train is ready | `Release Train: 2026.11.19` and `ERROR: Cannot leave the Release Train 2026.11.19: it is ready` |
| the due date is after the OSS EOL (the EOD comes with it) | `Release Train Requested: 2026.11.19` and `ERROR: OSS EOL of 7.0.x is 2026-10-31, and its EOD comes with it, before the due date 2026-11-19. Add 'Support Override: <reason>' to join anyway` |
| hotfix `7.0.9.1` with changes, joined | `Release Train: 2026.11.19` |
| hotfix with no changes, `7.0.9` in the train | `Hotfix: no changes. It will join Release Train 2026.11.19 if changes are made, because 7.0.9 is in it.` |
| hotfix with no changes, `7.0.9` in no train | `Hotfix: no changes. 7.0.9 is not in a release train, so the hotfix joins none until 7.0.9 does.` |
| LTS `5.8.30`, typed | `Release Train Requested: 2026.12.17` (due 2027-01-14) |
| commercial `7.0.10` after `7.0.9.1` joined | due 2026-12-17, `Release Train Requested: 2026.12.17` |
| OSS `7.0.10` is due 2026-12-03 though the hotfix joined (the error is on the commercial `7.0.10`) | `ERROR: OSS 7.0.10 is due 2026-12-03, but hotfix 7.0.9.1 joined Release Train 2026.11.19, which is commercially available on 2026-12-17. Set the due date of OSS 7.0.10 to 2026-12-17, or add 'Alignment Override: <reason>' to this milestone to allow it` |

**The EOL and the EOD.** The due date of a milestone must be before the EOD (end of development) of its generation, which the milestone of the generation (`7.0.x`) says: in the OSS repository (for an OSS milestone and its commercial copy), or in the commercial one (for a hotfix and long-term support). The EOD is that milestone being closed, and its due date is its EOL (end of life, the last day of support), which implies the EOD, as the milestone is closed the day after it. So the EOD has come by the due date if the milestone is closed, or if its EOL is before the due date. A generation that is OSS and has no commercial milestone has no commercial EOD to check, as its OSS EOL always comes first. A generation with no milestone cannot be checked (a milestone or release candidate of it is not checked). After the EOD the release does not join, the milestone says so, and the run fails. A line `Support Override: <reason>` lets it join, and the reason is in the run. A due date that moves a joined release past the EOD makes it leave its train, if it is not ready.

**The release that a hotfix implies.** The fixes of a hotfix (`7.0.9.1`) ship again in the next release of OSS (`7.0.10`), due on the same day, the commercial general availability of the train. That release must be before the OSS EOD too (its OSS EOL is not before it), or the hotfix does not join, and neither does the release that it implies (it is not asked for): `ERROR: OSS EOL of 7.0.x is 2026-12-01, and its EOD comes with it, before 7.0.10 (2026-12-17), the next release that 7.0.9.1 implies. Add 'Support Override: <reason>' to join anyway`, on the milestone of the hotfix. The same `Support Override` line allows it. A hotfix with no changes is not checked: nothing joins.

**The hotfix and the next patch.** When a hotfix (`7.0.9.1`) joined, the commercial milestone of the next patch (`7.0.10`) is due on the commercial general availability of that train, and asks for the train of that date, until OSS has its own milestone. The code freeze makes the OSS milestone from it (due date and description). Once OSS has it, its due date must be that date, or the commercial milestone says so (an `Alignment Override: <reason>` allows another).

- **The previous train.** A release that is in another train leaves it before the rebuild joins the new one. The previous train is the one of the previous due date (`changes.due_on.from` of the event), and the one that a description named. A train that the release did not join is not left.
- **A due date with no train** (no branch of that date in the release train repository yet) is kept, with the `INFO:` line. The release leaves the train that it was in, and nothing is started. The hotfix keeps its due date, as it comes from the train. Once the train exists, the nightly run, or a run by hand with no milestone, finds it.
- **A train with no `schedule.publication.commercial-general-availability`** makes the hotfix say `ERROR: The Release Train 2026.11.19 has no commercial-general-availability`.
- **The due date is cleared:** the release leaves the train, and the lines are taken out. Nothing is rebuilt.
- **The release workflow fails:** the run fails, and says on which branch. A branch that has nothing to build is not a failure.

Nothing is written to a milestone that is right already, so a run that is done again makes no edit. A milestone that is not the version of a release (`7.0.x`, `General Backlog`), a hotfix whose OSS milestone does not exist, and an edit of the title are left alone.

**Its own edits.** The handler writes the milestones with the token, and each edit is an event that would run it again. An edit made by the user of the token (`sender`, `github.event.sender.login`) is therefore left alone, and so is what the other automation does with the token (the code freeze closing a milestone, for one).

**The owner of the token can ask.** If the **description starts with `!`**, the edit is run once, and the handler takes the `!` out first: set the due date, and put `!` at the start of the description, in the same save (`!Release Train: 2026.11.19`, or `!Notes`). The edit that takes it out has no `!`, and is left alone, so it does not run again. A description that is just `!` is enough, when there is nothing else to say. Only the first character counts, and only for the user of the token: a `!` typed by anyone else is left where it is. A run by hand (`workflow_dispatch`) has no sender, and always runs.

## What GitHub sends

Measured on 2026-11-11 with a milestone of a throwaway repository, from the event `milestone` (`edited`):

| The edit | `changes` |
|---|---|
| a due date is set, and there was none | `{}` |
| the due date changes | `{"due_on": {"from": "2026-11-18T18:00:00.000-06:00"}}` |
| the due date is cleared | `{"due_on": {"from": "2026-12-16T18:00:00.000-06:00"}}` |
| the description is set, and was empty | `{}` |
| the description changes | `{"description": {"from": "!"}}` |

So a field that was empty is **not** in `changes`, and `{}` is treated as no changes: the milestone is synced as it is, with no previous train from the event (the description names it). The previous due date is **in the time zone of the one who edited**: `2026-11-18T18:00:00.000-06:00` is `2026-11-19T00:00:00Z`, the day of the train `2026.11.19`, and its first ten characters are the day before. It is read as an instant, and its UTC date is the day. The milestone itself has `due_on` as `2026-11-19T00:00:00Z`, and `null` for none.

## Inputs

| Input | Required | What it is |
|---|---|---|
| `repository` | yes | `owner/repo` of the milestone that was edited, OSS or commercial. |
| `milestone` | no | Its title, `7.0.9`. Empty syncs every open milestone of the project that has a release (the OSS ones, with their commercial milestone and hotfix, and the commercial ones of long-term support), and then builds all the release branches again. An OSS milestone with no due date and no request is left out. A run for a milestone with no `changes` (by hand) builds its releases again. |
| `release-train` | no | The branch of a train, `2026.12.17`: with no `milestone`, moves the current releases into it, see [below](#moving-the-current-releases-into-a-train). The train must exist. |
| `milestones` | no | With `release-train`, the versions to move instead of the current releases: `7.0.10, 7.1.4, 6.5.15`. A hotfix follows its release and is not named. |
| `check-only` | no, `false` | `true` only says whether the edit is the handler's own (the output `skipped`), and writes nothing. The workflow runs it as a job of its own before the one that does the work, so that an edit that is left alone does not wait in the queue of that one. |
| `dry-run` | no, `false` | `true` writes nothing and runs nothing: the summary says what would be done, with the totals, and the outputs are the same. |
| `changes` | no | The field `changes` of the event, as JSON: `{"due_on":{"from":"2026-11-19T00:00:00Z"}}`. Empty for a run by hand. |
| `sender` | no | `github.event.sender.login`, for an edit. Empty for a run by hand. |
| `project` | no | The project id in the train, the name of the OSS repository by default. |
| `release-train-repository` | no | `spring-io/release-train` by default. |
| `dispatch` | no, `true` | `false` runs nothing (no leave, no rebuild, not even for all of them) and takes the releases as joined: it is for after the release joined, to write the lines. The release workflow does it. |
| `token` | yes | See below. |

## Moving the current releases into a train

With `release-train` and no `milestone`, one run does what editing the milestones one by one does: it moves the **current releases** into the train. They are the release that each `embargoed/frozen/<generation>` branch builds now (`7.0.10`) and each `embargoed/lts/<generation>` one (`6.5.15`), found as the rebuild finds them, with their commercial milestones and hotfixes. `milestones` names others instead. The release of an active branch is never asked for: it is the hotfix of the frozen one, which follows it, and the milestone after it (`7.0.11`) is the tracker of the next train.

1. The train must exist, or the run fails and writes nothing.
2. A release in another train leaves it (the train of its old due date, or of its line, if it joined it, and is not ready there).
3. The due date of the OSS milestone is set to the date of the train, and the commercial milestone and the hotfix follow: the hotfix is due on the commercial general availability of the train, at once. A long-term support milestone gets the line `Release Train Requested: 2026.12.17`.
4. The release branches of these releases are built again, which joins the train.
5. The lines `Release Train: ...` of the milestones are written once they have joined, in the same run. A milestone that cannot join (the join date, the EOD, a train that is ready) says why next to its request, and the run fails with every one of them, after the others were done: the summary has one row for each.

**Why the branches are built again.** A release branch (`release/7.0.10`) has the dependency updates of the train that it was built against, one commit for each dependency. A release that moves to another train needs the updates of that train, and joining the branch that exists would put it in a train whose updates it does not have. So the embargoed branch is built again, and that run joins the train. It is why every change of a milestone that changes the train builds the branches again.

Its own writes are the edits of the user of the token, so the runs that they start end as skipped, and need no `!`.

## Outputs

`skipped`: `true` for an edit of the user of the token that does not start its description with `!`. `changed`: `true` if anything was done.

## Secrets and permissions

The token needs, on the **commercial** repository, **Issues: Read and write** (the milestones) and **Actions: Read and write** (to run `release-train-leave.yml` on the release branches, and the release workflow `release-branches.yml` on the embargoed branches, and to read its runs and those of the code freeze), on the **OSS** repository **Issues: Read and write**, and **Contents: Read-only** on the release train repository. A classic token with `repo` does all of it.

## Trying it

`npm ci`, then `npm test`: the tests use a fake of GitHub, and need no network and no token.
