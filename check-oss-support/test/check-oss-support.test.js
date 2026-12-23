import { describe, expect, it } from "vitest";
import { generationOf, impliedReleaseOf, run } from "../src/index.js";

const OSS = "spring-projects/spring-security";
const COMMERCIAL = "spring-projects/spring-security-commercial";

const milestone = (title, due, state = "open") => ({
  title,
  state,
  due_on: due ? `${due}T12:00:00Z` : null,
});

/** A fetch that has the milestones of the repositories: { "owner/repo": [milestone] }, in pages of one when paged. */
const fetchOf = (repositories, { paged = false } = {}) => {
  const requests = [];
  const fetch = async (url, init) => {
    requests.push({ url, init });
    const match = /\/repos\/([^/]+\/[^/]+)\/milestones\?(.*)$/.exec(url);
    const list = repositories[match?.[1]];
    if (!list) {
      return { ok: false, status: 404, statusText: "Not Found" };
    }
    const page = Number(/(?:^|&)page=(\d+)/.exec(match[2])?.[1] ?? 1);
    const body = paged ? list.slice(page - 1, page) : list;
    const more = paged && page < list.length;
    return {
      ok: true,
      status: 200,
      json: async () => body,
      headers: {
        get: () =>
          more
            ? `<https://api.github.com/repos/${match[1]}/milestones?page=${page + 1}>; rel="next"`
            : null,
      },
    };
  };
  fetch.requests = requests;
  return fetch;
};

const world = fetchOf({
  [OSS]: [
    milestone("6.4.x", "2025-12-31", "closed"),
    milestone("7.0.x", "2026-12-31"),
    milestone("9.0.x", null),
  ],
  [COMMERCIAL]: [
    milestone("7.0.x", "2027-12-31"),
    milestone("6.4.x", "2026-12-31", "closed"),
  ],
});
const base = {
  ossRepository: OSS,
  commercialRepository: COMMERCIAL,
  token: "t",
  project: "spring-security",
  version: "7.0.9",
  date: "2026-11-19",
};

describe("generationOf", () => {
  it.each([
    ["7.0.9", "7.0.x"],
    ["7.0.9.1", "7.0.x"],
    ["7.2.0", "7.2.x"],
  ])("%s is of %s", (version, generation) => {
    expect(generationOf(version)).toBe(generation);
  });

  it("does not take a text that is not a version", () => {
    expect(() => generationOf("main")).toThrow("is not a version");
  });
});

describe("run", () => {
  it("passes before the OSS EOL, and on its last day", async () => {
    expect(await run(base, { fetch: world })).toEqual({
      generation: "7.0.x",
      eol: "2026-12-31",
    });
    expect(
      (await run({ ...base, date: "2026-12-31" }, { fetch: world })).generation,
    ).toBe("7.0.x");
  });

  it("reads the milestones with the token, and all their pages", async () => {
    const fetch = fetchOf(
      {
        [OSS]: [
          milestone("6.0.x", "2020-01-01"),
          milestone("7.0.x", "2026-12-31"),
        ],
      },
      { paged: true },
    );
    await run({ ...base, commercialRepository: undefined }, { fetch });
    expect(fetch.requests).toHaveLength(2);
    expect(fetch.requests[0].init.headers.Authorization).toBe("Bearer t");
  });

  it("passes for a generation with no EOL", async () => {
    expect(await run({ ...base, version: "9.0.1" }, { fetch: world })).toEqual({
      generation: "9.0.x",
      eol: "",
    });
  });

  it("fails if the OSS EOL is before the date (the EOD comes with it), and says to use the lts branch", async () => {
    let error;
    try {
      await run(
        {
          ...base,
          version: "7.0.9",
          date: "2027-01-14",
          branch: "embargoed/frozen/7.0.x",
        },
        { fetch: world },
      );
    } catch (caught) {
      error = caught;
    }
    expect(error.title).toBe("OSS EOD of 7.0.x is before the date");
    expect(error.message).toBe(
      "OSS EOL of 7.0.x is 2026-12-31, and the EOD comes with it, before the disclosure date 2027-01-14 of embargoed/frozen/7.0.x: replace embargoed/frozen/7.0.x and embargoed/active/7.0.x with the embargoed/lts branch of the generation, which is for the generations that are commercial. To release anyway, add 'Support Override: <reason>' to the description of the milestone.",
    );
  });

  it("fails if the milestone is closed (the EOD), even with an EOL after the date", async () => {
    const fetch = fetchOf({
      [OSS]: [milestone("7.0.x", "2027-06-30", "closed")],
    });
    await expect(run(base, { fetch })).rejects.toThrow(
      /OSS EOD of 7\.0\.x: the milestone 7\.0\.x of spring-projects\/spring-security is closed, before the disclosure date.*Support Override/,
    );
  });

  it("fails for a generation that has no milestone, and says to make it", async () => {
    await expect(
      run({ ...base, version: "3.0.1" }, { fetch: world }),
    ).rejects.toThrow("spring-projects/spring-security has no milestone 3.0.x");
  });

  it("fails if GitHub does not answer", async () => {
    await expect(run(base, { fetch: fetchOf({}) })).rejects.toThrow(
      "failed with 404",
    );
    await expect(
      run(base, {
        fetch: async () => {
          throw new Error("offline");
        },
      }),
    ).rejects.toThrow("failed: offline");
  });

  it("fails for a date that is not a date, and for a missing repository", async () => {
    await expect(
      run({ ...base, date: "soon" }, { fetch: world }),
    ).rejects.toThrow("expected YYYY-MM-DD");
    await expect(
      run({ ...base, ossRepository: "" }, { fetch: world }),
    ).rejects.toThrow("oss-repository");
    await expect(
      run(
        { ...base, kind: "commercial", commercialRepository: "" },
        { fetch: world },
      ),
    ).rejects.toThrow("commercial-repository");
  });
});

describe("the kind and the override", () => {
  const options = { ...base, version: "7.0.9.1" };

  it("checks a hotfix against the milestone of the commercial repository", async () => {
    await expect(
      run(
        { ...options, date: "2027-12-31", kind: "commercial" },
        { fetch: world },
      ),
    ).resolves.toMatchObject({
      generation: "7.0.x",
      eol: "2027-12-31",
    });
    await expect(
      run(
        { ...options, date: "2028-01-14", kind: "commercial" },
        { fetch: world },
      ),
    ).rejects.toThrow(
      /Commercial EOL of 7\.0\.x is 2027-12-31, and the EOD comes with it.*Support Override/,
    );
  });

  it("fails for a commercial milestone that is closed (the commercial EOD)", async () => {
    await expect(
      run(
        {
          ...options,
          version: "6.4.5",
          date: "2026-06-01",
          kind: "commercial",
        },
        { fetch: world },
      ),
    ).rejects.toThrow(
      /Commercial EOD of 6\.4\.x: the milestone 6\.4\.x of spring-projects\/spring-security-commercial is closed/,
    );
  });

  it("takes a generation that is OSS, with no commercial milestone, as supported commercially", async () => {
    const fetch = fetchOf({
      [OSS]: [milestone("7.2.x", "2027-12-31")],
      [COMMERCIAL]: [],
    });
    await expect(
      run(
        {
          ...options,
          version: "7.2.1.1",
          date: "2028-06-30",
          kind: "commercial",
        },
        { fetch },
      ),
    ).resolves.toEqual({ generation: "7.2.x", eol: "" });
  });

  it("does not take a generation that has no commercial milestone and a closed OSS one for supported", async () => {
    const fetch = fetchOf({
      [OSS]: [milestone("7.2.x", "2027-12-31", "closed")],
      [COMMERCIAL]: [],
    });
    await expect(
      run(
        {
          ...options,
          version: "7.2.1.1",
          date: "2027-01-01",
          kind: "commercial",
        },
        { fetch },
      ),
    ).rejects.toThrow(
      "spring-projects/spring-security-commercial has no milestone 7.2.x",
    );
  });

  it("goes on with an override, and says it", async () => {
    const warnings = [];
    await run(
      { ...base, override: "the board agreed", date: "2027-01-14" },
      { fetch: world, warn: (m) => warnings.push(m) },
    );
    expect(warnings[0]).toContain("Support Override: the board agreed");
  });

  it("says in the failure how to override it", async () => {
    await expect(
      run({ ...base, date: "2027-01-14" }, { fetch: world }),
    ).rejects.toThrow(/Support Override: <reason>/);
  });
});

describe("the release that a hotfix implies", () => {
  const fetch = fetchOf({ [OSS]: [milestone("7.0.x", "2026-12-01")] });
  const options = { ...base, version: "7.0.9.1", kind: "oss", implied: true };

  it("is the next patch", () => {
    expect(impliedReleaseOf("7.0.9.1")).toBe("7.0.10");
    expect(impliedReleaseOf("7.0.9")).toBe("");
  });

  it("fails if the OSS EOL is before it, and says so", async () => {
    await expect(
      run({ ...options, date: "2026-12-17" }, { fetch }),
    ).rejects.toThrow(
      /EOL of 7\.0\.x is 2026-12-01.*7\.0\.10 \(2026-12-17\), the next release that 7\.0\.9\.1 implies.*comes after it.*Support Override/,
    );
  });

  it("passes on the last day, and with an override", async () => {
    await expect(
      run({ ...options, date: "2026-12-01" }, { fetch }),
    ).resolves.toBeDefined();
    const warnings = [];
    await run(
      { ...options, date: "2026-12-17", override: "agreed" },
      { fetch, warn: (m) => warnings.push(m) },
    );
    expect(warnings).toHaveLength(1);
  });

  it("is only for a hotfix", async () => {
    await expect(
      run({ ...options, version: "7.0.9", date: "2026-12-17" }, { fetch }),
    ).rejects.toThrow("is not a hotfix");
  });
});

describe("a pre-release of a generation that has no milestone", () => {
  const fetch = fetchOf({ [OSS]: [], [COMMERCIAL]: [] });
  const options = { ...base, date: "2026-12-17" };

  it("is not checked, and says so", async () => {
    const warnings = [];
    await expect(
      run(
        { ...options, version: "7.3.0-M1" },
        { fetch, warn: (m) => warnings.push(m) },
      ),
    ).resolves.toMatchObject({ generation: "7.3.x" });
    expect(warnings[0]).toContain("has no milestone 7.3.x");
  });

  it("still fails for a version that is not a pre-release", async () => {
    await expect(
      run({ ...options, version: "7.3.0" }, { fetch }),
    ).rejects.toThrow("has no milestone 7.3.x");
  });
});
