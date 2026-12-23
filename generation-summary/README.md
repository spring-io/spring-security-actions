# generation-summary

Writes the summary of the creation of a generation, as markdown, to the summary of the step: the versions, What's New, the branches, the merges, the push, the milestones and the issues that were copied, and every problem. A dry run says so, and what would be done.

Every part is optional, as the run may have stopped before it. **It fails the step if there are problems** and the job has not failed already: a dry run goes on after a problem, to say all of them, and ends here.

## Inputs

| Input | Default | Description |
|---|---|---|
| `dry-run` | `false` | `true` for a dry run. |
| `job-status` | | The status of the job (`failure` says FAILED in the title). |
| `steps` | | `toJSON(steps)` of the job. The steps with the ids `milestone-oss-frozen`, `milestone-commercial-frozen`, `milestone-commercial-active`, `copy` and `close-commercial-frozen` say what was done to the milestones, from their outputs. |
| `plan-file`, `apply-file`, `push-file` | `create-generation/*.json` in `RUNNER_TEMP` | The files of the steps before it. |

## Trying it

`npm ci`, then `npm test`.
