import fs from "node:fs";
import path from "node:path";
import * as core from "@actions/core";
import { listGenerations } from "./generations.js";
import {
  branchExists,
  findMilestone,
  listMilestones,
  resolveRef,
  tagExists,
} from "./github.js";
import { call, createOctokit, parseRepository } from "./octokit.js";
import { TitledError, execute, isMain } from "./run.js";
import { addSummary, table } from "./summary.js";
import {
  DEFAULT_TRAIN_REPOSITORY,
  planTrain,
  summaryOf as trainSummaryOf,
} from "./train.js";

export const DEFAULT_PLAN_FILE = "post-publish/plan.json";

/**
 * The candidates for the branch of a tag, from the milestones of the generations (7.2.x) of the OSS and
 * the commercial repository: the OSS branches (7.0.x, 7.1.x, main) for an OSS release, and the commercial
 * (long-term support) generations for a long-term support one, whose branch is embargoed/lts/<branch>
 * (the `Branch:` line of its milestone, or its name). Oldest first.
 */
export function candidatesOf(kind, today, milestones) {
  const wanted = kind === "oss" ? "OSS" : "COMMERCIAL";
  return listGenerations(today, milestones)
    .filter((g) => g.type === wanted)
    .map((g) => ({
      generation: g.generation,
      branch: kind === "oss" ? g.branch : `embargoed/lts/${g.branch}`,
    }));
}

/**
 * The branch that a tag is merged into, and the branches that it is merged forward through: the
 * candidate of the generation of the tag (7.0.x), and every newer one. A generation that is no candidate
 * (it has no open milestone of that kind) is an error, and nothing guesses another branch for it.
 */
export function resolveChain({ generation, tag, repository }, candidates) {
  const index = candidates.findIndex((c) => c.generation === generation);
  if (index < 0) {
    throw new TitledError(
      "No branch for the tag",
      `${tag} is in the generation ${generation}, which has no open milestone ${generation} that says it is supported in ${repository} (${candidates.map((c) => c.generation).join(", ") || "none"}): nothing was changed`,
    );
  }
  return candidates.slice(index);
}

/**
 * Plans what happens after a release is made public, and changes nothing: it fails with
 * everything that stops it before any change is made.
 *
 * - The kind: oss if the OSS repository has the milestone of the tag, else hotfix if the
 *   version has a fourth number, else lts (commercial).
 * - The issues are copied only for oss, and only if the commercial repository has the milestone
 *   too (the milestones are never created). The other cases are skipped, and said.
 * - The branches to delete: release/<version> and the snapshot branch, which has
 *   -INTERNAL-SNAPSHOT for oss and -SNAPSHOT for the others.
 * - The merges (none for a hotfix, which never comes back into the branches of its generation):
 *   the tag has to exist, in OSS for oss and in the commercial repository for lts, and the
 *   chain of branches is worked out (each OSS one needs its frozen and active branch).
 * - A dry run before the tag exists: `ref`, a branch or a commit of the commercial repository,
 *   stands in for the tag (release/7.1.3 for 7.1.3). It is only for a dry run, and only while
 *   the tag does not exist: with the tag, the run fails, unless the ref is the tag itself,
 *   which is a plain dry run. The tag stays the name of the release for everything else.
 *
 * It returns { plan, notices }, the notices being what is to be logged: { level, title, message }.
 */
export async function plan(
  {
    releaseVersion,
    baseVersion,
    generation,
    hotfix,
    ossRepository,
    commercialRepository,
    project,
    ref: refInput = "",
    dryRun = false,
    today = new Date().toISOString().slice(0, 10),
  },
  { octokit },
) {
  const tag = releaseVersion;
  // the tag itself as the ref is no ref: it is a dry run with the tag
  const named = (refInput ?? "").trim().replace(/^refs\/tags\//, "");
  const ref = named === tag ? "" : named;
  if (ref && !dryRun) {
    throw new TitledError(
      "Ref only for a dry run",
      `The input ref (${ref}) stands in for a tag that does not exist yet, and only a dry run may use it: a real run merges the tag ${tag}. Nothing was changed.`,
    );
  }
  const oss = await findMilestone(octokit, ossRepository, tag);
  const commercial = await findMilestone(octokit, commercialRepository, tag);
  const kind = oss ? "oss" : hotfix ? "hotfix" : "lts";
  const notices = [];

  let copy = false;
  let copyReason;
  if (kind === "oss" && commercial) {
    copy = true;
    copyReason = `the milestone ${tag} exists in ${ossRepository} (#${oss.number}) and in ${commercialRepository} (#${commercial.number})`;
  } else if (kind === "oss") {
    copyReason = `${ossRepository} has the milestone ${tag} (#${oss.number}), and ${commercialRepository} has none, so there is nothing to copy`;
    notices.push({
      level: "warning",
      title: "No commercial milestone",
      message: `${copyReason}: the issues are not copied`,
    });
  } else if (commercial) {
    copyReason = `the milestone ${tag} is only in ${commercialRepository} (#${commercial.number}), so it is not an OSS release and its issues are not copied`;
    notices.push({
      level: "info",
      title: "Not an OSS release",
      message: `${copyReason}`,
    });
  } else {
    copyReason = `neither ${ossRepository} nor ${commercialRepository} has the milestone ${tag}`;
    notices.push({
      level: "warning",
      title: "No milestone",
      message: `${copyReason}: the issues are not copied`,
    });
  }

  const snapshotVersion = `${baseVersion}${kind === "oss" ? "-INTERNAL-SNAPSHOT" : "-SNAPSHOT"}`;
  const releaseBranch = `release/${releaseVersion}`;
  const snapshotBranch = `embargoed/${snapshotVersion}`;

  let merge = null;
  let resolvedRef = null;
  if (kind === "hotfix" && ref) {
    notices.push({
      level: "info",
      title: "Ref not used",
      message: `A hotfix is not merged, so the ref ${ref} is not used`,
    });
  }
  if (kind !== "hotfix") {
    const repository = kind === "oss" ? ossRepository : commercialRepository;
    const problems = [];
    const hasTag = await tagExists(octokit, repository, tag);
    if (ref) {
      if (hasTag) {
        throw new TitledError(
          "Tag exists",
          `${repository} already has the tag ${tag}, so the ref ${ref} stands in for nothing: leave ref empty to dry run with the tag, or give the tag itself (${tag}) as the ref. Nothing was changed.`,
        );
      }
      const sha = await resolveRef(octokit, commercialRepository, ref);
      if (!sha) {
        throw new TitledError(
          "Ref not found",
          `${commercialRepository} has no branch or commit "${ref}", and ${repository} has no tag ${tag}, so there is nothing to merge: nothing was changed`,
        );
      }
      resolvedRef = { name: ref, sha };
    } else if (!hasTag) {
      throw new TitledError(
        "Tag not found",
        `${repository} has no tag ${tag}, and no ref was given, so there is nothing to merge: nothing was changed. Push the tag, or do a dry run with the input ref (a branch or a commit of ${commercialRepository}, for example release/${tag}).`,
      );
    }
    const candidates = candidatesOf(kind, today, {
      oss: await listMilestones(octokit, ossRepository),
      commercial: await listMilestones(octokit, commercialRepository),
    });
    const chain = resolveChain(
      {
        generation,
        tag,
        repository: kind === "oss" ? ossRepository : commercialRepository,
      },
      candidates,
    );
    const branches = [];
    for (const candidate of chain) {
      const entry = {
        generation: candidate.generation,
        branch: candidate.branch,
      };
      if (kind === "oss") {
        entry.frozen = `embargoed/frozen/${candidate.branch}`;
        entry.active = `embargoed/active/${candidate.branch}`;
        for (const name of [entry.frozen, entry.active]) {
          if (!(await branchExists(octokit, commercialRepository, name))) {
            problems.push(`${commercialRepository} has no branch ${name}`);
          }
        }
        if (!(await branchExists(octokit, ossRepository, candidate.branch))) {
          problems.push(`${ossRepository} has no branch ${candidate.branch}`);
        }
      } else if (
        !(await branchExists(octokit, commercialRepository, candidate.branch))
      ) {
        problems.push(
          `${commercialRepository} has no branch ${candidate.branch}`,
        );
      }
      branches.push(entry);
    }
    if (problems.length > 0) {
      throw new TitledError(
        "Branches missing",
        `The merge of ${tag} needs branches that do not exist, and nothing was changed:\n- ${problems.join("\n- ")}`,
      );
    }
    merge = {
      kind,
      tagRepository: repository,
      ref: resolvedRef,
      branches,
    };
  }

  return {
    plan: {
      tag,
      releaseVersion,
      baseVersion,
      generation,
      hotfix,
      kind,
      ossRepository,
      commercialRepository,
      milestones: { oss: oss ?? null, commercial: commercial ?? null },
      copy,
      copyReason,
      snapshotVersion,
      releaseBranch,
      snapshotBranch,
      deleteBranches: [releaseBranch, snapshotBranch],
      ref: resolvedRef,
      merge,
    },
    notices,
  };
}

const KINDS = {
  oss: "OSS release",
  hotfix: "Hotfix",
  lts: "Long-term support release",
};

/** The summary of the plan, which is the head of the summary of the run. */
export function summaryOf(plan, dryRun) {
  const lines = [
    `### ${plan.tag}: Post Publish${dryRun ? " (dry run)" : ""}`,
    "",
    `${KINDS[plan.kind]}: ${plan.copyReason}.`,
    `Branches to delete: ${plan.deleteBranches.map((b) => `\`${b}\``).join(", ")}`,
  ];
  if (plan.ref) {
    lines.push(
      `Dry run before the tag: \`${plan.ref.name}\` (${plan.ref.sha.slice(0, 7)}) of ${plan.commercialRepository} stands in for the tag \`${plan.tag}\`, which does not exist yet.`,
    );
  }
  if (plan.merge) {
    const rows = plan.merge.branches.map((b) => [
      `\`${b.branch}\``,
      b.frozen ? `\`${b.frozen}\`, \`${b.active}\`` : "",
    ]);
    lines.push(
      "",
      plan.ref
        ? `The ref \`${plan.ref.name}\` is merged into \`${plan.merge.branches[0].branch}\`, and forward:`
        : `The tag \`${plan.tag}\` of ${plan.merge.tagRepository} is merged into \`${plan.merge.branches[0].branch}\`, and forward:`,
      "",
      table(["Branch", "Frozen and active"], rows),
    );
  } else {
    lines.push(
      "",
      "A hotfix is not merged: it never comes back into the branches of its generation.",
    );
  }
  return lines.join("\n");
}

const isTrue = (name) => core.getInput(name).trim().toLowerCase() === "true";

/** The plan of a train: every version of the project in it, as a plan of its own. */
async function mainTrain() {
  const dryRun = isTrue("dry-run");
  const octokit = createOctokit({ token: core.getInput("token") });
  const common = {
    ossRepository: core.getInput("oss-repository", { required: true }),
    commercialRepository: core.getInput("commercial-repository", {
      required: true,
    }),
    project: core.getInput("project", { required: true }),
  };
  const { plan: result, notices } = await planTrain(
    {
      ...common,
      version: core.getInput("version"),
      train: core.getInput("train"),
      releaseTrainRepository:
        core.getInput("release-train-repository") || DEFAULT_TRAIN_REPOSITORY,
      dryRun,
      processExisting: isTrue("process-existing"),
      serverUrl: (
        process.env.GITHUB_SERVER_URL || "https://github.com"
      ).replace(/\/+$/, ""),
    },
    { octokit },
    async ({ ref, ...versions }) =>
      plan(
        {
          ...versions,
          ...common,
          ref,
          dryRun,
        },
        { octokit },
      ),
  );
  for (const { level, title, message } of notices) {
    if (level === "warning") {
      core.warning(message, { title });
    } else if (level === "error") {
      core.error(message, { title });
    } else {
      core.info(message);
    }
  }
  const planFile =
    core.getInput("plan-file") ||
    path.join(process.env.RUNNER_TEMP ?? process.cwd(), DEFAULT_PLAN_FILE);
  fs.mkdirSync(path.dirname(planFile), { recursive: true });
  fs.writeFileSync(planFile, `${JSON.stringify(result, null, 2)}\n`);
  addSummary(trainSummaryOf(result));
  core.setOutput("plan-file", planFile);
  core.setOutput("train", result.train);
  core.setOutput("complete", String(result.complete));
  core.setOutput("proceed", String(result.proceed));
  core.setOutput("missing", result.missing.join("\n"));
  core.setOutput("merge", String(result.tags.some((t) => t.merge)));
  core.setOutput("delete-branches", result.deleteBranches.join("\n"));
  core.setOutput("copy-milestones", result.copyMilestones.join("\n"));
  core.setOutput("tags", JSON.stringify(result.tags.map((t) => t.tag)));
  core.info(
    `The train ${result.train} has ${result.versions.length} versions of ${result.project}, ${result.missing.length} missing`,
  );
}

export async function main() {
  if (core.getInput("version") || core.getInput("train")) {
    return mainTrain();
  }
  const dryRun = core.getInput("dry-run").trim().toLowerCase() === "true";
  const octokit = createOctokit({ token: core.getInput("token") });
  const { plan: result, notices } = await plan(
    {
      releaseVersion: core.getInput("release-version", { required: true }),
      baseVersion: core.getInput("base-version", { required: true }),
      generation: core.getInput("generation", { required: true }),
      hotfix: core.getInput("hotfix").trim().toLowerCase() === "true",
      ossRepository: core.getInput("oss-repository", { required: true }),
      commercialRepository: core.getInput("commercial-repository", {
        required: true,
      }),
      project: core.getInput("project", { required: true }),
      ref: core.getInput("ref"),
      dryRun,
    },
    { octokit },
  );
  for (const { level, title, message } of notices) {
    if (level === "warning") {
      core.warning(message, { title });
    } else {
      core.info(message);
    }
  }
  const planFile =
    core.getInput("plan-file") ||
    path.join(process.env.RUNNER_TEMP ?? process.cwd(), DEFAULT_PLAN_FILE);
  fs.mkdirSync(path.dirname(planFile), { recursive: true });
  fs.writeFileSync(planFile, `${JSON.stringify(result, null, 2)}\n`);
  addSummary(summaryOf(result, dryRun));
  core.setOutput("plan-file", planFile);
  core.setOutput("kind", result.kind);
  core.setOutput("copy", String(result.copy));
  core.setOutput("merge", result.merge ? result.merge.kind : "none");
  core.setOutput("snapshot-version", result.snapshotVersion);
  core.setOutput("delete-branches", result.deleteBranches.join("\n"));
  core.info(`${result.tag} is a ${KINDS[result.kind]}`);
}

if (isMain(import.meta.url)) {
  execute(main);
}
