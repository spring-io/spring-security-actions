# list-branches

The branches that a code freeze works on, from the `*.x` milestones of the OSS and the commercial repository. They say everything: there is no other source. `spring-versions` of zsh-plugins reads the same, and adds the Spring projects API for what the milestones lack.

## What it does

- A **milestone of a generation** is titled `7.2.x` (or `2021.2.x`). `Planning: 8.0.x`, `3.x` and `7.2.1` are not generations, so a generation that is only planned has no branch and is not frozen.
- A generation with a milestone that is **open in the OSS repository** is **OSS**: it has not reached its OSS **EOD** (end of development, the milestone being closed). Else, if it is **open in the commercial repository**, it is **commercial** (long-term support). An OSS generation that goes to long-term support before its OSS **EOL** (end of life, the last day of support) has its OSS milestone closed early.
- A commercial generation whose milestone is closed (its commercial EOD), but whose EOL has not come, is **`SUPPORT_ONLY`**: it is supported and nothing is developed for it, so it is not a branch to freeze. A new milestone is a generation too (the next one, before anybody publishes its support).
- The **due date** of a milestone is its **EOL**, the last day of support, in OSS or in the commercial repository. A milestone with no due date has no EOL. The nightly `sync-milestone` fills the empty dates from the Spring projects API, and closes a milestone the day after its EOL, so the EOD comes at the EOL at the latest.
- The **branch** of a generation is its name (`7.0.x`), or the line `Branch: <name>` in the description of its milestone: `Branch: main` for the generation that main is, `Branch: 2.7.x` for Spring Session's `2021.2.x`. Nothing guesses which one is main: with no `Branch: main` in the OSS milestones, it fails (unless `branches` is given). A commercial generation has its branch `embargoed/lts/<branch>` in the commercial repository.
- With **no milestone of a generation** in either repository, it fails: the milestones say which generations are supported. Make them (see [the milestones of the generations](../docs/milestones.md)).
- Both lists are in the order of the versions of the branches, the oldest first, and `main` last: that is the order of the merges forward.
- Where an EOD and an EOL disagree (a milestone that is still open after its EOL, or one that is closed before its EOL: `OSS EOD before OSS EOL 2026-12-31`), a warning says it. They are the notes of `spring-versions`.

## Overrides

`branches` and `lts-branches` replace what the milestones say. Each one is checked, and every problem is reported together:

- every entry is a branch of the right kind (an OSS generation is not a long-term support one, and the other way round), and there are no duplicates,
- the order is the one of the release, oldest first (a branch is merged into the next one, never the other way round),
- the entries are a run of the discovered branches with **no gap**: you can drop the oldest or the newest, but not one in the middle, which would get no merge.

## Inputs

| Input | Default | Description |
|---|---|---|
| `project` | | The name of the project, for the messages. |
| `branches` | | The OSS branches to freeze, `7.1.x,main`. Empty: all the OSS generations. |
| `lts-branches` | | The commercial generations to freeze, `6.4.x,6.5.x`. Empty: all of them. |
| `oss-repository` | | The OSS repository, `spring-projects/spring-security`. Needed: without milestones it fails. |
| `commercial-repository` | | The commercial repository, `spring-projects/spring-security-commercial`. Needed. |
| `token` | | Reads the milestones. The OSS repository is public, the commercial one is not. |

## Outputs

`oss-branches` (`7.0.x,7.1.x,main`) and `lts-branches` (`6.4.x,6.5.x`), separated by commas.

## Secrets and permissions

A token that reads the milestones of the commercial repository (`RELEASE_AUTOMATION_TOKEN` in the code freeze).

## Trying it

`npm ci`, then `npm test` (no network). Against GitHub: `env INPUT_OSS-REPOSITORY=spring-projects/spring-security INPUT_COMMERCIAL-REPOSITORY=spring-projects/spring-security-commercial INPUT_TOKEN=$(gh auth token) GITHUB_OUTPUT=$(mktemp) node src/index.js`.
