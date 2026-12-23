import { describe, expect, it } from "vitest";
import { repositoryPath, rewriteWhatsNew } from "../src/whats-new.js";

describe("rewriteWhatsNew", () => {
  it("keeps the anchor and the title and the placeholder of Spring Security, and drops the rest", () => {
    const text = `[[new]]
= What's New in Spring Security 7.2

== Authentication

* https://github.com/spring-projects/spring-security/issues/17655[gh-17655] - Make One-Time Token opt-in

== Web

* Something
`;
    expect(rewriteWhatsNew(text, "7.3")).toEqual({
      text: "[[new]]\n= What's New in Spring Security 7.3\n",
      changed: true,
      from: "7.2",
    });
  });

  it("keeps a placeholder with the version replaced", () => {
    const text = `[[new]]
= What's New in Spring Security 7.3

This is a placeholder for updates to Spring Security 7.3
`;
    expect(rewriteWhatsNew(text.split("7.3").join("7.2"), "7.3").text).toBe(
      text,
    );
  });

  it("keeps the anchor of Spring LDAP", () => {
    const text = `[[whats-new]]
= What's New in Spring LDAP 4.2

[[breaking-changes]]
== Breaking Changes

* Something
`;
    expect(rewriteWhatsNew(text, "4.3").text).toBe(
      "[[whats-new]]\n= What's New in Spring LDAP 4.3\n",
    );
  });

  it("handles the bare title of Spring Session", () => {
    expect(
      rewriteWhatsNew("= What's New in 4.2\n== Core\n\n* A\n", "4.3"),
    ).toEqual({
      text: "= What's New in 4.3\n",
      changed: true,
      from: "4.2",
    });
  });

  it("changes nothing if the title has the version already", () => {
    const text = "[[new]]\n= What's New in Spring Security 7.3\n\n* Added\n";
    expect(rewriteWhatsNew(text, "7.3")).toEqual({
      text,
      changed: false,
      from: "7.3",
    });
  });

  it("keeps the line endings", () => {
    expect(
      rewriteWhatsNew("= What's New in 4.2\r\n\r\n* A\r\n", "4.3").text,
    ).toBe("= What's New in 4.3\r\n");
  });

  it("is not fooled by a heading of a lower level", () => {
    expect(() => rewriteWhatsNew("== Core\n\n* A\n", "4.3")).toThrow(
      "no title",
    );
  });

  it("fails if the title does not end with a version", () => {
    expect(() => rewriteWhatsNew("= What's New\n", "4.3")).toThrow(
      "does not end with a <major>.<minor> version",
    );
  });
});

describe("repositoryPath", () => {
  it("accepts a relative path", () => {
    expect(repositoryPath("docs/modules/ROOT/pages/whats-new.adoc")).toBe(
      "docs/modules/ROOT/pages/whats-new.adoc",
    );
    expect(repositoryPath("./modules/ROOT/pages/whats-new.adoc")).toBe(
      "modules/ROOT/pages/whats-new.adoc",
    );
  });

  it("refuses a path that leaves the repository, or is not relative", () => {
    for (const bad of [
      "../x.adoc",
      "docs/../../x.adoc",
      "/etc/passwd",
      "C:/x",
      "docs//x.adoc",
      "",
    ]) {
      expect(repositoryPath(bad)).toBeUndefined();
    }
  });
});
