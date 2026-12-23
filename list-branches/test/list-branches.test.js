import { describe, expect, it } from "vitest";
import {
  checkOverride,
  chooseBranches,
  listGenerations,
  parseList,
  readMilestones,
  run,
} from "../src/index.js";
import { runAction } from "./support/run-action.js";

const TODAY = "2026-11-19";

const milestone = (title, state = "open", description = "", due_on = null) => ({
  title,
  state,
  description,
  due_on,
});
/** The due date of a milestone, as GitHub has it: its EOL, the last day of support. */
const due = (day) => `${day}T12:00:00Z`;

// The milestones that say it for spring-security: 6.4.x and 6.5.x are commercial (long-term
// support), 7.0.x and 7.1.x are OSS, 7.2.x is the next one, and main is on it. Their due dates are
// their EOL (the last day of support).
const milestones = {
  oss: [
    milestone("7.0.x", "open", "", due("2026-12-31")),
    milestone("7.1.x", "open", "", due("2027-07-31")),
    milestone(
      "7.2.x",
      "open",
      "The next generation\n\nBranch: main",
      due("2027-12-31"),
    ),
    milestone("6.5.x", "closed", "", due("2026-06-30")),
    milestone("Planning: 8.0.x"),
    milestone("7.0.1"),
  ],
  commercial: [
    milestone("6.4.x", "open", "", due("2026-12-31")),
    milestone("6.5.x", "open", "", due("2032-06-30")),
    milestone("5.8.x", "closed", "", due("2026-06-30")),
  ],
};

/** What most tests look at: the kind, the generation and its branch. */
const brief = (list) =>
  list.map(({ type, generation, branch }) => ({ type, generation, branch }));

describe("listGenerations", () => {
  it("is what spring-versions shows, the oldest first, with main where the milestone says so", () => {
    expect(brief(listGenerations(TODAY, milestones))).toEqual([
      { type: "COMMERCIAL", generation: "6.4.x", branch: "6.4.x" },
      { type: "COMMERCIAL", generation: "6.5.x", branch: "6.5.x" },
      { type: "OSS", generation: "7.0.x", branch: "7.0.x" },
      { type: "OSS", generation: "7.1.x", branch: "7.1.x" },
      { type: "OSS", generation: "7.2.x", branch: "main" },
    ]);
  });

  it("fails with no milestone of a generation in either repository, and says what to do", () => {
    expect(() => listGenerations(TODAY)).toThrow(
      /Neither the OSS repository nor the commercial one has a milestone of a generation/,
    );
    expect(() =>
      listGenerations(TODAY, {
        oss: [milestone("Planning: 8.0.x"), milestone("7.0.1")],
        commercial: [],
      }),
    ).toThrow(/docs\/milestones\.md/);
  });
});

// Spring Session's 2021.2.x is the branch 2.7.x, which its milestone says.
const sessionMilestones = {
  oss: [
    milestone("4.0.x", "open", "", due("2026-12-31")),
    milestone("4.1.x", "open", "", due("2027-07-31")),
    milestone("4.2.x", "open", "Branch: main", due("2027-12-31")),
  ],
  commercial: [
    milestone("2021.2.x", "open", "Branch: 2.7.x", due("2029-06-30")),
    milestone("3.4.x", "open", "", due("2026-12-31")),
    milestone("3.5.x", "open", "", due("2032-06-30")),
  ],
};

describe("the generations of Spring Session, whose oldest long-term support one is 2021.2.x", () => {
  it("are in the order of their versions, and not of their numbers, with the branch that the milestone says", () => {
    expect(brief(listGenerations(TODAY, sessionMilestones))).toEqual([
      { type: "COMMERCIAL", generation: "2021.2.x", branch: "2.7.x" },
      { type: "COMMERCIAL", generation: "3.4.x", branch: "3.4.x" },
      { type: "COMMERCIAL", generation: "3.5.x", branch: "3.5.x" },
      { type: "OSS", generation: "4.0.x", branch: "4.0.x" },
      { type: "OSS", generation: "4.1.x", branch: "4.1.x" },
      { type: "OSS", generation: "4.2.x", branch: "main" },
    ]);
  });

  it("are chosen as they come, and an override in the order of the release is accepted", () => {
    const choose = (branches, ltsBranches) =>
      chooseBranches({
        today: TODAY,
        branches,
        ltsBranches,
        milestones: sessionMilestones,
      });
    expect(choose("", "")).toEqual({
      oss: ["4.0.x", "4.1.x", "main"],
      lts: ["2.7.x", "3.4.x", "3.5.x"],
    });
    expect(choose("", "2.7.x,3.4.x").lts).toEqual(["2.7.x", "3.4.x"]);
    expect(choose("", "3.4.x,3.5.x").lts).toEqual(["3.4.x", "3.5.x"]);
  });

  it("refuse an override in the order of the numbers, which would merge the wrong way", () => {
    expect(() =>
      chooseBranches({
        today: TODAY,
        branches: "",
        ltsBranches: "3.4.x,3.5.x,2.7.x",
        milestones: sessionMilestones,
      }),
    ).toThrow(/not in the order of the versions, oldest first/);
  });
});

describe("the milestones of the generations", () => {
  const list = (ossMilestones, commercialMilestones) =>
    listGenerations(TODAY, {
      oss: ossMilestones,
      commercial: commercialMilestones,
    });

  it("add a generation with a new milestone, and main is the one that says so", () => {
    const result = list(
      [...milestones.oss, milestone("7.3.x", "open", "Branch: main")].map(
        (m) => (m.title === "7.2.x" ? { ...m, description: "" } : m),
      ),
      milestones.commercial,
    );
    expect(brief(result).filter((g) => g.type === "OSS")).toEqual([
      { type: "OSS", generation: "7.0.x", branch: "7.0.x" },
      { type: "OSS", generation: "7.1.x", branch: "7.1.x" },
      { type: "OSS", generation: "7.2.x", branch: "7.2.x" },
      { type: "OSS", generation: "7.3.x", branch: "main" },
    ]);
    expect(result.at(-1)).toMatchObject({
      ossEol: null,
      commercialEol: null,
    });
  });

  it("make an OSS generation commercial when its OSS EOD comes before its OSS EOL (milestone closed early), and say so", () => {
    const result = list(
      milestones.oss.map((m) =>
        m.title === "7.0.x" ? { ...m, state: "closed" } : m,
      ),
      [
        ...milestones.commercial,
        milestone("7.0.x", "open", "", due("2027-12-31")),
      ],
    );
    expect(result.find((g) => g.generation === "7.0.x")).toMatchObject({
      type: "COMMERCIAL",
      branch: "7.0.x",
      note: "OSS EOD before OSS EOL 2026-12-31",
    });
  });

  it("make a commercial generation SUPPORT_ONLY, which nothing is frozen for, when its EOD comes before its EOL (milestone closed early)", () => {
    const closed = milestones.commercial.map((m) =>
      m.title === "6.4.x" ? { ...m, state: "closed" } : m,
    );
    const result = list(milestones.oss, closed);
    expect(result.find((g) => g.generation === "6.4.x")).toMatchObject({
      type: "SUPPORT_ONLY",
      note: "commercial EOD before commercial EOL 2026-12-31",
    });
    expect(
      chooseBranches({
        today: TODAY,
        milestones: { oss: milestones.oss, commercial: closed },
      }).lts,
    ).toEqual(["6.5.x"]);
  });

  it("leave out a generation whose commercial EOD and EOL have both come, or that has no EOL", () => {
    const result = list(milestones.oss, milestones.commercial);
    expect(result.map((g) => g.generation)).not.toContain("5.8.x");
    const noDate = list(milestones.oss, [
      ...milestones.commercial,
      milestone("5.7.x", "closed"),
    ]);
    expect(noDate.map((g) => g.generation)).not.toContain("5.7.x");
  });

  it("take the EOL from the due date", () => {
    const result = list(
      milestones.oss,
      milestones.commercial.map((m) =>
        m.title === "6.4.x" ? { ...m, due_on: "2026-11-18T08:00:00Z" } : m,
      ),
    );
    expect(result.find((g) => g.generation === "6.4.x")).toMatchObject({
      type: "COMMERCIAL",
      commercialEol: "2026-11-18",
      note: "commercial milestone open after commercial EOL 2026-11-18",
    });
  });

  it("say when an OSS milestone is still open after the OSS EOL", () => {
    const result = list(
      [
        ...milestones.oss.filter((m) => m.title !== "6.5.x"),
        milestone("6.5.x", "open", "", due("2026-06-30")),
      ],
      milestones.commercial,
    );
    expect(result.find((g) => g.generation === "6.5.x")).toMatchObject({
      type: "OSS",
      note: "OSS milestone open after OSS EOL 2026-06-30",
    });
  });

  it("count the day that a milestone is due as the last day of support (its EOL): still OSS, with no note", () => {
    const result = list([milestone("7.0.x", "open", "", due(TODAY))], []);
    expect(result.find((g) => g.generation === "7.0.x")).toMatchObject({
      type: "OSS",
      ossEol: TODAY,
      note: null,
    });
    // the day after, it is open after its end
    const after = list([milestone("7.0.x", "open", "", due("2026-11-18"))], []);
    expect(after.find((g) => g.generation === "7.0.x").note).toBe(
      "OSS milestone open after OSS EOL 2026-11-18",
    );
  });

  it("have no EOL when an open milestone has no due date: it is never open after its EOL", () => {
    const result = list([milestone("7.0.x")], []);
    expect(result[0]).toMatchObject({
      type: "OSS",
      ossEol: null,
      note: null,
    });
  });

  it("ignore a milestone that is no generation (Planning: 8.0.x, 7.0.1, 3.x)", () => {
    const result = list(
      [...milestones.oss, milestone("3.x"), milestone("4.x")],
      milestones.commercial,
    );
    expect(result.map((g) => g.generation)).not.toContain("8.0.x");
    expect(result.map((g) => g.generation)).not.toContain("3.x");
  });
});

describe("parseList", () => {
  it("splits on commas and trims the blanks", () => {
    expect(parseList(" 7.1.x , main ,")).toEqual(["7.1.x", "main"]);
    expect(parseList("")).toEqual([]);
    expect(parseList(undefined)).toEqual([]);
  });
});

describe("chooseBranches", () => {
  const choose = (branches = "", ltsBranches = "") =>
    chooseBranches({
      today: TODAY,
      branches,
      ltsBranches,
      milestones,
    });

  it("takes all the discovered branches without an override", () => {
    expect(choose()).toEqual({
      oss: ["7.0.x", "7.1.x", "main"],
      lts: ["6.4.x", "6.5.x"],
    });
  });

  it("takes an override of each kind in the order given", () => {
    expect(choose("7.1.x,main", "6.5.x")).toEqual({
      oss: ["7.1.x", "main"],
      lts: ["6.5.x"],
    });
  });

  it("allows dropping the oldest or the newest, and trims the blanks", () => {
    expect(choose(" 7.0.x , 7.1.x ").oss).toEqual(["7.0.x", "7.1.x"]);
    expect(choose("main").oss).toEqual(["main"]);
  });

  it.each([
    [
      "a branch that is not discovered",
      "7.3.x",
      /7\.3\.x in branches is not a OSS generation/,
    ],
    [
      "an embargoed branch",
      "embargoed/frozen/7.0.x",
      /embargoed\/frozen\/7\.0\.x in branches is not/,
    ],
    [
      "a long-term support generation",
      "7.0.x,6.5.x",
      /6\.5\.x in branches is a commercial \(long-term support\) generation/,
    ],
    ["a duplicate", "7.0.x,7.0.x", /7\.0\.x is twice in branches/],
    [
      "the wrong order",
      "main,7.1.x",
      /not in the order of the versions, oldest first/,
    ],
    [
      "main before the older ones",
      "7.0.x,main,7.1.x",
      /not in the order of the versions/,
    ],
    [
      "a gap in the middle",
      "7.0.x,main",
      /skips 7\.1\.x, which is in the middle of the chain/,
    ],
    ["only commas", ",", /branches is empty/],
  ])("fails for %s", (_, branches, message) => {
    expect(() => choose(branches)).toThrow(message);
  });

  it("fails for an OSS generation among the long-term support ones, and for a gap there", () => {
    expect(() => choose("", "7.0.x")).toThrow(
      /7\.0\.x in lts-branches is a OSS generation/,
    );
    expect(() =>
      chooseBranches({
        today: TODAY,
        branches: "",
        ltsBranches: "6.4.x,6.6.x",
        milestones: {
          ...milestones,
          commercial: [
            ...milestones.commercial,
            milestone("6.6.x", "open", "", due("2030-06-30")),
          ],
        },
      }),
    ).toThrow(/skips 6\.5\.x/);
  });

  it("lists every problem, not only the first", () => {
    expect(() => choose("7.3.x", "7.0.x")).toThrow(
      /7\.3\.x in branches[\s\S]*7\.0\.x in lts-branches/,
    );
  });
});

describe("checkOverride", () => {
  it("has no problem for the whole list", () => {
    const discovered = [{ branch: "7.0.x" }, { branch: "main" }];
    expect(
      checkOverride({
        name: "branches",
        kind: "OSS",
        entries: ["7.0.x", "main"],
        discovered,
        other: [],
      }).problems,
    ).toEqual([]);
  });
});

describe("readMilestones and run", () => {
  const response = (body, init = {}) => ({
    ok: init.ok ?? true,
    status: init.status ?? 200,
    statusText: init.statusText ?? "OK",
    json: async () => body,
  });

  it("reads the milestones of the two repositories", async () => {
    const urls = [];
    const headers = [];
    const fetch = async (url, init) => {
      urls.push(url);
      headers.push(init?.headers?.Authorization);
      const kind = url.includes("-commercial") ? "commercial" : "oss";
      return response(milestones[kind]);
    };
    const result = await run(
      {
        today: TODAY,
        ossRepository: "spring-projects/spring-security",
        commercialRepository: "spring-projects/spring-security-commercial",
        token: "secret",
      },
      { fetch },
    );
    expect(urls).toEqual([
      "https://api.github.com/repos/spring-projects/spring-security/milestones?state=all&per_page=100",
      "https://api.github.com/repos/spring-projects/spring-security-commercial/milestones?state=all&per_page=100",
    ]);
    expect(headers).toEqual(["Bearer secret", "Bearer secret"]);
    expect(result.oss).toEqual(["7.0.x", "7.1.x", "main"]);
    expect(result.lts).toEqual(["6.4.x", "6.5.x"]);
  });

  it("fails without a milestone of a generation, and says what to do", async () => {
    await expect(
      run({ today: TODAY }, { fetch: async () => response([]) }),
    ).rejects.toThrow(/milestone of a generation/);
  });

  it("reads all the pages of the milestones", async () => {
    const pages = {
      "https://api.github.com/repos/o/r/milestones?state=all&per_page=100": {
        body: [milestone("7.0.x")],
        link: '<https://api.github.com/repos/o/r/milestones?page=2>; rel="next"',
      },
      "https://api.github.com/repos/o/r/milestones?page=2": {
        body: [milestone("7.1.x")],
      },
    };
    const fetch = async (url) => ({
      ...response(pages[url].body),
      headers: { get: () => pages[url].link },
    });
    const read = await readMilestones({ repository: "o/r" }, { fetch });
    expect(read.map((m) => m.title)).toEqual(["7.0.x", "7.1.x"]);
    expect(await readMilestones({ repository: "" }, { fetch })).toEqual([]);
  });

  it("fails if the milestones cannot be read", async () => {
    await expect(
      readMilestones(
        { repository: "o/r" },
        { fetch: async () => response({}, { ok: false, status: 404 }) },
      ),
    ).rejects.toThrow(/milestones of o\/r failed with 404/);
  });

  it("returns the notes where an EOD and an EOL disagree", async () => {
    const result = await run(
      {
        today: TODAY,
        ossRepository: "o/r",
        commercialRepository: "o/r-commercial",
      },
      {
        fetch: async (url) =>
          response(
            url.includes("-commercial")
              ? milestones.commercial.map((m) =>
                  m.title === "6.4.x" ? { ...m, state: "closed" } : m,
                )
              : milestones.oss,
          ),
      },
    );
    expect(result.notes).toEqual([
      "6.4.x: commercial EOD before commercial EOL 2026-12-31",
    ]);
  });
});

describe("the action as a program", () => {
  it("fails when there is no milestone of a generation to say what is supported", async () => {
    const result = await runAction("src/index.js", { branches: "main" });
    expect(result.code).not.toBe(0);
    expect(result.stdout + result.stderr).toMatch(/milestone of a generation/);
  });
});
