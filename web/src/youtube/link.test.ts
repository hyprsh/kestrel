import { expect, it } from "bun:test";
import { parseLink } from "../../../server/src/youtube/links.ts";
import { linkKind } from "./link";

it("takes the links the server takes, for what the server takes them", () => {
  const kinds = {
    "https://www.youtube.com/watch?v=aaaaaaaaaa1": "video",
    "youtube.com/watch?app=desktop&v=aaaaaaaaaa1&list=PLx&index=2": "video",
    " https://youtu.be/aaaaaaaaaa1?si=x#t=3 ": "video",
    "HTTPS://YouTu.be/aaaaaaaaaa1": "video",
    "https://m.youtube.com/shorts/aaaaaaaaaa1": "video",
    "https://www.youtube.com/live/aaaaaaaaaa1?feature=share": "video",
    "https://www.youtube.com:443/watch?v=aaaaaaaaaa1": "video",
    "https://youtube.com//shorts/aaaaaaaaaa1": "video",
    "https://www.youtube.com/playlist?list=PLx": "playlist",
    "https://www.youtube.com/@Test-Kids/videos": "channel",
    "youtube.com/@Käse": "channel",
    "https://www.youtube.com/@K%C3%A4se": "channel",
    "https://www.youtube.com/%40Test": "channel",
    "https://www.youtube.com/channel/UC0000000000000000000000": "channel",
    "https://www.youtube.com/c/Test": "channel",
    "https://www.youtube.com/user/Test": "channel",
  } as const;
  for (const [text, kind] of Object.entries(kinds)) {
    expect([text, parseLink(text)?.kind]).toEqual([text, kind]);
    expect([text, linkKind(text)]).toEqual([text, kind]);
  }
  for (const text of [
    "",
    "youtube",
    "https://www.youtube.com/",
    "https://www.youtube.com/@",
    "https://www.youtube.com/@bad%",
    "https://youtube.com/c/%2e%2e",
    "https://www.youtube.com/@a%2Fb",
    "https://www.youtube.com/channel/",
    "https://www.youtube.com/feed/subscriptions",
    "https://www.youtube.com/watch?v=short",
    "https://youtu.be/",
    "https://www.youtube.com/playlist?list=WL",
    "https://www.youtube.com/playlist?list=RDaaa",
    "https://youtube.com.example.com/@a",
    "https://example.com/watch?v=aaaaaaaaaa1",
    "https://music.youtube.com/watch?v=aaaaaaaaaa1",
  ]) {
    expect([text, parseLink(text)]).toEqual([text, null]);
    expect([text, linkKind(text)]).toEqual([text, null]);
  }
});
