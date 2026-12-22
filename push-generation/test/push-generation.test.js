import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { pushGeneration } from "../src/index.js";
import {
  commitFile,
  createFixture,
  fetchOss,
  git,
  WHATS_NEW,
} from "./support/generation-fixture.js";

const OSS = "refs/generation/oss";
const COMMERCIAL = "refs/generation/commercial";

/**
 * What apply-generation leaves, made by hand: the work refs of the branches, and its record.
 * OSS main gets a version commit and a What's New commit; the generation branches are at the
 * commits they are made from; the embargoed main branches merge OSS main.
 */
function makeApply(fixture, { leak = "", exists = [] } = {}) {
  const { work } = fixture;
  fetchOss(fixture);
  const ossMain = git(work, "rev-parse", "refs/remotes/oss/main");
  const branches = [];
  const record = (repository, branch, ref, before, created = false) => {
    branches.push({
      repository,
      branch,
      ref,
      before,
      created,
      exists: exists.includes(branch),
    });
  };
  git(work, "checkout", "-q", "--detach", ossMain);
  git(work, "update-ref", `${OSS}/7.2.x`, ossMain);
  fs.writeFileSync(
    path.join(work, "gradle.properties"),
    "org.gradle.jvmargs=-Xmx2g\nversion=7.3.0-SNAPSHOT\n",
  );
  git(
    work,
    "commit",
    "-q",
    "-a",
    "-m",
    "Next Development Version (7.3.0-SNAPSHOT)",
  );
  const version = git(work, "rev-parse", "HEAD");
  fs.writeFileSync(
    path.join(work, WHATS_NEW),
    "[[new]]\n= What's New in 7.3\n",
  );
  git(
    work,
    "commit",
    "-q",
    "-a",
    "-m",
    leak === "message"
      ? "Update embargoed What's New"
      : "Update What's New to 7.3",
  );
  const whatsNew = git(work, "rev-parse", "HEAD");
  if (leak === "file") {
    commitFile(work, "extra.txt", "x\n", "Update What's New to 7.3 again");
  }
  git(work, "update-ref", `${OSS}/main`, "HEAD");
  const created = {
    oss: [
      { commit: version, kind: "version", file: "gradle.properties" },
      { commit: whatsNew, kind: "whats-new", file: WHATS_NEW },
      ...(leak === "file"
        ? [
            {
              commit: git(work, "rev-parse", "HEAD"),
              kind: "whats-new",
              file: WHATS_NEW,
            },
          ]
        : []),
    ],
    commercial: [],
  };
  record("oss", "main", `${OSS}/main`, ossMain);
  record("oss", "7.2.x", `${OSS}/7.2.x`, "", true);
  for (const name of ["embargoed/frozen", "embargoed/active"]) {
    const main = `${name}/main`;
    const before = git(work, "rev-parse", `origin/${main}`);
    git(work, "update-ref", `${COMMERCIAL}/${name}/7.2.x`, before);
    git(work, "checkout", "-q", "--detach", before);
    git(
      work,
      "merge",
      "-q",
      "--no-edit",
      "-m",
      "Merge branch 'main' into main",
      `${OSS}/main`,
    );
    git(work, "update-ref", `${COMMERCIAL}/${main}`, "HEAD");
    record("commercial", main, `${COMMERCIAL}/${main}`, before);
    record(
      "commercial",
      `${name}/7.2.x`,
      `${COMMERCIAL}/${name}/7.2.x`,
      "",
      true,
    );
  }
  if (leak === "commercial") {
    // OSS main is made to point at a commit that only the commercial repository has
    git(
      work,
      "update-ref",
      `${OSS}/main`,
      `${COMMERCIAL}/embargoed/frozen/main`,
    );
  }
  for (const b of branches) {
    b.after = git(work, "rev-parse", b.ref);
    b.changed = b.after !== b.before;
  }
  git(work, "checkout", "-q", "--detach", ossMain);
  return { branches, created, problems: [] };
}

const refOf = (repository, branch) =>
  git(repository, "rev-parse", `refs/heads/${branch}`);
const has = (repository, branch) => {
  try {
    refOf(repository, branch);
    return true;
  } catch {
    return false;
  }
};

describe("push-generation", () => {
  it("checks without pushing anything", () => {
    const fixture = createFixture();
    const apply = makeApply(fixture);
    const result = pushGeneration({
      directory: fixture.work,
      apply,
      mode: "check",
    });
    expect(result.problems).toEqual([]);
    expect(result.leakCheck.commits).toBe(2);
    expect(result.oss.branches.map((b) => b.branch)).toEqual(["main", "7.2.x"]);
    expect(result.commercial.branches.map((b) => b.branch)).toEqual([
      "embargoed/frozen/main",
      "embargoed/frozen/7.2.x",
      "embargoed/active/main",
      "embargoed/active/7.2.x",
    ]);
    expect(result.oss.pushed).toBe(false);
    expect(has(fixture.oss, "7.2.x")).toBe(false);
    expect(has(fixture.commercial, "embargoed/frozen/7.2.x")).toBe(false);
  });

  it("pushes OSS and then the commercial repository, each in one push, with no commercial commit in OSS", () => {
    const fixture = createFixture();
    const apply = makeApply(fixture);
    const result = pushGeneration({
      directory: fixture.work,
      apply,
      mode: "push",
    });
    expect(result.oss.pushed).toBe(true);
    expect(result.commercial.pushed).toBe(true);
    expect(refOf(fixture.oss, "7.2.x")).toBe(apply.branches[1].after);
    expect(refOf(fixture.oss, "main")).toBe(apply.branches[0].after);
    expect(refOf(fixture.commercial, "embargoed/frozen/7.2.x")).toBeTruthy();
    expect(refOf(fixture.commercial, "embargoed/active/main")).toBe(
      git(fixture.work, "rev-parse", `${COMMERCIAL}/embargoed/active/main`),
    );
    // nothing of the embargoed branches is in OSS
    expect(git(fixture.oss, "log", "--format=%s", "main")).not.toContain(
      "Embargoed",
    );
    expect(has(fixture.oss, "embargoed/frozen/main")).toBe(false);
    // the commercial main is not touched
    expect(git(fixture.commercial, "log", "--format=%s", "main")).toBe(
      "Commercial main",
    );
  });

  describe("the tripwire", () => {
    it("reports a commit that only the commercial repository has", () => {
      const fixture = createFixture();
      const apply = makeApply(fixture, { leak: "commercial" });
      const result = pushGeneration({
        directory: fixture.work,
        apply,
        mode: "check",
      });
      expect(result.problems.join("\n")).toContain(
        "is in the commercial repository",
      );
      expect(result.problems.join("\n")).toContain("was not made by this run");
    });

    it("reports embargoed in the message of a commit", () => {
      const fixture = createFixture();
      const apply = makeApply(fixture, { leak: "message" });
      const result = pushGeneration({
        directory: fixture.work,
        apply,
        mode: "check",
      });
      expect(result.problems).toEqual([
        expect.stringContaining("has embargoed in its message"),
      ]);
    });

    it("reports a commit that changes another file than the one of its kind", () => {
      const fixture = createFixture();
      const apply = makeApply(fixture, { leak: "file" });
      const result = pushGeneration({
        directory: fixture.work,
        apply,
        mode: "check",
      });
      expect(result.problems).toEqual([
        expect.stringContaining(
          "changes extra.txt, and a commit of its kind changes only",
        ),
      ]);
    });

    it("pushes nothing in the mode push if it finds a problem", () => {
      const fixture = createFixture();
      const apply = makeApply(fixture, { leak: "commercial" });
      expect(() =>
        pushGeneration({ directory: fixture.work, apply, mode: "push" }),
      ).toThrow("Nothing was pushed");
      expect(has(fixture.oss, "7.2.x")).toBe(false);
      expect(has(fixture.commercial, "embargoed/frozen/7.2.x")).toBe(false);
    });
  });

  describe("a push that would be refused", () => {
    it("is a problem of the check, and pushes nothing in the mode push", () => {
      const fixture = createFixture();
      const apply = makeApply(fixture);
      // somebody pushed to OSS main in the meantime
      git(fixture.seed, "switch", "-q", "main");
      commitFile(fixture.seed, "late.txt", "x\n", "A late commit");
      git(fixture.seed, "push", "-q", "oss", "main");
      const checked = pushGeneration({
        directory: fixture.work,
        apply,
        mode: "check",
      });
      expect(checked.problems).toEqual([
        expect.stringContaining("Pushing the OSS branches would be refused"),
      ]);
      expect(() =>
        pushGeneration({ directory: fixture.work, apply, mode: "push" }),
      ).toThrow("The OSS branches were refused, and nothing was pushed");
      expect(has(fixture.commercial, "embargoed/frozen/7.2.x")).toBe(false);
      expect(has(fixture.oss, "7.2.x")).toBe(false);
    });

    it("says what is left to push by hand if the commercial repository refuses after OSS", () => {
      const fixture = createFixture();
      const apply = makeApply(fixture);
      git(fixture.seed, "switch", "-q", "embargoed/frozen/main");
      commitFile(fixture.seed, "late.txt", "x\n", "A late embargoed commit");
      git(fixture.seed, "push", "-q", "commercial", "embargoed/frozen/main");
      expect(() =>
        pushGeneration({ directory: fixture.work, apply, mode: "push" }),
      ).toThrow(
        "The OSS branches were pushed, and the commercial ones were refused",
      );
      expect(has(fixture.oss, "7.2.x")).toBe(true);
      expect(has(fixture.commercial, "embargoed/frozen/7.2.x")).toBe(false);
    });
  });

  it("leaves out a branch that exists already, which the plan reported", () => {
    const fixture = createFixture({ branches: [["oss", "7.2.x"]] });
    const apply = makeApply(fixture, { exists: ["7.2.x"] });
    const result = pushGeneration({
      directory: fixture.work,
      apply,
      mode: "check",
    });
    expect(result.oss.branches.map((b) => b.branch)).toEqual(["main"]);
    expect(result.problems).toEqual([]);
  });

  it("refuses to push if the generation has problems", () => {
    const fixture = createFixture();
    const apply = makeApply(fixture);
    apply.problems.push("A merge conflicts");
    expect(() =>
      pushGeneration({ directory: fixture.work, apply, mode: "push" }),
    ).toThrow("A merge conflicts");
  });

  it("rejects a mode that is not check or push", () => {
    expect(() =>
      pushGeneration({ directory: ".", apply: {}, mode: "now" }),
    ).toThrow("check or push");
  });
});
