const DEFAULT_API_URL = "https://api.spring.io";

/** The generation of a version: 7.0.9, 7.0.9.1 and 7.1.0-RC1 are of 7.0.x, 7.1.x. */
export function generationOf(version) {
  const match = /^(\d+)\.(\d+)\./.exec((version ?? "").trim());
  if (!match) {
    throw new Error(
      `"${version}" is not a version: expected <major>.<minor>.<patch>`,
    );
  }
  return `${match[1]}.${match[2]}.x`;
}

/**
 * The generations of a project from the Spring projects API
 * (GET <api>/projects/<project>/generations): each has name, ossSupportEndDate and
 * commercialSupportEndDate as YYYY-MM-DD or null.
 */
export async function readGenerations(
  { apiUrl = DEFAULT_API_URL, project },
  { fetch },
) {
  const url = `${apiUrl.replace(/\/$/, "")}/projects/${encodeURIComponent(project)}/generations`;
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
  const generations = (await response.json())?._embedded?.generations;
  if (!Array.isArray(generations)) {
    throw new Error(`${url} has no generations`);
  }
  return generations;
}

/**
 * Checks that a due date (YYYY-MM-DD) is inside the support of the generation of a version:
 * not after its OSS support end date (`kind` "oss") or its commercial one ("commercial"). The
 * end date is the last day of support, and a generation with no end date has none. It returns
 * { ok: true }, or { ok: false, reason: "unknown" | "ended", generation, end }.
 */
export async function checkSupport(
  { apiUrl, project, version, date, kind },
  { fetch, cache = new Map() },
) {
  const generation = generationOf(version);
  if (!cache.has(project)) {
    cache.set(project, readGenerations({ apiUrl, project }, { fetch }));
  }
  const found = (await cache.get(project)).find((g) => g.name === generation);
  if (!found) {
    return { ok: false, reason: "unknown", generation };
  }
  const end =
    (kind === "oss"
      ? found.ossSupportEndDate
      : found.commercialSupportEndDate) ?? "";
  return end && end < date
    ? { ok: false, reason: "ended", generation, end }
    : { ok: true, generation, end };
}
