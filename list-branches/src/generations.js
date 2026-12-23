// This file is the same in list-branches/src and in plan-post-publish/src: each action is built on
// its own, so each has its copy. Change both together.

/** The title of the milestone of a generation: 7.2.x, 2021.2.x. (Planning: 8.0.x, 3.x and 7.2.1 are not.) */
const GENERATION_TITLE = /^\d+\.\d+\.x$/;
export const BRANCH_LINE = /^[ \t]*Branch:[ \t]*(\S+)[ \t]*$/im;

/**
 * The milestones of a repository that name a generation (7.2.x), as
 * { title, number, open, due, description, branch }: due is YYYY-MM-DD or null, and branch is the
 * `Branch: <name>` line of the description, or null. `milestones` are the ones that GitHub has (title,
 * number, state, due_on, description).
 */
export function generationMilestones(milestones) {
  const found = new Map();
  for (const milestone of milestones ?? []) {
    if (!GENERATION_TITLE.test(milestone.title ?? "")) {
      continue;
    }
    found.set(milestone.title, {
      title: milestone.title,
      number: milestone.number,
      open: milestone.state === "open",
      due: milestone.due_on ? milestone.due_on.slice(0, 10) : null,
      description: milestone.description ?? "",
      branch: BRANCH_LINE.exec(milestone.description ?? "")?.[1] ?? null,
    });
  }
  return found;
}

/** The numbers of a branch, to order the generations that the milestones name: main is the newest. */
const versionOf = (branch) => {
  if (branch === "main") {
    return [Infinity, 0];
  }
  const match = /^(\d+)\.(\d+)\.x$/.exec(branch);
  return match ? [Number(match[1]), Number(match[2])] : [Infinity - 1, 0];
};

const byBranch = (a, b) => {
  const [aMajor, aMinor] = versionOf(a.branch);
  const [bMajor, bMinor] = versionOf(b.branch);
  return (
    (aMajor === bMajor ? 0 : aMajor < bMajor ? -1 : 1) ||
    aMinor - bMinor ||
    a.generation.localeCompare(b.generation)
  );
};

const supportedOn = (end, today) => end !== null && end >= today;

/**
 * The generations of a project and their kind, oldest first, from the milestones of the OSS
 * repository and of the commercial one (7.2.x): they say everything, with no other source.
 *
 * Two things end for a generation, in the OSS repository and in the commercial one:
 *
 *   - EOL (end of life) is the last day of support: the due date of its milestone (the same dates as the
 *     Spring projects API has). None: no end.
 *   - EOD (end of development) is its milestone being closed, which happens at its EOL at the latest (the nightly
 *     run closes a milestone the day after its due date), and earlier when nothing is developed any more.
 *
 * So the kind of a generation is the development that is going on:
 *
 *   - OSS: the milestone is open in the OSS repository (no OSS EOD yet).
 *   - COMMERCIAL (long-term support): no OSS development, and the milestone is open in the commercial
 *     repository. An OSS generation that goes to long-term support early has its OSS milestone closed.
 *   - SUPPORT_ONLY: the commercial EOD has come, but the commercial EOL has not: supported, and nothing is
 *     developed, so it is no branch to freeze.
 *   - none: the commercial EOD has come, and so has its EOL (or it has no commercial milestone).
 *
 * The branch is the name, or the `Branch:` line of the description (main, or 2.7.x for 2021.2.x).
 *
 * A project with no milestone of a generation in either repository fails: nothing says what is supported.
 *
 * Each is { type: "OSS" | "COMMERCIAL" | "SUPPORT_ONLY", generation, branch, ossEol, commercialEol, note },
 * where the note (or null) says where an EOD and an EOL disagree.
 */
export function listGenerations(today, { oss = [], commercial = [] } = {}) {
  const ossMilestones = generationMilestones(oss);
  const commercialMilestones = generationMilestones(commercial);
  if (ossMilestones.size === 0 && commercialMilestones.size === 0) {
    throw new Error(
      "Neither the OSS repository nor the commercial one has a milestone of a generation (7.2.x): they say which generations are supported. Make them, see docs/milestones.md",
    );
  }

  const names = new Set([
    ...ossMilestones.keys(),
    ...commercialMilestones.keys(),
  ]);
  const listed = [];
  for (const generation of names) {
    const o = ossMilestones.get(generation);
    const c = commercialMilestones.get(generation);
    const ossEol = o?.due ?? null;
    const commercialEol = c?.due ?? null;
    const notes = [];
    let type;
    if (o?.open) {
      type = "OSS";
      if (ossEol !== null && ossEol < today) {
        notes.push(`OSS milestone open after OSS EOL ${ossEol}`);
      }
    } else if (c?.open) {
      type = "COMMERCIAL";
      if (o && supportedOn(ossEol, today)) {
        notes.push(`OSS EOD before OSS EOL ${ossEol}`);
      }
      if (commercialEol !== null && commercialEol < today) {
        notes.push(
          `commercial milestone open after commercial EOL ${commercialEol}`,
        );
      }
    } else if (c && supportedOn(commercialEol, today)) {
      type = "SUPPORT_ONLY";
      notes.push(`commercial EOD before commercial EOL ${commercialEol}`);
    } else {
      continue;
    }
    listed.push({
      type,
      generation,
      branch: (o?.open ? o : c?.open ? c : (o ?? c))?.branch ?? generation,
      ossEol,
      commercialEol,
      note: notes.length > 0 ? notes.join("; ") : null,
    });
  }
  return listed.sort(byBranch);
}

/** The next page of a list of GitHub, from the header Link, or undefined. */
const nextPage = (link) => /<([^>]+)>;\s*rel="next"/.exec(link ?? "")?.[1];

/**
 * The milestones of a repository (owner/name), open and closed, as GitHub has them. With no repository
 * there are none.
 */
export async function readMilestones(
  { repository, token, githubApiUrl },
  { fetch },
) {
  if (!repository) {
    return [];
  }
  const base = (githubApiUrl || "https://api.github.com").replace(/\/$/, "");
  let url = `${base}/repos/${repository}/milestones?state=all&per_page=100`;
  const milestones = [];
  while (url) {
    let response;
    try {
      response = await fetch(url, {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "release-automation-actions",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });
    } catch (error) {
      throw new Error(
        `Reading the milestones of ${repository} failed: ${error.message}`,
      );
    }
    if (!response.ok) {
      throw new Error(
        `Reading the milestones of ${repository} failed with ${response.status} ${response.statusText ?? ""}`.trim(),
      );
    }
    milestones.push(...(await response.json()));
    url = nextPage(response.headers?.get?.("link"));
  }
  return milestones;
}
