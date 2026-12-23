// The milestones of the generations (7.2.x) and the Spring projects API that seeds their due dates. The reader of
// the milestones (generationMilestones) is the one of list-branches/src and plan-post-publish/src: each action is
// built on its own, so change it in the three together.

const DEFAULT_API_URL = "https://api.spring.io";

/** The title of the milestone of a generation: 7.2.x, 2021.2.x. (Planning: 8.0.x, 3.x and 7.2.1 are not.) */
const GENERATION_TITLE = /^\d+\.\d+\.x$/;
export const BRANCH_LINE = /^[ \t]*Branch:[ \t]*(\S+)[ \t]*$/im;

/**
 * The generations of a project from the Spring projects API
 * (GET <api>/projects/<project>/generations, a HAL list in _embedded.generations, each
 * with name, initialReleaseDate, ossSupportEndDate and commercialSupportEndDate as YYYY-MM-DD or null).
 */
export async function readGenerations({ apiUrl, project }, { fetch }) {
  const url = `${(apiUrl || DEFAULT_API_URL).replace(/\/$/, "")}/projects/${encodeURIComponent(project)}/generations`;
  let response;
  try {
    response = await fetch(url, {
      headers: {
        Accept: "application/hal+json, application/json;q=0.9, */*;q=0.8",
      },
    });
  } catch (error) {
    throw new Error(`Reading ${url} failed: ${error.message}`);
  }
  if (!response.ok) {
    throw new Error(
      `Reading ${url} failed with ${response.status} ${response.statusText ?? ""}`.trim(),
    );
  }
  const body = await response.json();
  const generations = body?._embedded?.generations;
  if (!Array.isArray(generations)) {
    throw new Error(`${url} has no generations`);
  }
  return generations;
}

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
