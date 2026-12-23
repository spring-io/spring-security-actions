import * as core from "@actions/core";
import {
  BRANCH_LINE,
  generationMilestones,
  readGenerations,
} from "./generations.js";
import { call, createOctokit, parseRepository } from "./octokit.js";
import { execute, isMain } from "./run.js";

const DEFAULT_API_URL = "https://api.spring.io";
// A milestone is due at noon UTC, which is the same day in every time zone.
const NOON = "T12:00:00Z";
const MAIN_LINE = "Branch: main";

/** The OSS repository and the commercial one, from either: the commercial one ends with -commercial. */
export function repositoriesOf(repository) {
  return repository.endsWith("-commercial")
    ? {
        oss: repository.slice(0, -"-commercial".length),
        commercial: repository,
      }
    : { oss: repository, commercial: `${repository}-commercial` };
}

/** The description with the line Branch: main added, and the rest kept. */
export const withMainLine = (description) => {
  const text = (description ?? "").trim();
  if (BRANCH_LINE.exec(text)?.[1] === "main") {
    return text;
  }
  const without = text.replace(new RegExp(BRANCH_LINE.source, "gim"), "");
  return `${without.trim()}\n\n${MAIN_LINE}`.trim();
};

/** The description without a line Branch: main, and the rest kept. */
export const withoutMainLine = (description) =>
  (description ?? "")
    .split(/\r?\n/)
    .filter((line) => !/^[ \t]*Branch:[ \t]*main[ \t]*$/i.test(line))
    .join("\n")
    .trim();

/**
 * What to do with the milestones of the generations (7.2.x) of the two repositories:
 *
 *   - `main` (7.3.x), if given, is the generation that main is: its OSS milestone is made, if it is
 *     not there, with the line `Branch: main`, and no other OSS milestone has that line any more.
 *   - an open milestone with no due date is due on its EOL (end of life, the last day of support), as the
 *     Spring projects API has it: the OSS EOL in the OSS repository, and the commercial EOL in the commercial
 *     one. A due date that is there is never changed, and when the API has none, there is none.
 *   - an open milestone that is past its EOL (the day after its due date, or later) is closed: that is its EOD
 *     (end of development), at the latest. A milestone that is closed earlier, by hand, has its EOD before its EOL.
 *
 * It returns the list of changes, each { repository, title, action, ...details }, where action is
 * created, due-set, closed, branch-main-set or branch-main-removed. Nothing is written for a dry run.
 */
export async function run(
  {
    repository,
    project,
    apiUrl = DEFAULT_API_URL,
    main = "",
    today,
    dryRun = false,
  },
  { octokit, fetch },
) {
  const repositories = repositoriesOf(repository);
  const slug = project || repositories.oss.split("/")[1];
  if (main && !/^\d+\.\d+\.x$/.test(main)) {
    throw new Error(`"${main}" is not a generation: expected 7.3.x`);
  }
  const api = new Map(
    (await readGenerations({ apiUrl, project: slug }, { fetch })).map((g) => [
      g.name,
      g,
    ]),
  );
  const changes = [];
  const { owner: ossOwner } = parseRepository(repositories.oss);

  for (const kind of ["oss", "commercial"]) {
    const name = repositories[kind];
    const { owner, repo } = parseRepository(name);
    const read = async () =>
      generationMilestones(
        await call(
          `Reading the milestones of ${name}`,
          octokit.paginate(octokit.rest.issues.listMilestones, {
            owner,
            repo,
            state: "all",
            per_page: 100,
          }),
        ),
      );
    const update = async (milestone, fields) => {
      if (!dryRun) {
        await call(
          `Updating the milestone ${milestone.title} of ${name}`,
          octokit.rest.issues.updateMilestone({
            owner,
            repo,
            milestone_number: milestone.number,
            ...fields,
          }),
        );
      }
    };
    const milestones = await read();

    if (kind === "oss" && main) {
      const found = milestones.get(main);
      if (!found) {
        if (!dryRun) {
          await call(
            `Creating the milestone ${main} of ${name}`,
            octokit.rest.issues.createMilestone({
              owner,
              repo,
              title: main,
              description: MAIN_LINE,
            }),
          );
        }
        changes.push({ repository: name, title: main, action: "created" });
      } else if (found.branch !== "main") {
        await update(found, { description: withMainLine(found.description) });
        changes.push({
          repository: name,
          title: main,
          action: "branch-main-set",
        });
      }
      for (const other of milestones.values()) {
        if (other.title !== main && other.branch === "main") {
          await update(other, {
            description: withoutMainLine(other.description),
          });
          changes.push({
            repository: name,
            title: other.title,
            action: "branch-main-removed",
          });
        }
      }
    }

    for (const milestone of milestones.values()) {
      if (!milestone.open) {
        continue;
      }
      let due = milestone.due;
      if (due === null) {
        const end =
          kind === "oss"
            ? api.get(milestone.title)?.ossSupportEndDate
            : api.get(milestone.title)?.commercialSupportEndDate;
        if (end) {
          due = end;
          await update(milestone, { due_on: `${end}${NOON}` });
          changes.push({
            repository: name,
            title: milestone.title,
            action: "due-set",
            due: end,
          });
        }
      }
      if (due !== null && due < today) {
        await update(milestone, { state: "closed" });
        changes.push({
          repository: name,
          title: milestone.title,
          action: "closed",
          due,
        });
      }
    }
  }
  void ossOwner;
  return changes;
}

const SAYS = {
  created: (c) => `made the milestone ${c.title} with the line Branch: main`,
  "due-set": (c) => `set the EOL (the due date) of ${c.title} to ${c.due}`,
  closed: (c) => `closed ${c.title} (its EOD): its EOL was ${c.due}`,
  "branch-main-set": (c) => `put the line Branch: main in ${c.title}`,
  "branch-main-removed": (c) => `took the line Branch: main out of ${c.title}`,
};

export async function main() {
  const dryRun = core.getInput("dry-run").trim().toLowerCase() === "true";
  const octokit = createOctokit({ token: core.getInput("token") });
  const today = new Date().toISOString().slice(0, 10);
  const changes = await run(
    {
      repository: core.getInput("repository", { required: true }),
      project: core.getInput("project"),
      apiUrl: core.getInput("api-url") || DEFAULT_API_URL,
      main: core.getInput("main"),
      today,
      dryRun,
    },
    { octokit, fetch: globalThis.fetch },
  );
  core.setOutput("changes", JSON.stringify(changes));
  if (changes.length === 0) {
    core.info("The milestones of the generations need no change");
  }
  for (const change of changes) {
    core.notice(
      `${dryRun ? "Would have: " : ""}${change.repository}: ${SAYS[change.action](change)}`,
      { title: "Generation milestone" },
    );
  }
}

if (isMain(import.meta.url)) {
  execute(main);
}
