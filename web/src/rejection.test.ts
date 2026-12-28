import { describe, expect, it } from "bun:test";
import { rejectionCodes } from "@contract/imports.ts";
import { failureText, shortWhy, whyFailed } from "./activity/words";
import { reasonWords, rejectionText, rejectionWords } from "./rejection";

describe("the words for an Import rejection", () => {
  it("has words for every code of the server, and none for a code it does not give", () => {
    for (const code of rejectionCodes)
      expect(rejectionWords[code], `no words for ${code}`).toBeTruthy();
    expect(Object.keys(rejectionWords).sort()).toEqual(
      [...rejectionCodes].sort(),
    );
  });

  it("says a code in words and leaves any other text as it came", () => {
    expect(rejectionText("not_upgrade")).toBe("not an upgrade");
    expect(rejectionText("from_a_newer_server")).toBe("from_a_newer_server");
    expect(rejectionText("constructor")).toBe("constructor");
    expect(reasonWords("import rejected: not_upgrade")).toBe(
      "import rejected: not an upgrade",
    );
    expect(reasonWords("not_upgrade")).toBe("not an upgrade");
    expect(reasonWords("Not good enough")).toBe("Not good enough");
  });

  it("shows a failed Grab whose Import rejected it in words in Activity", () => {
    expect(shortWhy({ failure: "language", failure_message: null })).toBe(
      "wrong language",
    );
    expect(
      whyFailed({
        failure: "not_upgrade",
        failure_message: null,
        blocklist_reason: "import rejected: not_upgrade",
      }),
    ).toBe("not an upgrade (Blocklisted: import rejected: not an upgrade)");
    expect(shortWhy({ failure: "encrypted", failure_message: null })).toBe(
      failureText.encrypted,
    );
  });

  it("says why a download failed in the download client’s words, without repeating them for the Blocklist", () => {
    const g = {
      failure: "download_failed",
      failure_message: "Aborted, cannot be completed",
      blocklist_reason: "download failed: Aborted, cannot be completed",
    };
    expect(shortWhy(g)).toBe("Aborted, cannot be completed");
    expect(whyFailed(g)).toBe("Aborted, cannot be completed (Blocklisted)");
    expect(whyFailed({ ...g, blocklist_reason: null })).toBe(
      "Aborted, cannot be completed",
    );
  });
});
