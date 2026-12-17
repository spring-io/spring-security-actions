# create-dependabot-pull-request

Commits `.github/dependabot.yml` (and `.github/specs/dependabot.spec.yml`) to the branch `update-dependabot` and opens a pull request for it, when the files changed. The update-dependabot workflow uses it after rendering the spec.

## What it does

- It does nothing if the files did not change (new files count as a change).
- It commits as `github-actions[bot]`, force-pushes `update-dependabot`, and opens a pull request labeled `type: task` and `in: build`. A pull request that is open already is left alone, with its branch updated.
- The text of the pull request is in [`body-add-spec.md`](body-add-spec.md) (the spec was just started) and [`body-update.md`](body-update.md).

## Inputs

| Input | Default | Description |
|---|---|---|
| `spec-created` | `false` | `true` when the spec was just started as a copy of `dependabot.yml`: the pull request then explains the spec. |
| `token` | `github.token` | The token that pushes the branch and opens the pull request. |

## Secrets and permissions

`contents: write` and `pull-requests: write`.

## Using it

```yaml
- uses: spring-io/spring-security-actions/create-dependabot-pull-request@v1
  with:
    spec-created: ${{ steps.bootstrap.outputs.created }}
```
