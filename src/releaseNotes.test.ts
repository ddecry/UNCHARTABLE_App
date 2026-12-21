import { describe, expect, it } from "vitest";
import { parseReleaseNotes } from "./releaseNotes";

describe("release notes shown in the app", () => {
  it("keeps the changes and drops images, tables and downloads", () => {
    const blocks = parseReleaseNotes(
      "Intro\n\n![Charts](https://example.com/a.png)\n\n- one\n- two\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n## Fixes\n\ntext\n\n## Downloads\n\n| System | File |\n| --- | --- |\n\nSHA-256: x"
    );
    expect(blocks).toEqual([
      { kind: "paragraph", text: "Intro" },
      { kind: "list", items: ["one", "two"] },
      { kind: "heading", level: 2, text: "Fixes" },
      { kind: "paragraph", text: "text" }
    ]);
  });
});
