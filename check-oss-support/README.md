# check-oss-support

Fails if the generation of a version has reached its **EOD** (end of development) by a date. The release workflow uses it for the frozen and active embargoed branches: the fix is made public on the disclosure date (the release date of the OSS release), and the EOD decides the branches, so the generation must still be developed as OSS then. A generation whose OSS EOD has come is commercial, and its frozen and active branches are replaced by one `embargoed/lts/<generation>` branch. The failure says so.

The milestone of the generation (`7.0.x`) says it, in the repository of its kind of development (see [EOL and EOD](../docs/milestones.md#eol-and-eod)):

- Its **EOL** (end of life, the last day of support) is its due date, so a release on that day is fine. An open milestone with no due date has no EOL.
- Its **EOD** (end of development) is it being closed. The EOL implies the EOD, as the milestone is closed the day after its EOL.

So the EOD has come by the date if the milestone is closed, or if its EOL is before the date. A generation with no milestone cannot be checked and fails, except for a milestone or a release candidate (`7.3.0-M1`), which is not checked.

- `kind` `oss`: the milestone in the OSS repository (OSS EOL and OSS EOD).
- `kind` `commercial`: the milestone in the commercial repository (commercial EOL and EOD). A generation that is OSS (an open milestone in the OSS repository) and has none there has no commercial EOL to check. The OSS EOL always comes before the commercial one, so for an OSS generation the OSS check is the one that bounds a hotfix, and the commercial check has nothing to add.

## Inputs

| Input | Required | What it is |
|---|---|---|
| `oss-repository` | yes | `spring-projects/spring-security`. |
| `commercial-repository` | for `kind` `commercial` | `spring-projects/spring-security-commercial`. |
| `token` | yes | A token that reads the milestones of both. |
| `version` | yes | `7.0.9` or `7.0.9.1`, of the generation `7.0.x`. |
| `date` | yes | The disclosure date, `2026-11-19`. |
| `project` | no | The name of the project, for the messages. |
| `branch` | no | The embargoed branch, for the message. |
| `kind` | no, `oss` | `oss` checks the date against the milestone of the OSS repository, `commercial` against the one of the commercial repository (a hotfix, or long-term support). |
| `implied-release` | no, `false` | `true` for a hotfix: the date is the one of the release that it implies (`7.0.9.1` implies `7.0.10`), whose OSS EOD must not have come. |
| `override` | no | The reason of the `Support Override: <reason>` line of the milestone. With it, a date after the EOD (or the EOL) only warns, and the reason is in the log. The failure says to add that line. |

## Outputs

`generation` (`7.0.x`) and `eol` (`2026-12-31`, the EOL of the milestone that was checked, empty if none).

## Fails if

- the milestone of the generation is closed, or its EOL is before the date (the title of the error is `OSS EOD of 7.0.x is before the date`, or `Commercial EOD ...`),
- GitHub does not answer, or the repository has no milestone for the generation.

## Trying it

`npm ci`, then `npm test` (no network). Against GitHub: `INPUT_OSS-REPOSITORY=spring-projects/spring-security INPUT_TOKEN=$(gh auth token) INPUT_VERSION=7.0.9 INPUT_DATE=2026-11-19 node src/index.js` (set the variables with `env`, as their names have a hyphen).
