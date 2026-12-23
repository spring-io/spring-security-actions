import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** Runs git in a directory, and returns what it printed without the last newline. */
export function git(directory, ...args) {
  return execFileSync("git", args, {
    cwd: directory,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).replace(/\n$/, "");
}

function identify(directory) {
  git(directory, "config", "user.name", "Alice");
  git(directory, "config", "user.email", "alice@example.com");
  git(directory, "config", "commit.gpgsign", "false");
}

/** Writes a file and commits it, in a working copy. Returns the commit. */
export function commitFile(directory, file, content, message) {
  fs.mkdirSync(path.dirname(path.join(directory, file)), { recursive: true });
  fs.writeFileSync(path.join(directory, file), content);
  git(directory, "add", "-A");
  git(directory, "commit", "-q", "-m", message);
  return git(directory, "rev-parse", "HEAD");
}

export const WHATS_NEW = "docs/modules/ROOT/pages/whats-new.adoc";
export const WHATS_NEW_TEXT =
  "[[new]]\n= What's New in Spring Security 7.2\n\n== Authentication\n\n* Something new\n";

/**
 * Two bare repositories, as a project has them, and a clone of the commercial one, as the
 * workflow has it checked out (its remote is origin, with all the branches):
 *
 * the OSS repository, `oss.git`:
 *   7.1.x (7.1.1-SNAPSHOT) <- main (7.2.0-SNAPSHOT, with a What's New of 7.2)
 *
 * the commercial repository, `commercial.git`, which has none of the OSS branches except an
 * unrelated `main`:
 *   embargoed/frozen/main   OSS main and an embargoed fix (a secret file)
 *   embargoed/active/main   the frozen branch and one more embargoed fix
 *
 * `work` is the clone of the commercial repository; the OSS remote is not in it.
 *
 * Options: `version` (of OSS main), `whatsNew` (the text of What's New, or false for none),
 * `branches` (more branches to make, as [repository, name]).
 */
export function createFixture({
  version = "7.2.0-SNAPSHOT",
  whatsNew = WHATS_NEW_TEXT,
  branches = [],
} = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gen-")));
  const oss = path.join(root, "oss.git");
  const commercial = path.join(root, "commercial.git");
  const seed = path.join(root, "seed");
  const work = path.join(root, "work");
  git(root, "init", "-q", "--bare", "-b", "main", oss);
  git(root, "init", "-q", "--bare", "-b", "main", commercial);
  fs.mkdirSync(seed);
  git(seed, "init", "-q", "-b", "7.1.x");
  identify(seed);
  git(seed, "remote", "add", "oss", oss);
  git(seed, "remote", "add", "commercial", commercial);

  const setVersion = (v, message = `Set the version to ${v}`) =>
    commitFile(
      seed,
      "gradle.properties",
      `org.gradle.jvmargs=-Xmx2g\nversion=${v}\n`,
      message,
    );
  commitFile(seed, "README.txt", "A project\n", "Initial commit");
  setVersion("7.1.1-SNAPSHOT");
  git(seed, "switch", "-q", "-c", "main", "7.1.x");
  setVersion(version);
  if (whatsNew !== false) {
    commitFile(seed, WHATS_NEW, whatsNew, "Add What's New");
  }
  git(seed, "push", "-q", "oss", "7.1.x", "main");

  // the embargoed branches
  git(seed, "switch", "-q", "-c", "embargoed/frozen/main", "main");
  commitFile(seed, "embargoed/fix-1.txt", "secret\n", "Embargoed fix 1");
  git(
    seed,
    "switch",
    "-q",
    "-c",
    "embargoed/active/main",
    "embargoed/frozen/main",
  );
  commitFile(seed, "embargoed/fix-2.txt", "secret\n", "Embargoed fix 2");
  // an unrelated main of the commercial repository
  git(seed, "switch", "-q", "--orphan", "commercial-main");
  git(seed, "rm", "-rf", "-q", "--ignore-unmatch", ".");
  git(seed, "clean", "-fdxq");
  commitFile(seed, "COMMERCIAL.txt", "only commercial\n", "Commercial main");
  git(
    seed,
    "push",
    "-q",
    "commercial",
    "embargoed/frozen/main",
    "embargoed/active/main",
    "commercial-main:main",
  );

  for (const [repository, name] of branches) {
    git(seed, "push", "-q", repository, `main:refs/heads/${name}`);
  }
  git(root, "clone", "-q", commercial, work);
  identify(work);
  return { root, oss, commercial, work, seed };
}

/** Makes the OSS repository a remote of `work`, with its branches fetched, as plan-generation does. */
export function fetchOss(fixture) {
  git(fixture.work, "remote", "add", "oss", fixture.oss);
  git(
    fixture.work,
    "fetch",
    "-q",
    "--no-tags",
    "oss",
    "+refs/heads/*:refs/remotes/oss/*",
  );
}

/** Fetches the branches of the commercial repository again, after a test changed them. */
export function refetch(fixture) {
  git(fixture.work, "fetch", "-q", "--prune", "origin");
}

/** The plan of the generation of the fixture, as plan-generation writes it. */
export function basicPlan({
  whatsNew = { file: "", action: "none" },
  next,
} = {}) {
  const nextVersion = next ?? "7.3.0-SNAPSHOT";
  return {
    ossRepository: "spring-projects/spring-security",
    commercialRepository: "spring-projects/spring-security-commercial",
    version: "7.2.0-SNAPSHOT",
    oldVersion: "7.2.0",
    generation: "7.2.x",
    next: nextVersion,
    nextMajorMinor: nextVersion.replace(/^(\d+\.\d+).*/, "$1"),
    frozenMilestone: "7.3.0-M1",
    activeMilestone: "7.3.0-M2",
    branches: [
      { repository: "oss", branch: "7.2.x", from: "main", exists: false },
      {
        repository: "commercial",
        branch: "embargoed/frozen/7.2.x",
        from: "embargoed/frozen/main",
        exists: false,
      },
      {
        repository: "commercial",
        branch: "embargoed/active/7.2.x",
        from: "embargoed/active/main",
        exists: false,
      },
    ],
    commercialGenerationExists: false,
    whatsNew,
    problems: [],
  };
}
