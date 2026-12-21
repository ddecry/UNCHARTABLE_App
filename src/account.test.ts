import { describe, expect, it } from "vitest";
import { chartsToSave, profileSlug } from "./account";

describe("profileSlug", () => {
  it("reads the member from a profile link", () => {
    expect(profileSlug("/profile/user/u-1f1c9d92a7")).toBe("u-1f1c9d92a7");
    expect(profileSlug("/profile/user/some_charter/")).toBe("some_charter");
  });

  it("rejects anything else", () => {
    for (const value of [null, undefined, "", "/profile", "/profile/user/", "/profile/user/..", "/profile/user/a/b", "/profile/user/a?b", "https://evil.example/profile/user/a"]) {
      expect(profileSlug(value)).toBeNull();
    }
  });
});

describe("chartsToSave", () => {
  it("skips charts already saved or taken off the list by hand", () => {
    expect(chartsToSave(["a", "b", "c", "c"], new Set(["a"]), new Set(["b"]))).toEqual(["c"]);
  });
});
