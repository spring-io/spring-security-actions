# spring-security-actions

GitHub Actions of the Spring Security projects. Every action is in a directory of its own, with its own `README.md` that documents its inputs, outputs and secrets.

Use one with `uses: spring-io/spring-security-actions/<action>@<ref>`.

## The actions of the release automation

They are written in JavaScript (Node 24), and every one of them is **self contained**: it has its own `package.json` and lock file, its own sources in `src/`, its own tests in `test/` (with the fake of GitHub and the fixtures that they need), and its own `dist/`, the bundle that GitHub runs. Nothing is shared between them, so one can be changed, updated and used without the others. Each one can be run locally too: see its README.

| Action | What it does |
|---|---|
| [`align-milestone`](align-milestone/README.md) | Sets the due date of the milestone of a hotfix to the commercial general availability of its release train. |
| [`apply-commercial-license`](apply-commercial-license/README.md) | Changes a repository to the commercial license, for a hotfix: the headers (one year) and `etc/checkstyle/header.txt` of a project that has the license in each file, `LICENSE`, `NOTICE` and the license of the POM. |
| [`apply-freeze`](apply-freeze/README.md) | Makes the merges and the version commits of a code freeze, locally, in the order that keeps commercial code out of OSS. |
| [`apply-generation`](apply-generation/README.md) | Makes a new generation locally: its branches, the version commit and the What's New commit on OSS `main`, and the merges forward into the embargoed `main` branches. |
| [`backup-branches`](backup-branches/README.md) | Backs up branches that are going to be deleted, in a clone with only those branches, with the commands to restore them. |
| [`check-not-ready`](check-not-ready/README.md) | Fails if the release train has the release as ready already. |
| [`check-oss-support`](check-oss-support/README.md) | Fails if the generation of a version has reached its EOD (end of development) by a date, as the milestone of the generation (`7.0.x`) says: closed, or its EOL (end of life, the due date) before the date. |
| [`compare-branches`](compare-branches/README.md) | Whether a branch has changes that another branch lacks: a hotfix is only built for an active embargoed branch that differs from the frozen one. |
| [`close-milestones`](close-milestones/README.md) | Closes the milestone of each release of a code freeze, and of the trackers of the fixes of the active branch. It never deletes one. |
| [`compute-release-version`](compute-release-version/README.md) | The release version of a snapshot version, and its due date, from the milestones of a repository. |
| [`compute-tag-versions`](compute-tag-versions/README.md) | The release version and the snapshot version of a tag. |
| [`copy-milestone-issues`](copy-milestone-issues/README.md) | Copies the issues and the pull requests of a milestone to another repository, as issues, and comments on each original with the link to its copy. |
| [`create-dependabot-pull-request`](create-dependabot-pull-request/README.md) | Commits `.github/dependabot.yml` (and its spec) to the branch `update-dependabot` and opens a pull request for it, when the files changed. |
| [`delete-branches`](delete-branches/README.md) | Deletes branches of a repository, all at once or none (`git push --atomic --delete`). |
| [`ensure-cve-issues`](ensure-cve-issues/README.md) | A closed issue for every CVE fix of a push, in the milestones that it ships in (the hotfix and the next release). It makes the ones that are missing. |
| [`ensure-dependency-issues`](ensure-dependency-issues/README.md) | An issue for every dependency update, in a milestone. It makes the ones that are missing. |
| [`ensure-milestone`](ensure-milestone/README.md) | Creates a milestone in a repository if it has none of that title, with no due date. |
| [`dispatch-post-publish`](dispatch-post-publish/README.md) | Asks the commercial repository to run Post Publish for the release train of a tag that was pushed, by dispatching the event `post-publish` to it. |
| [`export-merges`](export-merges/README.md) | Exports the branches that `merge-tag` made, in a clone of their own with a README, to look at in a dry run (it has no remote and no command that pushes). |
| [`freeze-summary`](freeze-summary/README.md) | Writes the summary of a code freeze. |
| [`generation-summary`](generation-summary/README.md) | Writes the summary of the creation of a generation, and fails if it has problems. |
| [`git-identity`](git-identity/README.md) | Sets who commits: `github-actions[bot]` by default. |
| [`join-train`](join-train/README.md) | Joins a release to the release train, by running the workflow Release Train - Join of the project on the release branch. |
| [`list-branches`](list-branches/README.md) | The OSS and the commercial (long-term support) branches of a Spring project, from the milestones of its generations and the Spring projects API, and the check of an override. |
| [`load-train`](load-train/README.md) | Reads the release train of a date. |
| [`map-train-versions`](map-train-versions/README.md) | Which versions of a version catalog the release train asks to change, and to what. |
| [`merge-release`](merge-release/README.md) | Merges the release into the branch of its hotfix. |
| [`merge-tag`](merge-tag/README.md) | Merges the tags of a release train that were made public, each into its branch, oldest first, and then forward through the newer branches, locally, keeping the versions of every branch. |
| [`name-repositories`](name-repositories/README.md) | The project and its OSS repository, from the commercial repository. |
| [`ensure-milestones`](ensure-milestones/README.md) | Makes and closes the milestones of a project from the version of `gradle.properties` after a code freeze has bumped it (the release before is done, the next release and the trackers of the fixes of the active branch are made), with a dry run. |
| [`plan-freeze`](plan-freeze/README.md) | Plans a code freeze: the next versions, the releases to mark ready, and everything that stops it. |
| [`plan-generation`](plan-generation/README.md) | Plans a new generation: the branches, the next version of `main`, What's New and the milestones, and everything that stops it. |
| [`plan-post-publish`](plan-post-publish/README.md) | Plans what happens after releases are made public: for a tag, or for every version of a release train, its kind, whether its issues are copied, the merges of its tag (or, in a dry run before the tag exists, of its release branch) and the branches to delete. |
| [`plan-release-branches`](plan-release-branches/README.md) | What the push of an embargoed branch builds. |
| [`push-branches`](push-branches/README.md) | Pushes branches at once or none, and summarizes them. |
| [`push-freeze`](push-freeze/README.md) | Checks that no commercial code goes to OSS, and pushes the branches of a code freeze, atomically and without force. |
| [`push-generation`](push-generation/README.md) | Checks that no commercial code goes to OSS, and pushes the branches of a new generation, atomically and without force, OSS first. |
| [`push-merges`](push-merges/README.md) | Checks that no commercial code goes to OSS, and pushes the branches that a tag was merged into, OSS first, atomically and without force. |
| [`ready-train`](ready-train/README.md) | Runs the workflow Release Train - Ready of the project on each release branch of a code freeze, and waits for it. |
| [`set-version`](set-version/README.md) | Sets the version of `gradle.properties`, in a commit of its own. |
| [`start-branch`](start-branch/README.md) | Starts (or resets) a branch at a commit or a branch. |
| [`sync-generations`](sync-generations/README.md) | Keeps the milestones of the generations (`7.2.x`) in step with their support: fills in the due date from the API, closes the ones that are past due, and moves the line `Branch: main`. |
| [`sync-milestone`](sync-milestone/README.md) | Keeps the milestones of a release in step with its release train: joins and leaves the train when a due date or a `Release Train:` line changes. |
| [`update-versions`](update-versions/README.md) | Changes the versions of a version catalog, with one commit for each. |

## The workflows of the release automation

[`release-branches.yml`](.github/workflows/release-branches.yml) is a reusable workflow that builds `release/<version>` and the snapshot branches on a push to an embargoed branch, with the actions above and nothing else (every step is an action). [docs/release-branches.md](docs/release-branches.md) is the guide: what it builds, how to call it, the secret and the tokens it needs, and what to do when it fails.

[`post-publish.yml`](.github/workflows/post-publish.yml) is a reusable workflow for what follows once the releases of a release train are public: in one run in the commercial repository, it copies the issues of their milestones to OSS, merges all their tags (each into its branch, oldest first, and then forward once), pushes once to each repository, and deletes the branches that were built for the releases. A tag that is pushed asks for it through [`publish-tag.yml`](.github/workflows/publish-tag.yml), which also calls [`release-announcements-publish.yml`](.github/workflows/release-announcements-publish.yml) to deploy the docs, publish the release notes and update the learn page for the tag. It can be run by hand, with a dry run (which uses the release branches for tags that do not exist yet, says which are missing, and attaches the merged branches to the run). [docs/post-publish.md](docs/post-publish.md) is the guide: the callers, the token, and what to do when it fails.

[`ensure-cve-issues.yml`](.github/workflows/ensure-cve-issues.yml) is a reusable workflow for a push to an active branch: it makes a closed issue for every `Fixes CVE-ID` that the push has, in the milestones that it ships in (the hotfix and the next release). [docs/cve-issues.md](docs/cve-issues.md) is the guide, with the caller.

[`update-dependabot.yml`](.github/workflows/update-dependabot.yml) is a reusable workflow that keeps `.github/dependabot.yml` in step with the supported branches of a project: it runs `spring-io/github-actions/update-dependabot` and opens a pull request when the file changes (a project with no `dependabot.yml` has its run cancelled, not failed). A project calls it from a scheduled workflow on its default branch.

[`code-freeze.yml`](.github/workflows/code-freeze.yml) is a reusable workflow for the code freeze of a project: it moves every branch to its next development version, merges forward, marks the releases ready and pushes, with a dry run that is on by default. [docs/code-freeze.md](docs/code-freeze.md) is the guide, with the caller (on the default branch of the commercial repository), and the guarantee that nothing commercial reaches OSS.

[`create-generation.yml`](.github/workflows/create-generation.yml) is a reusable workflow for a new generation of a project (`7.2.x`), run by hand in December and in June: it makes the generation branch and the embargoed ones, moves `main` to the next version, makes What's New an empty section, merges forward, and makes and closes the milestones, with a dry run that is on by default that lists every problem at once. [docs/create-generation.md](docs/create-generation.md) is the guide, with the caller.

[`sync-milestone.yml`](.github/workflows/sync-milestone.yml) is a reusable workflow that runs when a milestone is edited, in the OSS repository or in the commercial one: the release joins the release train of the due date of its milestone (and leaves the one it was in), and the milestones of the commercial repository follow. [docs/milestones.md](docs/milestones.md) is the guide, with the two callers.

The workflows of the CI and of the announcement of a release were moved here from `spring-security-release-tools`, with the same inputs and secrets. They are reusable workflows, and their steps use the actions of this repository with `$/`:

- [`ci-build.yml`](.github/workflows/ci-build.yml) builds the project with the action `build` and keeps the local repository of the build as an artifact.
- [`ci-deploy-artifacts.yml`](.github/workflows/ci-deploy-artifacts.yml) takes that local repository and makes sure that its artifacts are in Artifactory (`ensure-artifacts`).
- [`ci-deploy-schema.yml`](.github/workflows/ci-deploy-schema.yml) runs the Gradle task `deploySchema`.
- [`release-announcements-stage.yml`](.github/workflows/release-announcements-stage.yml) is run when a release is staged: it checks the support window of the version and publishes its release notes (`publish-release-notes`).
- [`release-announcements-publish.yml`](.github/workflows/release-announcements-publish.yml) is run when a release is public: it runs the workflow `deploy-docs.yml` of the project on `docs-build`, publishes the release notes of the tag as the GitHub release and updates the learn page. It is called by [`publish-tag.yml`](.github/workflows/publish-tag.yml) for a tag that is pushed, and can be run by hand for a version.

## Working on an action

```shell
cd <action>
npm ci
npm test            # no network and no token
npm run build       # formats, and bundles src/ into dist/: commit both
```

`dist/` is committed, because GitHub runs it with no `npm install`, and CI fails if it is not the build of `src/`. Dependabot updates the dependencies of every action, and the actions that these use.

## Releasing a change of an action

The workflows of this repository call its actions with `$/` (the repository and the commit that is running, with no checkout), so the actions of a workflow are always those of the commit that the workflow is called at. A change of an action reaches the callers in two steps: merge the change, and tag the commit of the merge. Callers of the workflow then pin the tag's commit. CI checks that the workflows use `$/` and not a pin of this repository. `$/` needs a runner of version 2.336.0 or newer, and it is not available on GitHub Enterprise Server.
