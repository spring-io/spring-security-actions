import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { applyGeneration } from "../src/index.js";
import {
  basicPlan,
  commitFile,
  createFixture,
  fetchOss,
  git,
  refetch,
  WHATS_NEW,
  WHATS_NEW_TEXT,
} from "./support/generation-fixture.js";

const OSS = "refs/generation/oss";
const COMMERCIAL = "refs/generation/commercial";
const withWhatsNew = {
  file: WHATS_NEW,
  action: "update",
  from: "7.2",
};

function setUp(options, plan = {}) {
  const fixture = createFixture(options);
  fetchOss(fixture);
  return { fixture, plan: basicPlan(plan) };
}

const apply = ({ fixture, plan }) =>
  applyGeneration({ directory: fixture.work, plan });
const show = (fixture, ref, file) =>
  `${git(fixture.work, "show", `${ref}:${file}`)}\n`;
const version = (fixture, ref) =>
  /^version=(.*)$/m.exec(show(fixture, ref, "gradle.properties"))[1];

describe("apply-generation", () => {
  it("starts the generation branches where the branches they are made from are, before the bump", async () => {
    const context = setUp({}, { whatsNew: withWhatsNew });
    const { fixture } = context;
    const ossMain = git(fixture.work, "rev-parse", "refs/remotes/oss/main");
    const frozen = git(
      fixture.work,
      "rev-parse",
      "origin/embargoed/frozen/main",
    );
    const active = git(
      fixture.work,
      "rev-parse",
      "origin/embargoed/active/main",
    );
    const result = apply(context);
    expect(result.problems).toEqual([]);
    expect(git(fixture.work, "rev-parse", `${OSS}/7.2.x`)).toBe(ossMain);
    expect(
      git(fixture.work, "rev-parse", `${COMMERCIAL}/embargoed/frozen/7.2.x`),
    ).toBe(frozen);
    expect(
      git(fixture.work, "rev-parse", `${COMMERCIAL}/embargoed/active/7.2.x`),
    ).toBe(active);
    expect(version(fixture, `${OSS}/7.2.x`)).toBe("7.2.0-SNAPSHOT");
    expect(version(fixture, `${COMMERCIAL}/embargoed/frozen/7.2.x`)).toBe(
      "7.2.0-SNAPSHOT",
    );
    expect(
      result.branches.filter((b) => b.created).map((b) => b.branch),
    ).toEqual(["7.2.x", "embargoed/frozen/7.2.x", "embargoed/active/7.2.x"]);
  });

  it("bumps main in a commit of its own that is signed off, and changes only the version", async () => {
    const context = setUp();
    const { fixture } = context;
    const result = apply(context);
    expect(version(fixture, `${OSS}/main`)).toBe("7.3.0-SNAPSHOT");
    expect(result.bump).toMatchObject({
      branch: "main",
      from: "7.2.0-SNAPSHOT",
      to: "7.3.0-SNAPSHOT",
    });
    const message = git(
      fixture.work,
      "log",
      "-1",
      "--format=%B",
      result.bump.commit,
    );
    expect(message).toContain("Next Development Version (7.3.0-SNAPSHOT)");
    expect(message).toContain("Signed-off-by: Alice <alice@example.com>");
    expect(
      git(
        fixture.work,
        "diff-tree",
        "--no-commit-id",
        "--name-only",
        "-r",
        result.bump.commit,
      ),
    ).toBe("gradle.properties");
    expect(show(fixture, `${OSS}/main`, "gradle.properties")).toContain(
      "org.gradle.jvmargs=-Xmx2g",
    );
  });

  it("empties What's New for the next version in a commit of its own", async () => {
    const context = setUp({}, { whatsNew: withWhatsNew });
    const { fixture } = context;
    const result = apply(context);
    expect(show(fixture, `${OSS}/main`, WHATS_NEW)).toBe(
      "[[new]]\n= What's New in Spring Security 7.3\n",
    );
    expect(result.whatsNew).toMatchObject({
      action: "updated",
      from: "7.2",
      to: "7.3",
    });
    expect(
      git(fixture.work, "log", "-1", "--format=%s", result.whatsNew.commit),
    ).toBe("Update What's New to 7.3");
    expect(
      git(
        fixture.work,
        "diff-tree",
        "--no-commit-id",
        "--name-only",
        "-r",
        result.whatsNew.commit,
      ),
    ).toBe(WHATS_NEW);
    expect(result.created.oss).toEqual([
      {
        commit: result.bump.commit,
        kind: "version",
        file: "gradle.properties",
      },
      { commit: result.whatsNew.commit, kind: "whats-new", file: WHATS_NEW },
    ]);
    // the generation branch keeps the What's New of the generation
    expect(show(fixture, `${OSS}/7.2.x`, WHATS_NEW)).toBe(WHATS_NEW_TEXT);
  });

  it("leaves What's New alone if the plan has no file, or has one at the new version", async () => {
    for (const whatsNew of [
      { file: "", action: "none" },
      { file: WHATS_NEW, action: "current" },
    ]) {
      const context = setUp({}, { whatsNew });
      const result = apply(context);
      expect(result.whatsNew.action).toBe(whatsNew.action);
      expect(result.created.oss.map((c) => c.kind)).toEqual(["version"]);
      expect(show(context.fixture, `${OSS}/main`, WHATS_NEW)).toBe(
        WHATS_NEW_TEXT,
      );
    }
  });

  it("merges OSS main into the frozen branch, and the frozen one into the active one, with the new version", async () => {
    const context = setUp({}, { whatsNew: withWhatsNew });
    const { fixture } = context;
    const result = apply(context);
    expect(result.merges.map((m) => [m.target, m.source, m.outcome])).toEqual([
      ["embargoed/frozen/main", `${OSS}/main`, "merged"],
      [
        "embargoed/active/main",
        `${COMMERCIAL}/embargoed/frozen/main`,
        "merged",
      ],
    ]);
    for (const name of ["embargoed/frozen/main", "embargoed/active/main"]) {
      const ref = `${COMMERCIAL}/${name}`;
      expect(version(fixture, ref)).toBe("7.3.0-SNAPSHOT");
      expect(show(fixture, ref, WHATS_NEW)).toBe(
        "[[new]]\n= What's New in Spring Security 7.3\n",
      );
      expect(show(fixture, ref, "embargoed/fix-1.txt")).toBe("secret\n");
      const message = git(fixture.work, "log", "-1", "--format=%B", ref);
      expect(message).toContain("Merge branch 'main' into main");
      expect(message).not.toContain("embargoed");
    }
    expect(
      show(
        fixture,
        `${COMMERCIAL}/embargoed/active/main`,
        "embargoed/fix-2.txt",
      ),
    ).toBe("secret\n");
  });

  it("fast forwards if it can", async () => {
    const context = setUp();
    const { fixture } = context;
    // the frozen branch is OSS main, with nothing of its own
    git(
      fixture.seed,
      "push",
      "-q",
      "-f",
      "commercial",
      "main:embargoed/frozen/main",
    );
    refetch(fixture);
    const result = apply(context);
    expect(result.merges[0]).toMatchObject({
      target: "embargoed/frozen/main",
      outcome: "fast-forward",
    });
    expect(
      git(fixture.work, "rev-parse", `${COMMERCIAL}/embargoed/frozen/main`),
    ).toBe(git(fixture.work, "rev-parse", `${OSS}/main`));
  });

  it("reports a merge that conflicts, does not merge what depends on it, and goes on", async () => {
    const context = setUp({}, { whatsNew: withWhatsNew });
    const { fixture } = context;
    git(fixture.seed, "switch", "-q", "embargoed/frozen/main");
    commitFile(
      fixture.seed,
      WHATS_NEW,
      `${WHATS_NEW_TEXT}\n* An embargoed change\n`,
      "Change What's New",
    );
    git(
      fixture.seed,
      "push",
      "-q",
      "-f",
      "commercial",
      "embargoed/frozen/main",
    );
    refetch(fixture);
    const result = apply(context);
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toContain(`conflicts in ${WHATS_NEW}`);
    expect(result.merges).toEqual([
      expect.objectContaining({
        target: "embargoed/frozen/main",
        outcome: "conflict",
      }),
    ]);
    expect(result.skipped).toEqual([
      expect.stringContaining("embargoed/active/main is not merged"),
    ]);
    // the rest is done, and the frozen branch is as it was
    expect(version(fixture, `${OSS}/main`)).toBe("7.3.0-SNAPSHOT");
    expect(
      result.branches.find((b) => b.branch === "embargoed/frozen/main").changed,
    ).toBe(false);
    expect(git(fixture.work, "status", "--porcelain")).toBe("");
  });

  it("changes nothing of the clone: not its branches, not its working tree", async () => {
    const context = setUp({}, { whatsNew: withWhatsNew });
    const { fixture } = context;
    const before = git(
      fixture.work,
      "for-each-ref",
      "--format=%(refname) %(objectname)",
      "refs/heads",
      "refs/remotes",
    );
    apply(context);
    expect(
      git(
        fixture.work,
        "for-each-ref",
        "--format=%(refname) %(objectname)",
        "refs/heads",
        "refs/remotes",
      ),
    ).toBe(before);
    expect(git(fixture.work, "status", "--porcelain")).toBe("");
  });

  it("says which branches changed, for the push", async () => {
    const context = setUp();
    const result = apply(context);
    const changed = result.branches
      .filter((b) => b.changed)
      .map((b) => b.branch);
    expect(changed).toEqual([
      "main",
      "7.2.x",
      "embargoed/frozen/main",
      "embargoed/active/main",
      "embargoed/frozen/7.2.x",
      "embargoed/active/7.2.x",
    ]);
  });

  it("fails if the working tree is not clean", async () => {
    const context = setUp();
    fs.writeFileSync(path.join(context.fixture.work, "stray.txt"), "x");
    expect(() => apply(context)).toThrow("is not clean");
  });

  it("makes nothing if the plan has no generation", async () => {
    const context = setUp();
    const result = applyGeneration({
      directory: context.fixture.work,
      plan: { problems: ["The version of main, 7.2.0-RC1, is not ..."] },
    });
    expect(result.branches).toEqual([]);
    expect(result.skipped).toHaveLength(1);
  });
});
