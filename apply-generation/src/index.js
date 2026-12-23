import fs from "node:fs";
import path from "node:path";
import * as core from "@actions/core";
import { git, gitTry, requireIdentity } from "./git.js";
import { execute, isMain, TitledError } from "./run.js";
import { rewriteWhatsNew } from "./whats-new.js";

export const DEFAULT_APPLY_FILE = "create-generation/apply.json";
export const DEFAULT_PLAN_FILE = "create-generation/plan.json";

// The branches of the OSS repository are worked on in this namespace, and the ones of the
// commercial repository in the other: no OSS branch is ever the commercial branch of the same
// name (main is a branch of both). They start as the branches of the remotes, fetched. Nothing
// of a branch of the clone is changed, and nothing is pushed here.
export const OSS_NAMESPACE = "refs/generation/oss";
export const COMMERCIAL_NAMESPACE = "refs/generation/commercial";
const ossRef = (branch) => `${OSS_NAMESPACE}/${branch}`;
const commercialRef = (branch) => `${COMMERCIAL_NAMESPACE}/${branch}`;

const VERSION_LINE = /^version=([^\r\n]*)/m;
const PROPERTIES = "gradle.properties";

const bumpMessage = (version) => `Next Development Version (${version})`;
const whatsNewMessage = (majorMinor) => `Update What's New to ${majorMinor}`;
// A merge into an embargoed branch is public once the branch is: it names no embargoed branch.
const mergeMessage = "Merge branch 'main' into main";

class Work {
  constructor(directory) {
    this.directory = directory;
  }

  git(...args) {
    return git(this.directory, ...args);
  }

  checkout(ref) {
    this.git("checkout", "--quiet", "--detach", ref);
  }

  head() {
    return this.git("rev-parse", "HEAD");
  }

  /** Records the work on a branch: the ref of its namespace is where HEAD is. */
  save(ref) {
    this.git("update-ref", ref, "HEAD");
  }

  isAncestor(ancestor, descendant) {
    return (
      gitTry(
        this.directory,
        "merge-base",
        "--is-ancestor",
        ancestor,
        descendant,
      ).code === 0
    );
  }

  /** Commits a file of the working tree on its own, signed off, as set-version does. */
  commitFile(file, message) {
    this.git("add", "--", file);
    this.git(
      "-c",
      "commit.gpgsign=false",
      "commit",
      "--quiet",
      "--signoff",
      "--message",
      message,
      "--",
      file,
    );
    return this.head();
  }

  /** Sets the version of gradle.properties, in a commit of its own. Only the line version=... changes. */
  bump(version) {
    const full = path.join(this.directory, PROPERTIES);
    const text = fs.readFileSync(full, "utf8");
    const current = VERSION_LINE.exec(text);
    if (!current) {
      throw new Error(`${PROPERTIES} has no line version=...`);
    }
    if (current[1] === version) {
      throw new Error(`${PROPERTIES} has the version ${version} already`);
    }
    fs.writeFileSync(
      full,
      text.replace(VERSION_LINE, () => `version=${version}`),
    );
    return {
      from: current[1],
      commit: this.commitFile(PROPERTIES, bumpMessage(version)),
    };
  }

  /**
   * Merges a branch into the one that is checked out. It is a fast forward if it can be one, and
   * else a merge commit, with the version of gradle.properties of `source`: a merge never decides a
   * version. Any other file that both sides changed is a conflict, with the merge undone. If the
   * branch is in the history already, nothing is merged.
   *
   * It returns { outcome: "fast-forward" | "merged", commit } or { outcome: "up-to-date" }, and
   * throws a TitledError for a conflict.
   */
  merge(source, message) {
    if (this.isAncestor(source, "HEAD")) {
      return { outcome: "up-to-date" };
    }
    const target = this.head();
    if (this.isAncestor("HEAD", source)) {
      this.git("merge", "--ff-only", "--quiet", source);
      return { outcome: "fast-forward", commit: this.head() };
    }
    const merging = gitTry(
      this.directory,
      "merge",
      "--no-commit",
      "--no-ff",
      "--quiet",
      source,
    );
    const mergeHead = gitTry(
      this.directory,
      "rev-parse",
      "--verify",
      "--quiet",
      "MERGE_HEAD",
    );
    if (mergeHead.code !== 0) {
      throw new Error(
        `Merging ${source} into ${target} failed: ${merging.stderr || merging.stdout}`,
      );
    }
    if (
      gitTry(this.directory, "cat-file", "-e", `${source}:${PROPERTIES}`)
        .code === 0
    ) {
      this.git("checkout", source, "--", PROPERTIES);
    }
    const unresolved = this.git("diff", "--name-only", "--diff-filter=U")
      .split("\n")
      .filter(Boolean);
    if (unresolved.length > 0) {
      this.git("merge", "--abort");
      throw new TitledError(
        "Merge conflict",
        `Merging ${source} into the branch at ${target} conflicts in ${unresolved.join(", ")}`,
      );
    }
    this.git(
      "-c",
      "commit.gpgsign=false",
      "commit",
      "--quiet",
      "--signoff",
      "--message",
      message,
    );
    return { outcome: "merged", commit: this.head() };
  }
}

/**
 * Makes a new generation, locally, from the plan. The OSS branch is done first, from the OSS
 * remote alone, and then the embargoed ones, which read the finished OSS main:
 *
 * 1. The branches of the generation start where the branches they are made from are, before
 *    anything is changed: <generation> at OSS main, and the frozen and active branches of
 *    it at the embargoed main ones.
 * 2. OSS main gets the version commit (the next version), and, if the plan has a file, the
 *    What's New commit.
 * 3. embargoed/frozen/main merges OSS main (the version of main stays on top), and then
 *    embargoed/active/main merges embargoed/frozen/main. A fast forward is used if there is one.
 *
 * It does not stop at a merge that conflicts: that is a problem, which the result has, and what
 * does not depend on it is done all the same, so that a dry run says everything that is wrong.
 * What was not done because of one is in `skipped`.
 *
 * It returns what was done, for the summary and for the push: the branches (with their refs, and
 * where they were before), the version commit, What's New, the merges, the commits that were
 * created for OSS (each with its kind and file) and for the commercial repository, and the problems.
 */
export function applyGeneration({
  directory,
  plan,
  commercialRemote = "origin",
  ossRemote = "oss",
}) {
  const result = {
    generation: plan.generation ?? "",
    branches: [],
    bump: undefined,
    whatsNew: { file: plan.whatsNew?.file ?? "", action: "none" },
    merges: [],
    skipped: [],
    created: { oss: [], commercial: [] },
    problems: [],
  };
  if (!plan.generation || !plan.branches) {
    result.skipped.push(
      "Nothing is made: the plan has no generation (the version of main could not be read)",
    );
    return result;
  }
  const work = new Work(directory);
  requireIdentity(directory);
  if (git(directory, "status", "--porcelain")) {
    throw new Error(
      `The working tree of ${path.resolve(directory)} is not clean, and the generation needs a clean one`,
    );
  }
  const ossMain = `refs/remotes/${ossRemote}/main`;
  const remoteOf = (name) => `refs/remotes/${commercialRemote}/${name}`;
  const has = (ref) =>
    gitTry(directory, "cat-file", "-e", `${ref}^{commit}`).code === 0;
  const start = (repository, branch, ref, from, created) => {
    git(directory, "update-ref", ref, from);
    result.branches.push({
      repository,
      branch,
      ref,
      before: created ? "" : git(directory, "rev-parse", ref),
      created,
    });
  };
  const [generationBranch, frozenBranch, activeBranch] = plan.branches;
  const frozenMain = frozenBranch.from;
  const activeMain = activeBranch.from;

  // 1. the branches start where they are made from
  if (!has(ossMain)) {
    result.problems.push("OSS has no branch main: nothing is made");
    return result;
  }
  start("oss", "main", ossRef("main"), ossMain, false);
  start(
    "oss",
    generationBranch.branch,
    ossRef(generationBranch.branch),
    ossMain,
    true,
  );
  const commercialFrom = [];
  for (const main of [frozenMain, activeMain]) {
    if (has(remoteOf(main))) {
      start("commercial", main, commercialRef(main), remoteOf(main), false);
      commercialFrom.push(main);
    }
  }
  for (const b of [frozenBranch, activeBranch]) {
    if (commercialFrom.includes(b.from)) {
      start(
        "commercial",
        b.branch,
        commercialRef(b.branch),
        commercialRef(b.from),
        true,
      );
    } else {
      result.skipped.push(`${b.branch} is not made: ${b.from} does not exist`);
    }
  }
  for (const b of result.branches) {
    const planned = plan.branches.find((p) => p.branch === b.branch);
    b.exists = Boolean(planned?.exists) && b.created;
  }

  // 2. OSS main: the version, and What's New
  work.checkout(ossRef("main"));
  try {
    const bump = work.bump(plan.next);
    result.bump = { branch: "main", ...bump, to: plan.next };
    result.created.oss.push({
      commit: bump.commit,
      kind: "version",
      file: PROPERTIES,
    });
  } catch (error) {
    result.problems.push(`The version of main: ${error.message}`);
  }
  if (plan.whatsNew?.action === "update") {
    try {
      const full = path.join(directory, plan.whatsNew.file);
      const rewritten = rewriteWhatsNew(
        fs.readFileSync(full, "utf8"),
        plan.nextMajorMinor,
      );
      if (rewritten.changed) {
        fs.writeFileSync(full, rewritten.text);
        const commit = work.commitFile(
          plan.whatsNew.file,
          whatsNewMessage(plan.nextMajorMinor),
        );
        result.whatsNew = {
          file: plan.whatsNew.file,
          action: "updated",
          from: rewritten.from,
          to: plan.nextMajorMinor,
          commit,
        };
        result.created.oss.push({
          commit,
          kind: "whats-new",
          file: plan.whatsNew.file,
        });
      } else {
        result.whatsNew.action = "current";
      }
    } catch (error) {
      result.problems.push(
        `What's New ${plan.whatsNew.file}: ${error.message}`,
      );
    }
  } else if (plan.whatsNew?.action === "current") {
    result.whatsNew.action = "current";
  }
  work.save(ossRef("main"));

  // 3. the merges into the embargoed branches
  const mergeInto = (name, source) => {
    work.checkout(commercialRef(name));
    try {
      const merged = work.merge(source, mergeMessage);
      result.merges.push({ target: name, source, ...merged });
      if (merged.commit) {
        result.created.commercial.push(merged.commit);
      }
      work.save(commercialRef(name));
      return true;
    } catch (error) {
      if (!error.title) {
        throw error;
      }
      result.problems.push(
        `${error.message}: merge it by hand, and run it again`,
      );
      result.merges.push({
        target: name,
        source,
        outcome: "conflict",
      });
      return false;
    }
  };
  let frozenMerged = false;
  if (commercialFrom.includes(frozenMain)) {
    frozenMerged = mergeInto(frozenMain, ossRef("main"));
  }
  if (commercialFrom.includes(activeMain)) {
    if (commercialFrom.includes(frozenMain) && !frozenMerged) {
      result.skipped.push(
        `${activeMain} is not merged: ${frozenMain} did not merge, and it is merged into ${activeMain}`,
      );
    } else {
      mergeInto(activeMain, commercialRef(frozenMain));
    }
  }

  const after = (b) => git(directory, "rev-parse", b.ref);
  for (const b of result.branches) {
    b.after = after(b);
    b.changed = b.after !== b.before;
  }
  return result;
}

export async function main() {
  const planFile =
    core.getInput("plan-file") ||
    path.join(process.env.RUNNER_TEMP ?? process.cwd(), DEFAULT_PLAN_FILE);
  const applyFile =
    core.getInput("apply-file") ||
    path.join(process.env.RUNNER_TEMP ?? process.cwd(), DEFAULT_APPLY_FILE);
  const dryRun = core.getInput("dry-run").trim().toLowerCase() === "true";
  const plan = JSON.parse(fs.readFileSync(planFile, "utf8"));
  if (plan.problems?.length > 0 && !dryRun) {
    throw new Error(`The plan ${planFile} has problems: nothing is applied`);
  }
  const result = applyGeneration({
    directory: core.getInput("path") || ".",
    plan,
    commercialRemote: core.getInput("commercial-remote") || "origin",
    ossRemote: core.getInput("oss-remote") || "oss",
  });
  fs.mkdirSync(path.dirname(applyFile), { recursive: true });
  fs.writeFileSync(applyFile, `${JSON.stringify(result, null, 2)}\n`);
  core.setOutput("apply-file", applyFile);
  core.setOutput("problems", String(result.problems.length > 0));
  if (result.bump) {
    core.info(`main: ${result.bump.from} to ${result.bump.to}`);
  }
  core.info(`What's New: ${result.whatsNew.action}`);
  for (const m of result.merges) {
    core.info(`${m.source} into ${m.target}: ${m.outcome}`);
  }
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
