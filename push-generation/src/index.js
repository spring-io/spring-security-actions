import fs from "node:fs";
import path from "node:path";
import * as core from "@actions/core";
import { git } from "./git.js";
import { execute, isMain, TitledError } from "./run.js";

export const DEFAULT_APPLY_FILE = "create-generation/apply.json";
export const DEFAULT_PUSH_FILE = "create-generation/push.json";

const lines = (text) => text.split("\n").filter(Boolean);

/**
 * The tripwire that nothing from the commercial repository reaches OSS. It does not trust how
 * the branches were made: it looks at what the push of each OSS branch would send, the commits
 * that the OSS remote does not have, and reports every one that is not
 *
 * - a commit that this run made (the apply step lists them, each with its kind and its file),
 * - absent from the commercial repository (a commit that its branches have and OSS does not),
 * - free of the word `embargoed` in its message (the name of an embargoed branch is private),
 * - a commit of one parent that changes the one file of its kind (gradle.properties for the
 *   version, the file of What's New) and nothing else.
 *
 * The generation branch has no new commit: it is at a commit of OSS main. It returns
 * { problems, commits }: what is wrong, and how many commits would be pushed.
 */
export function checkNothingCommercialInOss({
  directory,
  apply,
  commercialRemote = "origin",
  ossRemote = "oss",
}) {
  const problems = [];
  const created = new Map(apply.created.oss.map((c) => [c.commit, c]));
  // what only the commercial repository has: its remote branches and the branches of the clone
  const commercialOnly = new Set(
    lines(
      git(
        directory,
        "rev-list",
        `--remotes=${commercialRemote}`,
        "--branches",
        "--not",
        `--remotes=${ossRemote}`,
      ),
    ),
  );
  const pushed = new Set();
  for (const branch of apply.branches.filter((b) => b.repository === "oss")) {
    const commits = lines(
      git(directory, "rev-list", branch.ref, "--not", `--remotes=${ossRemote}`),
    );
    for (const commit of commits) {
      if (pushed.has(commit)) {
        continue;
      }
      pushed.add(commit);
      const subject = git(directory, "log", "-1", "--format=%s", commit);
      const describe = `${commit.slice(0, 7)} "${subject}" (to ${branch.branch})`;
      if (commercialOnly.has(commit)) {
        problems.push(`${describe} is in the commercial repository`);
      }
      const made = created.get(commit);
      if (!made) {
        problems.push(`${describe} was not made by this run`);
        continue;
      }
      if (
        /embargoed/i.test(git(directory, "log", "-1", "--format=%B", commit))
      ) {
        problems.push(`${describe} has embargoed in its message`);
      }
      const parents = git(directory, "log", "-1", "--format=%P", commit)
        .split(" ")
        .filter(Boolean);
      if (parents.length !== 1) {
        problems.push(`${describe} has ${parents.length} parents, not one`);
        continue;
      }
      const files = lines(
        git(
          directory,
          "diff-tree",
          "--no-commit-id",
          "--name-only",
          "-r",
          commit,
        ),
      );
      if (files.join(",") !== made.file) {
        problems.push(
          `${describe} changes ${files.join(", ") || "nothing"}, and a commit of its kind changes only ${made.file}`,
        );
      }
    }
  }
  return { problems, commits: pushed.size };
}

/**
 * The refspecs of a push: the branches of a repository whose work ref is new or moved, except
 * the ones that exist already (the plan reported them, and a push would be refused). Never a force.
 */
export function refspecsOf(apply, repository) {
  return apply.branches
    .filter((b) => b.repository === repository && b.changed && !b.exists)
    .map((b) => ({
      branch: b.branch,
      sha: b.after,
      refspec: `${b.ref}:refs/heads/${b.branch}`,
    }));
}

function push(directory, remote, refspecs, { dryRun }) {
  for (const { refspec } of refspecs) {
    if (refspec.startsWith("+")) {
      throw new Error(`${refspec} would be a forced push`);
    }
  }
  const args = ["push", "--atomic", "--porcelain"];
  if (dryRun) {
    args.push("--dry-run");
  }
  args.push(remote, ...refspecs.map((r) => r.refspec));
  return git(directory, ...args);
}

/**
 * Checks, and then pushes, the branches of a new generation:
 *
 * - `check`: the tripwire, and a push that is only tried (`--dry-run`) to both remotes, to see
 *   that it would be accepted. Nothing is pushed. The problems are in the result, and none is
 *   thrown: a dry run goes on to say everything that is wrong.
 * - `push`: the tripwire again, and then OSS, and then the commercial repository, each in one
 *   atomic push without force (a branch that is not a fast forward is refused, and none of that
 *   push is made). It fails, and pushes nothing, for any problem. If the commercial repository is
 *   refused after OSS, the error says what is left to push by hand.
 *
 * It returns what was done, for the summary.
 */
export function pushGeneration({
  directory,
  apply,
  mode,
  commercialRemote = "origin",
  ossRemote = "oss",
}) {
  if (!["check", "push"].includes(mode)) {
    throw new Error(`The mode is check or push, and not ${mode}`);
  }
  const result = {
    mode,
    oss: { remote: ossRemote, branches: [], pushed: false },
    commercial: { remote: commercialRemote, branches: [], pushed: false },
    leakCheck: { problems: [], commits: 0 },
    problems: [],
  };
  const fail = (title, message) => {
    const error = new TitledError(title, message);
    error.result = result;
    return error;
  };
  if (mode === "push" && apply.problems.length > 0) {
    throw fail(
      "Generation stopped",
      `Nothing was pushed. The generation has problems:\n- ${apply.problems.join("\n- ")}`,
    );
  }
  const leak = checkNothingCommercialInOss({
    directory,
    apply,
    commercialRemote,
    ossRemote,
  });
  result.leakCheck = leak;
  if (leak.problems.length > 0) {
    result.problems.push(
      ...leak.problems.map((p) => `Commercial code would reach OSS: ${p}`),
    );
    if (mode === "push") {
      throw fail(
        "Commercial code would reach OSS",
        `Nothing was pushed. The OSS branches have commits that must not go to OSS:\n- ${leak.problems.join("\n- ")}`,
      );
    }
  }
  const oss = refspecsOf(apply, "oss");
  const commercial = refspecsOf(apply, "commercial");
  result.oss.branches = oss.map(({ branch, sha }) => ({ branch, sha }));
  result.commercial.branches = commercial.map(({ branch, sha }) => ({
    branch,
    sha,
  }));
  const dryRun = mode === "check";
  const tries = [
    ["OSS", ossRemote, oss, result.oss],
    ["commercial", commercialRemote, commercial, result.commercial],
  ];
  for (const [name, remote, refspecs, summary] of tries) {
    if (refspecs.length === 0) {
      continue;
    }
    try {
      push(directory, remote, refspecs, { dryRun });
      summary.pushed = !dryRun;
    } catch (error) {
      if (dryRun) {
        result.problems.push(
          `Pushing the ${name} branches would be refused: ${error.message}`,
        );
        continue;
      }
      const left = commercial
        .map((r) => `${r.sha}:refs/heads/${r.branch}`)
        .join(" ");
      const message =
        name === "OSS"
          ? `The OSS branches were refused, and nothing was pushed: ${error.message}`
          : `The OSS branches were pushed, and the commercial ones were refused: ${error.message}\nTo finish it by hand, from a clone that has these commits: git push --atomic <the commercial repository> ${left}`;
      throw fail("Push refused", message);
    }
  }
  return result;
}

export async function main() {
  const applyFile =
    core.getInput("apply-file") ||
    path.join(process.env.RUNNER_TEMP ?? process.cwd(), DEFAULT_APPLY_FILE);
  const pushFile =
    core.getInput("push-file") ||
    path.join(process.env.RUNNER_TEMP ?? process.cwd(), DEFAULT_PUSH_FILE);
  const mode = core.getInput("mode", { required: true });
  const dryRun = core.getInput("dry-run").trim().toLowerCase() === "true";
  const apply = JSON.parse(fs.readFileSync(applyFile, "utf8"));
  const write = (result) => {
    fs.mkdirSync(path.dirname(pushFile), { recursive: true });
    fs.writeFileSync(pushFile, `${JSON.stringify(result, null, 2)}\n`);
    core.setOutput("push-file", pushFile);
  };
  let result;
  try {
    result = pushGeneration({
      directory: core.getInput("path") || ".",
      apply,
      mode,
      commercialRemote: core.getInput("commercial-remote") || "origin",
      ossRemote: core.getInput("oss-remote") || "oss",
    });
  } catch (error) {
    if (error.result) {
      write(error.result);
    }
    throw error;
  }
  write(result);
  core.setOutput("problems", String(result.problems.length > 0));
  core.info(
    `${mode === "check" ? "Would push" : "Pushed"} ${result.oss.branches.length} OSS and ${result.commercial.branches.length} commercial branches; the OSS branches have ${result.leakCheck.commits} new commits, none of them commercial`,
  );
  for (const problem of result.problems) {
    core.error(problem, { title: "Generation" });
  }
  if (result.problems.length > 0 && !dryRun) {
    throw new TitledError(
      "Generation stopped",
      `Nothing was pushed:\n- ${result.problems.join("\n- ")}`,
    );
  }
}

if (isMain(import.meta.url)) {
  execute(main);
}
