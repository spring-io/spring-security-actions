import * as core from "@actions/core";
import { createOctokit, parseRepository } from "./octokit.js";
import { execute, isMain } from "./run.js";
import { rebuildReleases } from "./rebuild.js";
import {
  parseVersions,
  repositoriesOf,
  syncAll,
  syncMilestone,
  totalsOf,
} from "./sync.js";
import { addSummary } from "./summary.js";

/**
 * The `changes` of the event of GitHub, from the input: JSON, or nothing for a run by hand.
 * `null` and `{}` are no changes.
 */
export function parseChanges(text) {
  if (!text || !text.trim()) {
    return undefined;
  }
  let changes;
  try {
    changes = JSON.parse(text);
  } catch (error) {
    throw new Error(`The input changes is not JSON: ${error.message}`);
  }
  return changes && Object.keys(changes).length > 0 ? changes : undefined;
}

/**
 * Whether the edit that started the run was made by the user of the token: the handler
 * writes the milestones with that token, and its own edits must not start it again.
 */
export async function isOwnEdit(octokit, sender) {
  if (!sender) {
    return false;
  }
  try {
    const { data } = await octokit.rest.users.getAuthenticated();
    return data.login.toLowerCase() === sender.toLowerCase();
  } catch {
    // a token that cannot say who it is: the edit is taken as made by a person
    return false;
  }
}

/**
 * What to do with an edit: it is the handler's own if the user of the token made it, and is
 * left alone, unless that user means it: a description that starts with ! says so
 * (`override`), and the handler takes the ! out before it does anything.
 */
export async function verdictOf(octokit, { repository, milestone, sender }) {
  if (!(await isOwnEdit(octokit, sender))) {
    return { skip: false, override: false };
  }
  const { owner, repo } = parseRepository(repository);
  const milestones = await octokit.paginate(
    octokit.rest.issues.listMilestones,
    { owner, repo, state: "all", per_page: 100 },
  );
  const found = milestones.find((m) => m.title === milestone);
  const override = Boolean(found?.description?.startsWith("!"));
  return { skip: !override, override };
}

/**
 * Every ERROR that a run wrote into a milestone fails it, so that we are notified: the run
 * does everything else first, and says each of them here. A dry run only says them.
 */
export function failOnErrors(errors, { dryRun = false } = {}) {
  if (errors.length === 0 || dryRun) {
    return;
  }
  throw new Error(
    `${errors.length} ${errors.length === 1 ? "error" : "errors"} written to the milestones:\n${errors
      .map(
        (e) =>
          `- ${e.repository} ${e.title}: ${e.text.replace(/^ERROR: /, "")}`,
      )
      .join("\n")}`,
  );
}

/** The dependencies of a run that check the support timeline: the API, and the clock. */
const supportOf = () => ({
  fetch: globalThis.fetch,
  supportApiUrl: core.getInput("support-api-url") || undefined,
});

const plural = (n, word) =>
  `${n} ${n === 1 ? word : word.replace(/ch$/, "che") + "s"}`;

/**
 * The summary of a run over all the milestones, as markdown: what each one did (or would do),
 * and the totals.
 */
export function renderAll({
  repository,
  dryRun,
  results,
  totals,
  rebuilds = [],
  notes = [],
  errors = [],
}) {
  const lines = [
    `# Sync of all the milestones of ${repository}${dryRun ? "     DRY RUN: nothing was written or run" : ""}`,
    "",
  ];
  for (const { repository: where, title, actions } of results) {
    lines.push(`## ${where} ${title}`, "");
    lines.push(
      ...(actions.length > 0
        ? actions.map((a) => `- ${a}`)
        : ["- nothing to change"]),
      "",
    );
  }
  if (rebuilds.length > 0) {
    lines.push("## Rebuilds of the release branches", "");
    lines.push(
      ...rebuilds.map(
        (r) =>
          `- ${r.branch} (${r.release}): ${r.result}${r.reason ? `, ${r.reason}` : ""}`,
      ),
      "",
    );
  }
  if (notes.length > 0) {
    lines.push(...notes.map((n) => `- ${n}`), "");
  }
  if (errors.length > 0) {
    lines.push("## Errors", "");
    lines.push(
      ...errors.map(
        (e) =>
          `- **${e.repository} ${e.title}**: ${e.text.replace(/^ERROR: /, "")}`,
      ),
      "",
    );
  }
  const verb = dryRun ? "would" : "did";
  lines.push(
    `**Totals:** ${plural(totals.milestones, "milestone")} looked at. ${plural(totals.descriptions, "description")} ${verb} change, ${plural(totals.dueDates, "due date")}, ${plural(totals.leaves, "release")} ${verb} leave a train${rebuilds.length > 0 ? `, ${plural(rebuilds.filter((r) => ["rebuilt", "would rebuild"].includes(r.result)).length, "branch")} ${dryRun ? "would be" : "were"} rebuilt` : ""}.`,
    "",
  );
  return lines.join("\n");
}

const TRAIN_NAME = /^\d{4}\.\d{2}\.\d{2}$/;

async function mainAll(octokit, repository) {
  const dryRun = core.getInput("dry-run") === "true";
  const { oss } = repositoriesOf(repository);
  const train = core.getInput("release-train");
  if (train && !TRAIN_NAME.test(train)) {
    throw new Error(
      `The input release-train is the branch of a train, 2026.11.19, and not "${train}"`,
    );
  }
  if (!train && core.getInput("milestones")) {
    throw new Error("The input milestones needs the input release-train");
  }
  const project = core.getInput("project") || oss.split("/")[1];
  const trainRepository =
    core.getInput("release-train-repository") || "spring-io/release-train";
  const dispatch = core.getInput("dispatch") !== "false";
  const { results, only } = await syncAll(
    {
      repository,
      project,
      trainRepository,
      dispatch,
      dryRun,
      train,
      versions: parseVersions(core.getInput("milestones")),
    },
    { octokit, log: (line) => core.info(line), ...supportOf() },
  );
  // all the releases are built again, as the nightly run does: the trains may have new dependencies
  // (`dispatch` false runs nothing). A release that is moved into a train builds its own only.
  // A branch has the dependency updates of the train that it was built against, which is why a
  // release in another train is built again, and that run joins it.
  const { results: rebuilds } = !dispatch
    ? { results: [] }
    : await rebuildReleases(
        {
          repositories: repositoriesOf(repository),
          project,
          trainRepository,
          dryRun,
          ...(train && { only }),
        },
        { octokit, log: (line) => core.info(line) },
      );
  // The release workflow wrote the lines of the milestones that it built. Whatever joined is
  // written now: the hotfixes got their due date at the start, and have their line now.
  const notes = [];
  if (train && dispatch) {
    if (dryRun) {
      notes.push(
        "The Release Train lines of the releases and their hotfixes are written after the rebuild, in the same run",
      );
    } else {
      for (const result of results) {
        const { actions, events, errors } = await syncMilestone(
          {
            repository: result.repository,
            milestone: result.title,
            project,
            trainRepository,
            dispatch,
            rebuild: false,
          },
          { octokit, log: (line) => core.info(line), ...supportOf() },
        );
        result.actions.push(...actions);
        result.events.push(...events);
        result.errors = errors;
      }
    }
  }
  core.setOutput("skipped", "false");
  core.setOutput(
    "changed",
    String(
      results.some((r) => r.events.length > 0) ||
        rebuilds.some((r) => r.result === "rebuilt"),
    ),
  );
  addSummary(
    renderAll({
      repository,
      dryRun,
      results,
      totals: totalsOf(results),
      rebuilds,
      notes,
      errors: allErrors(results),
    }),
  );
  const failed = rebuilds.filter((r) => r.result === "failed");
  if (failed.length > 0) {
    throw new Error(
      `The release workflow failed on ${failed.length} ${failed.length === 1 ? "branch" : "branches"}: ${failed.map((r) => `${r.branch} (${r.reason})`).join("; ")}`,
    );
  }
  failOnErrors(allErrors(results), { dryRun });
}

/** The errors of all the milestones of a run, each once. */
function allErrors(results) {
  const seen = new Set();
  return results
    .flatMap((r) => r.errors ?? [])
    .filter((e) => {
      const key = `${e.repository}|${e.title}|${e.text}`;
      return seen.has(key) ? false : seen.add(key);
    });
}

/**
 * Only whether the edit is to be left alone, for a job that runs before the one that does the
 * work: it needs no place in the queue of that one, and writes nothing (the ! stays).
 */
async function mainCheck(octokit, repository) {
  const title = core.getInput("milestone");
  if (!title) {
    core.setOutput("skipped", "false");
    return;
  }
  const verdict = await verdictOf(octokit, {
    repository,
    milestone: title,
    sender: core.getInput("sender"),
  });
  core.setOutput("skipped", String(verdict.skip));
  if (verdict.skip) {
    core.info(
      `${core.getInput("sender")} made the edit of ${title}, and is the user of the token: it is the edit of this handler, so it is left alone (a description that starts with ! asks for it)`,
    );
    addSummary(
      `Skipped: the edit of ${title} was made by the user of the token\n`,
    );
  }
}

export async function main() {
  const repository = core.getInput("repository", { required: true });
  const octokit = createOctokit({ token: core.getInput("token") });
  const title = core.getInput("milestone");
  if (core.getInput("check-only") === "true") {
    return mainCheck(octokit, repository);
  }
  if (
    title &&
    (core.getInput("release-train") || core.getInput("milestones"))
  ) {
    throw new Error(
      "The inputs release-train and milestones are for a run with no milestone: it moves the current releases into a train",
    );
  }
  // no milestone is all of them
  if (!title) {
    return mainAll(octokit, repository);
  }
  const verdict = await verdictOf(octokit, {
    repository,
    milestone: title,
    sender: core.getInput("sender"),
  });
  if (verdict.skip) {
    core.info(
      `${core.getInput("sender")} made the edit of ${title}, and is the user of the token: it is the edit of this handler, so it is left alone (a description that starts with ! asks for it)`,
    );
    core.setOutput("skipped", "true");
    addSummary(
      `Skipped: the edit of ${title} was made by the user of the token\n`,
    );
    return;
  }
  const { oss } = repositoriesOf(repository);
  const { actions, errors } = await syncMilestone(
    {
      repository,
      milestone: title,
      changes: parseChanges(core.getInput("changes")),
      project: core.getInput("project") || oss.split("/")[1],
      trainRepository:
        core.getInput("release-train-repository") || "spring-io/release-train",
      dispatch: core.getInput("dispatch") !== "false",
      joinFailed: core.getInput("join-failed") === "true",
      fromTrain: core.getInput("from-train") === "true",
      hotfixNoChanges: { true: true, false: false }[
        core.getInput("hotfix-no-changes")
      ],
      override: verdict.override,
      dryRun: core.getInput("dry-run") === "true",
    },
    { octokit, log: (line) => core.info(line), ...supportOf() },
  );
  core.setOutput("skipped", "false");
  core.setOutput("changed", String(actions.length > 0));
  addSummary(
    `## Milestone ${title} of ${repository}\n\n${
      actions.length > 0
        ? actions.map((a) => `- ${a}`).join("\n")
        : "Nothing to change"
    }\n${
      errors.length > 0
        ? `\n### Errors\n\n${errors.map((e) => `- ${e.repository} ${e.title}: ${e.text.replace(/^ERROR: /, "")}`).join("\n")}\n`
        : ""
    }`,
  );
  failOnErrors(errors, { dryRun: core.getInput("dry-run") === "true" });
}

if (isMain(import.meta.url)) {
  execute(main);
}
