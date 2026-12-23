// Asking a Maven repository whether a version of an artifact is there.

/**
 * The address of the metadata of a version: a directory of a snapshot version has a
 * maven-metadata.xml, as the directory of a release does not need one to be listed.
 */
export function metadataUrl(repositoryUrl, { group, artifact }, version) {
  const base = repositoryUrl.replace(/\/+$/, "");
  return `${base}/${group.replaceAll(".", "/")}/${artifact}/${version}/maven-metadata.xml`;
}

/**
 * Whether the repository has the version of the artifact: true for a 200, false for a 404.
 * Anything else (401, 403, 5xx, no answer) cannot tell, and throws, with the address and
 * the status, and never the credentials. The answers are kept per address in `cache`.
 */
export async function versionExists(
  {
    url: repositoryUrl,
    username = "",
    password = "",
    fetch = globalThis.fetch,
  },
  coordinates,
  version,
  cache = new Map(),
) {
  const url = metadataUrl(repositoryUrl, coordinates, version);
  if (!cache.has(url)) {
    cache.set(url, ask(url, { username, password, fetch }));
  }
  return cache.get(url);
}

async function ask(url, { username, password, fetch }) {
  const headers = {};
  if (username || password) {
    headers.Authorization = `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
  }
  let response;
  try {
    response = await fetch(url, { headers, method: "GET" });
  } catch (error) {
    throw new Error(`Cannot ask ${url}: ${error.message}`);
  }
  if (response.status === 200) {
    return true;
  }
  if (response.status === 404) {
    return false;
  }
  throw new Error(
    `Cannot tell if ${url} exists: the repository answered ${response.status}`,
  );
}
