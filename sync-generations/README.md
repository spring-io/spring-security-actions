# sync-generations

Keeps the milestones of the generations of a project (`7.2.x`, `2021.2.x`) in step with their support. These milestones say which generations are developed and supported, in OSS and in the commercial repository ([list-branches](../list-branches/README.md), [plan-post-publish](../plan-post-publish/README.md) and `spring-versions` read them), and this action is what keeps them true. Both repositories are synced, from either one.

## What it does

- **The due date is the EOL** (end of life: the last day of support). An open milestone with no due date gets it from the Spring projects API: the OSS EOL in the OSS repository, and the commercial EOL in the commercial one. A due date that is there is never changed, and a generation that the API does not have has none.
- **A closed milestone is the EOD** (end of development). A milestone is closed the day after its EOL (a milestone due on a day is still open on it), so the EOD comes at the EOL at the latest. A milestone that was just given a date that has passed is closed in the same run. Closing a milestone by hand, before its EOL, is an EOD before the EOL: nothing is developed any more, and support goes on until the EOL.
- Only the titles of a generation count (`7.2.x`): `Planning: 8.0.x`, `3.x` and `7.2.1` are left alone, and so are the milestones that are closed.

## Inputs

| Input | Required | What it is |
|---|---|---|
| `repository` | yes | `owner/repo`, the OSS repository or the commercial one (its name ends with `-commercial`). |
| `project` | no | The project in the API, the name of the OSS repository by default. |
| `api-url` | no | The Spring projects API, `https://api.spring.io`. |
| `main` | no | The generation that main is now, `7.3.x`. Empty: the `Branch: main` lines are left as they are. |
| `dry-run` | no | `true` writes nothing: the notices (**Generation milestone**) say what would be done. |
| `token` | yes | A token that writes the milestones of both repositories (**Issues: Read and write**). |

## Outputs

`changes`: what was done (or would be), as JSON, a list of `{ repository, title, action }`, where the action is `created`, `due-set`, `closed`, `branch-main-set` or `branch-main-removed`.

## Trying it

`npm ci`, then `npm test`: the tests need no network.
