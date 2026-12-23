import { describe, expect, it } from "vitest";
import { planGeneration } from "../src/index.js";
import { createFixture, git, WHATS_NEW } from "./support/generation-fixture.js";

const ossRepository = "spring-projects/spring-security";
const hostRepository = "spring-projects/spring-security-commercial";

const noMilestones = async () => [];
const milestones = (byRepository) => async (repository) =>
  byRepository[repository] ?? [];

function plan(fixture, extra = {}, reads = { listMilestones: noMilestones }) {
  return planGeneration(
    {
      directory: fixture.work,
      hostRepository,
      ossRepository,
      ossUrl: fixture.oss,
      ...extra,
    },
    reads,
  );
}

describe("plan-generation", () => {
  it("derives the generation, the next version and the milestones from the version of main", async () => {
    const result = await plan(createFixture());
    expect(result).toMatchObject({
      version: "7.2.0-SNAPSHOT",
      oldVersion: "7.2.0",
      generation: "7.2.x",
      next: "7.3.0-SNAPSHOT",
      nextMajorMinor: "7.3",
      nextGeneration: "7.3.x",
      frozenMilestone: "7.3.0-M1",
      activeMilestone: "7.3.0-M2",
      problems: [],
    });
    expect(result.branches).toEqual([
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
    ]);
  });

  it("takes the generation of a patch version, and of one that is not a snapshot", async () => {
    expect(
      await plan(createFixture({ version: "7.2.1-SNAPSHOT" })),
    ).toMatchObject({
      oldVersion: "7.2.1",
      generation: "7.2.x",
      next: "7.3.0-SNAPSHOT",
      problems: [],
    });
    expect(await plan(createFixture({ version: "7.2.0" }))).toMatchObject({
      oldVersion: "7.2.0",
      generation: "7.2.x",
    });
  });

  it("uses the next version that it is given", async () => {
    const result = await plan(createFixture(), {
      nextVersion: "8.0.0-SNAPSHOT",
    });
    expect(result).toMatchObject({
      generation: "7.2.x",
      next: "8.0.0-SNAPSHOT",
      nextMajorMinor: "8.0",
      nextGeneration: "8.0.x",
      frozenMilestone: "8.0.0-M1",
      activeMilestone: "8.0.0-M2",
      problems: [],
    });
  });

  it("reports a next version that is not a snapshot of a .0, or not later", async () => {
    for (const nextVersion of ["8.0.1-SNAPSHOT", "8.0.0", "7.2.0-SNAPSHOT"]) {
      const result = await plan(createFixture(), { nextVersion });
      expect(result.problems).toHaveLength(1);
      expect(result.problems[0]).toContain(nextVersion);
    }
  });

  it("reports a version of main that is not a version", async () => {
    const result = await plan(createFixture({ version: "7.2.0-RC1" }));
    expect(result.problems).toEqual([expect.stringContaining("7.2.0-RC1")]);
    expect(result.generation).toBeUndefined();
  });

  it("reports every branch of the generation that exists already, all at once", async () => {
    const fixture = createFixture({
      branches: [
        ["oss", "7.2.x"],
        ["commercial", "7.2.x"],
        ["commercial", "embargoed/frozen/7.2.x"],
        ["commercial", "embargoed/active/7.2.x"],
      ],
    });
    const result = await plan(fixture);
    expect(result.problems).toEqual([
      `7.2.x exists already in ${ossRepository}`,
      `embargoed/frozen/7.2.x exists already in ${hostRepository}`,
      `embargoed/active/7.2.x exists already in ${hostRepository}`,
      `7.2.x exists already in ${hostRepository}`,
    ]);
    expect(result.branches.every((b) => b.exists)).toBe(true);
  });

  it("reports the embargoed main branches that it is made from, if they are missing", async () => {
    const fixture = createFixture();
    git(fixture.work, "push", "-q", "origin", ":embargoed/active/main");
    git(fixture.work, "fetch", "-q", "--prune", "origin");
    const result = await plan(fixture);
    expect(result.problems).toEqual([
      `${hostRepository} has no branch embargoed/active/main, which the new embargoed/active/7.2.x is made from`,
    ]);
  });

  it("refuses to run in the OSS repository", async () => {
    await expect(
      plan(createFixture(), { hostRepository: ossRepository }),
    ).rejects.toThrow("its name ends with -commercial");
  });

  describe("What's New", () => {
    it("is left alone without a file", async () => {
      expect((await plan(createFixture())).whatsNew).toEqual({
        file: "",
        action: "none",
      });
    });

    it("is updated if the file is a file of main with a title", async () => {
      const result = await plan(createFixture(), { whatsNewFile: WHATS_NEW });
      expect(result.whatsNew).toEqual({
        file: WHATS_NEW,
        action: "update",
        from: "7.2",
      });
      expect(result.problems).toEqual([]);
    });

    it("is skipped if its title has the new version already", async () => {
      const fixture = createFixture({ whatsNew: "= What's New in 7.3\n" });
      const result = await plan(fixture, { whatsNewFile: WHATS_NEW });
      expect(result.whatsNew.action).toBe("current");
      expect(result.problems).toEqual([]);
    });

    it("reports a file that does not exist", async () => {
      const result = await plan(createFixture(), {
        whatsNewFile: "docs/nope.adoc",
      });
      expect(result.problems).toEqual([
        `What's New docs/nope.adoc is not a file of main of ${ossRepository}`,
      ]);
    });

    it("reports a path outside the repository", async () => {
      for (const whatsNewFile of ["../whats-new.adoc", "/etc/passwd"]) {
        const result = await plan(createFixture(), { whatsNewFile });
        expect(result.problems).toEqual([
          expect.stringContaining("is not a path in the repository"),
        ]);
      }
    });

    it("reports a title that it cannot read", async () => {
      const fixture = createFixture({ whatsNew: "= What's New\n\nText\n" });
      const result = await plan(fixture, { whatsNewFile: WHATS_NEW });
      expect(result.problems).toEqual([
        expect.stringContaining("does not end with a <major>.<minor> version"),
      ]);
    });
  });

  describe("milestones", () => {
    it("says what exists", async () => {
      const result = await plan(
        createFixture(),
        {},
        {
          listMilestones: milestones({
            [ossRepository]: [{ title: "7.3.0-M1", state: "open" }],
            [hostRepository]: [
              { title: "7.2.0", state: "closed" },
              { title: "7.3.0-M2", state: "open" },
            ],
          }),
        },
      );
      expect(result.milestones).toMatchObject({
        source: {
          repository: hostRepository,
          title: "7.2.0",
          found: true,
          state: "closed",
        },
        oss: { frozen: { title: "7.3.0-M1", found: true } },
        commercial: {
          frozen: { title: "7.3.0-M1", found: false },
          active: { title: "7.3.0-M2", found: true },
        },
      });
      expect(result.problems).toEqual([]);
    });

    it("is no problem that the milestone to copy from is missing", async () => {
      const result = await plan(createFixture());
      expect(result.milestones.source.found).toBe(false);
      expect(result.problems).toEqual([]);
    });
  });
});
