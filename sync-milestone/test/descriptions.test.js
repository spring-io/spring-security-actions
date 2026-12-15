import { describe, expect, it } from "vitest";
import {
  overrideOf,
  parseDescription,
  requestedTrainOf,
  stateOf,
  trainOf,
  trainOfDate,
  withHeader,
  withLink,
} from "../src/descriptions.js";

describe("trainOf", () => {
  it.each([
    ["Release Train: 2026.11.19", "2026.11.19"],
    ["Release Train Requested: 2026.11.19", "2026.11.19"],
    ["Notes\nrelease train: 2026.11.19\nmore", "2026.11.19"],
    ["Release Train: nonsense", ""],
    ["ERROR: The Release Train 2026.11.19 doesn't exist", ""],
    ["", ""],
    [undefined, ""],
  ])("%j names the train %j", (description, train) => {
    expect(trainOf(description)).toBe(train);
  });
});

describe("trainOfDate", () => {
  it("is the branch of the train of a date", () => {
    expect(trainOfDate("2026-11-19")).toBe("2026.11.19");
    expect(trainOfDate("2026-11-19T12:00:00Z")).toBe("2026.11.19");
    expect(trainOfDate("")).toBe("");
  });
});

describe("stateOf", () => {
  it("tells a request from a join", () => {
    expect(stateOf("Release Train Requested: 2026.11.19")).toEqual({
      kind: "requested",
      train: "2026.11.19",
    });
    expect(stateOf("Notes\nRelease Train: 2026.11.19")).toEqual({
      kind: "joined",
      train: "2026.11.19",
    });
    expect(stateOf("Release Train Requested: nonsense")).toBeNull();
    expect(requestedTrainOf("Release Train: 2026.11.19")).toBe("");
    expect(requestedTrainOf("Release Train Requested: 2026.11.19")).toBe(
      "2026.11.19",
    );
  });
});

describe("overrideOf", () => {
  it("is the reason of the line, anywhere", () => {
    expect(
      overrideOf("Notes\nSupport Override: agreed by the board", "Support"),
    ).toBe("agreed by the board");
    expect(overrideOf("Support Override:", "Support")).toBe(
      "(no reason given)",
    );
    expect(overrideOf("Alignment Override: x", "Support")).toBe("");
    expect(overrideOf(undefined, "Support")).toBe("");
  });
});

describe("withHeader", () => {
  const joined = { kind: "joined", train: "2026.11.19" };
  const requested = { kind: "requested", train: "2026.11.19" };

  it("writes the state into an empty description", () => {
    expect(withHeader("", { state: requested })).toBe(
      "Release Train Requested: 2026.11.19",
    );
  });

  it("keeps the notes, and puts the header before them", () => {
    expect(withHeader("Notes", { state: joined })).toBe(
      "Release Train: 2026.11.19\nNotes",
    );
  });

  it("changes a request into a join, and keeps the errors that are not replaced", () => {
    const description =
      "Release Train Requested: 2026.11.19\nERROR: Something\nNotes";
    expect(withHeader(description, { state: joined })).toBe(
      "Release Train: 2026.11.19\nERROR: Something\nNotes",
    );
  });

  it("puts an error next to the state, and never in place of it", () => {
    expect(
      withHeader("Release Train: 2026.11.19\nNotes", {
        errors: ["ERROR: Cannot leave"],
      }),
    ).toBe("Release Train: 2026.11.19\nERROR: Cannot leave\nNotes");
  });

  it("orders the state, the hotfix line, the infos and the errors", () => {
    expect(
      withHeader("Notes", {
        errors: ["ERROR: e"],
        infos: ["INFO: i"],
        hotfix: "Hotfix: no changes.",
        state: requested,
      }),
    ).toBe(
      "Release Train Requested: 2026.11.19\nHotfix: no changes.\nINFO: i\nERROR: e\nNotes",
    );
  });

  it("takes the header out, and keeps the text", () => {
    expect(
      withHeader("Release Train: 2026.11.19\nERROR: nope\nNotes", {
        state: null,
        errors: [],
      }),
    ).toBe("Notes");
  });

  it("moves a request that was typed in the text into the header", () => {
    expect(
      withHeader("5.8.30 LTS\nRelease Train Requested: 2026.12.17\nSee notes", {
        infos: [],
      }),
    ).toBe("Release Train Requested: 2026.12.17\n5.8.30 LTS\nSee notes");
  });

  it("replaces the errors with a function of the ones it has", () => {
    expect(
      withHeader("ERROR: a\nERROR: b", {
        errors: (list) => list.filter((e) => e !== "ERROR: a"),
      }),
    ).toBe("ERROR: b");
  });

  it("leaves what it is not given as it is, and a second run changes nothing", () => {
    const once = withHeader("Notes", {
      state: requested,
      errors: ["ERROR: e"],
    });
    expect(withHeader(once, { state: requested, errors: ["ERROR: e"] })).toBe(
      once,
    );
    expect(parseDescription(once).rest).toBe("Notes");
  });

  it("keeps the lines that a person typed after the header", () => {
    expect(
      withHeader("Notes\nSupport Override: board agreed", { state: requested }),
    ).toBe(
      "Release Train Requested: 2026.11.19\nNotes\nSupport Override: board agreed",
    );
  });
});

describe("withLink", () => {
  it("adds the link after the text, once", () => {
    const url = "https://github.com/x/y/milestone/1";
    const linked = withLink("Notes", url);
    expect(linked).toBe(`Notes\n\nOSS milestone: ${url}`);
    expect(withLink(linked, url)).toBe(linked);
    expect(withLink("", url)).toBe(`OSS milestone: ${url}`);
  });
});
