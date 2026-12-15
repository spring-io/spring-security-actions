/**
 * The NOTICE file of the root of a repository, and its rewrite to the commercial one. The
 * rule is about the shape of the file, not about a project, so that Spring Security,
 * Spring Session, Spring LDAP, Reactor and Micrometer all work with it:
 *
 *   Copyright 2004-present the original author or authors.        <- the copyright paragraph
 *
 *   This product includes software developed by the Spring project <- the attribution
 *   (https://spring.io/).
 *
 *   ... anything else (third-party notices)                        <- kept as it is
 *
 * becomes
 *
 *   Copyright 2004-present Broadcom Inc. and/or its subsidiaries. All Rights Reserved.
 *
 *   This product is derived from open-source software developed by
 *   the Spring project (https://spring.io/).
 *   Copyright 2004-present the original author or authors.
 *
 *   ... anything else, byte for byte
 *
 * The year is the first year of the copyright of the project, never the present one, so
 * the file does not change every year. The blank lines are kept as they were.
 */

export const BROADCOM = "Broadcom Inc. and/or its subsidiaries";

const ATTRIBUTION = /^This product includes software developed by\b/;
const DERIVED =
  "This product is derived from open-source software developed by";

/** True if the text has the Broadcom copyright already, so it is the commercial one. */
export function isCommercialNotice(text) {
  return text.includes(BROADCOM);
}

export function broadcomNoticeLine(year) {
  return `Copyright ${year}-present ${BROADCOM}. All Rights Reserved.`;
}

/**
 * True if the first paragraph of the text is a copyright line with a year: the NOTICE of a
 * project that has moved its copyright there. The old notice.txt of Spring Security (the
 * text of section 4(d) of the Apache License) is not, and has nothing to make a commercial
 * one from.
 */
export function hasCopyrightParagraph(text) {
  const paragraph = text
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .find((part) => part.trim() !== "");
  return (
    paragraph !== undefined &&
    paragraph
      .split("\n")
      .some((line) => /^\s*Copyright\b/i.test(line) && /\b\d{4}\b/.test(line))
  );
}

/**
 * The commercial notice of the notice of an open-source project. It throws, saying to give
 * the notice, if the notice has no copyright paragraph or no attribution to build it from.
 * The line endings are kept.
 */
export function commercialNotice(text) {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  // alternating: paragraph, the blank lines after it, paragraph, ...
  const parts = text.replace(/\r\n/g, "\n").split(/(\n{2,})/);

  const first = parts.findIndex((part, i) => i % 2 === 0 && part.trim() !== "");
  const lines = first < 0 ? [] : parts[first].split("\n");
  const copyright = lines.find((line) => /^\s*Copyright\b/i.test(line));
  const year = copyright && /\b(\d{4})\b/.exec(copyright)?.[1];
  if (!year) {
    throw new Error(
      "The NOTICE has no paragraph that starts with a copyright line with a year, to take the year of the project from: give the input notice-file",
    );
  }
  const attribution = parts.findIndex(
    (part, i) => i % 2 === 0 && i > first && ATTRIBUTION.test(part.trim()),
  );
  if (attribution < 0) {
    throw new Error(
      'The NOTICE has no paragraph that starts with "This product includes software developed by": give the input notice-file',
    );
  }

  const original = lines.map((line) => line.trim()).filter(Boolean);
  const body = parts[attribution];
  const trailing = /\s*$/.exec(body)[0];
  const rest = body
    .trim()
    .replace(ATTRIBUTION, "")
    .split(/\s+/)
    .filter(Boolean)
    .join(" ");
  const derived = [DERIVED, rest, ...original].filter(Boolean).join("\n");

  parts[first] = broadcomNoticeLine(year) + /\s*$/.exec(parts[first])[0];
  parts[attribution] = derived + trailing;
  return parts.join("").replace(/\n/g, eol);
}
