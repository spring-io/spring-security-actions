import fs from "node:fs";
import path from "node:path";
import * as core from "@actions/core";
import { git, gitTry } from "./git.js";
import { call, createOctokit, parseRepository } from "./octokit.js";
import { execute, isMain, TitledError } from "./run.js";
import { deriveVersions } from "./versions.js";
import { repositoryPath, rewriteWhatsNew } from "./whats-new.js";

export const DEFAULT_PLAN_FILE = "create-generation/plan.json";

const VERSION_LINE = /^version=([^\r\n]*)/m;

/** The milestones of a repository, all of them (open and closed). */
export function listMilestones(octokit, repository) {
  const { owner, repo } = parseRepository(repository);
  return call(
    `Reading the milestones of ${repository}`,
    octokit.paginate(octokit.rest.issues.listMilestones, {
      owner,
      repo,
      state: "all",
      per_page: 100,
    }),
  );
}

/** Whether a ref names a commit. */
const exists = (directory, ref) =>
  gitTry(directory, "cat-file", "-e", `${ref}^{commit}`).code === 0;

/**
 * Makes the OSS repository a remote of the clone of the commercial repository, and fetches its
 * branches, as refs/remotes/<remote>/<branch>. They are only read here. The credentials are the
 * ones that the checkout of the commercial repository stored, for the same host.
 */
export function addOssRemote({ directory, remote, url }) {
  const known = gitTry(directory, "remote", "get-url", remote);
  if (known.code === 0 && known.stdout !== url) {
    throw new Error(
      `The remote ${remote} is ${known.stdout} already, and not ${url}`,
    );
  }
  if (known.code !== 0) {
    git(directory, "remote", "add", remote, url);
  }
  git(
    directory,
    "fetch",
    "--quiet",
    "--no-tags",
    remote,
    `+refs/heads/*:refs/remotes/${remote}/*`,
  );
}

/** What a milestone of a repository is, from its list: { title, found, state, url }. */
const milestoneOf = (milestones, title) => {
  const found = milestones.find((m) => m.title === title);
  return {
    title,
    found: Boolean(found),
    ...(found && { state: found.state, url: found.html_url ?? "" }),
  };
};

/**
 * Plans a new generation, and changes nothing but the remote of the OSS repository that it
 * fetches. From the version of main in OSS (7.2.0-SNAPSHOT) it says what is made: the
 * generation branch (7.2.x) in OSS, its frozen and active embargoed branches in the commercial
 * repository, the next version of main (7.3.0-SNAPSHOT), the empty What's New, and the
 * milestones (7.3.0-M1 and 7.3.0-M2), and it collects every reason that stops it, and does not
 * stop at the first:
 *
 * - the version of main is not <major>.<minor>.<patch>[-SNAPSHOT], or the next version is wrong,
 * - a branch of the generation exists already (7.2.x in OSS or in the commercial repository,
 *   or an embargoed one), and the embargoed main branches that they are made from do not,
 * - What's New is given and it is not a file of main with a title that ends with a version.
 *
 * A milestone that exists is used as it is, and the milestone that the issues are copied from
 * (7.2.0, in the commercial repository) may be missing: the copy is then left out.
 */
export async function planGeneration(
  {
    directory,
    hostRepository,
    ossRepository,
    ossUrl,
    nextVersion = "",
    whatsNewFile = "",
    commercialRemote = "origin",
    ossRemote = "oss",
  },
  { listMilestones: readMilestones },
) {
  if (!hostRepository.endsWith("-commercial")) {
    throw new TitledError(
      "Not a commercial repository",
      `The generation is made from the commercial repository of a project (its name ends with -commercial), and ${hostRepository} does not: the OSS repository is that name without -commercial, and they would be one and the same. Nothing was done.`,
    );
  }
  if (ossRepository === hostRepository) {
    throw new TitledError(
      "Not a commercial repository",
      `The OSS repository ${ossRepository} is the repository that runs the workflow. Nothing was done.`,
    );
  }
  addOssRemote({ directory, remote: ossRemote, url: ossUrl });

  const ossMain = `refs/remotes/${ossRemote}/main`;
  const problems = [];
  const plan = {
    ossRepository,
    commercialRepository: hostRepository,
    problems,
  };

  // the version of main
  let current;
  if (!exists(directory, ossMain)) {
    problems.push(`${ossRepository} has no branch main`);
  } else {
    const shown = gitTry(directory, "show", `${ossMain}:gradle.properties`);
    current =
      shown.code === 0 ? VERSION_LINE.exec(shown.stdout)?.[1] : undefined;
    if (current === undefined) {
      problems.push(
        `main of ${ossRepository} has no line version= in gradle.properties`,
      );
    }
  }
  if (current === undefined) {
    return plan;
  }
  const derived = deriveVersions(current, nextVersion);
  problems.push(...derived.problems);
  if (derived.generation === undefined) {
    return plan;
  }
  const { problems: ignored, ...values } = derived;
  Object.assign(plan, values);

  // the branches: the new ones must not exist, the ones they are made from must
  const generation = derived.generation;
  const frozenMain = "embargoed/frozen/main";
  const activeMain = "embargoed/active/main";
  const branch = (repository, name, from) => {
    const remote = repository === "oss" ? ossRemote : commercialRemote;
    return {
      repository,
      branch: name,
      from,
      exists: exists(directory, `refs/remotes/${remote}/${name}`),
    };
  };
  plan.branches = [
    branch("oss", generation, "main"),
    branch("commercial", `embargoed/frozen/${generation}`, frozenMain),
    branch("commercial", `embargoed/active/${generation}`, activeMain),
  ];
  for (const b of plan.branches) {
    if (b.exists) {
      problems.push(
        `${b.branch} exists already in ${b.repository === "oss" ? ossRepository : hostRepository}`,
      );
    }
  }
  // the generation branch is not made in the commercial repository, but is not to be there
  plan.commercialGenerationExists = exists(
    directory,
    `refs/remotes/${commercialRemote}/${generation}`,
  );
  if (plan.commercialGenerationExists) {
    problems.push(`${generation} exists already in ${hostRepository}`);
  }
  for (const name of [frozenMain, activeMain]) {
    if (!exists(directory, `refs/remotes/${commercialRemote}/${name}`)) {
      problems.push(
        `${hostRepository} has no branch ${name}, which the new ${name.replace("main", generation)} is made from`,
      );
    }
  }

  // What's New
  plan.whatsNew = { file: "", action: "none" };
  if (whatsNewFile) {
    const file = repositoryPath(whatsNewFile);
    plan.whatsNew = { file: whatsNewFile, action: "none" };
    if (file === undefined) {
      problems.push(
        `What's New ${whatsNewFile} is not a path in the repository (it is relative, and has no ..)`,
      );
    } else {
      plan.whatsNew.file = file;
      const shown = gitTry(directory, "show", `${ossMain}:${file}`);
      if (shown.code !== 0) {
        problems.push(
          `What's New ${file} is not a file of main of ${ossRepository}`,
        );
      } else {
        try {
          const result = rewriteWhatsNew(shown.stdout, derived.nextMajorMinor);
          plan.whatsNew.action = result.changed ? "update" : "current";
          plan.whatsNew.from = result.from;
        } catch (error) {
          problems.push(`What's New ${file}: ${error.message}`);
        }
      }
    }
  }

  // the milestones: what exists is used as it is
  const ossMilestones = await readMilestones(ossRepository);
  const commercialMilestones = await readMilestones(hostRepository);
  plan.milestones = {
    source: {
      repository: hostRepository,
      ...milestoneOf(commercialMilestones, derived.oldVersion),
    },
    oss: { frozen: milestoneOf(ossMilestones, derived.frozenMilestone) },
    commercial: {
      frozen: milestoneOf(commercialMilestones, derived.frozenMilestone),
      active: milestoneOf(commercialMilestones, derived.activeMilestone),
    },
  };
  return plan;
}

export async function main() {
  const planFile =
    core.getInput("plan-file") ||
    path.join(process.env.RUNNER_TEMP ?? process.cwd(), DEFAULT_PLAN_FILE);
  const dryRun = core.getInput("dry-run").trim().toLowerCase() === "true";
  const hostRepository =
    core.getInput("host-repository") || process.env.GITHUB_REPOSITORY || "";
  const ossRepository = core.getInput("oss-repository", { required: true });
  const serverUrl = (
    process.env.GITHUB_SERVER_URL || "https://github.com"
  ).replace(/\/$/, "");
  const octokit = createOctokit({ token: core.getInput("token") });
  const plan = await planGeneration(
    {
      directory: core.getInput("path") || ".",
      hostRepository,
      ossRepository,
      ossUrl: core.getInput("oss-url") || `${serverUrl}/${ossRepository}.git`,
      nextVersion: core.getInput("next-version").trim(),
      whatsNewFile: core.getInput("whats-new-file").trim(),
    },
    { listMilestones: (repository) => listMilestones(octokit, repository) },
  );
  fs.mkdirSync(path.dirname(planFile), { recursive: true });
  fs.writeFileSync(planFile, `${JSON.stringify(plan, null, 2)}\n`);
  core.setOutput("plan-file", planFile);
  core.setOutput("generation", plan.generation ?? "");
  core.setOutput("next-version", plan.next ?? "");
  core.setOutput("next-generation", plan.nextGeneration ?? "");
  core.setOutput("old-version", plan.oldVersion ?? "");
  core.setOutput("frozen-milestone", plan.frozenMilestone ?? "");
  core.setOutput("active-milestone", plan.activeMilestone ?? "");
  core.setOutput("copy-source", String(plan.milestones?.source.found ?? false));
  core.setOutput("problems", String(plan.problems.length > 0));
  if (plan.generation) {
    core.info(
      `${plan.version} of main: the generation ${plan.generation}, and main to ${plan.next}`,
    );
  }
  for (const problem of plan.problems) {
    core.error(problem, { title: "Generation" });
  }
  if (plan.problems.length > 0 && !dryRun) {
    throw new TitledError(
      "Generation stopped",
      `Nothing was done:\n- ${plan.problems.join("\n- ")}`,
    );
  }
}

if (isMain(import.meta.url)) {
  execute(main);
}
