import { useRef, useState, type FormEvent } from "react";
import { ApiError } from "../api/queries";
import {
  useSaveYoutubeAccount,
  useYoutubeAccount,
  type YoutubeAccount,
} from "../api/settings";
import { Button } from "../components/Button";
import { Code } from "../components/Code";
import { Input, Textarea } from "../components/Input";
import { Link } from "../components/Link";
import { Note } from "../components/Note";
import { StatusLine } from "../layout/SettingsPage";
import { SkeletonForm } from "../loading";
import { ago, useNow } from "../time";

function Status({ account }: { account: YoutubeAccount }) {
  const now = useNow();
  if (account.state === "none") return null;
  if (account.state === "rejected")
    return (
      <StatusLine state="error" tone="problem">
        YouTube no longer accepts the cookies, so they were deleted. Export new
        ones.
      </StatusLine>
    );
  return account.state === "new" ? (
    <StatusLine state="neutral">
      Cookies saved. YouTube has not confirmed them yet
    </StatusLine>
  ) : (
    <StatusLine state="success">
      Cookies saved. YouTube accepted them {ago(account.accepted_at ?? "", now)}
    </StatusLine>
  );
}

/** The cookies of a YouTube account. They are a login, so the page only learns their state and never shows them again. */
export function YouTubeSignInForm() {
  const account = useYoutubeAccount();
  const patch = useSaveYoutubeAccount();
  const [cookies, setCookies] = useState("");
  const file = useRef<HTMLInputElement>(null);
  if (!account.data) return <SkeletonForm rows={2} />;
  const saved =
    account.data.state === "new" || account.data.state === "accepted";

  const submit = (e: FormEvent) => {
    e.preventDefault();
    patch.mutate({ cookies }, { onSuccess: () => setCookies("") });
  };

  return (
    <form onSubmit={submit} className="flex max-w-xl flex-col gap-3">
      <Status account={account.data} />
      <Note variant="warning" size="small">
        YouTube may ban the account that is used. Use a separate account, not
        your family&rsquo;s main one.
      </Note>
      <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
        <li>
          Add a browser extension that exports <Code>cookies.txt</Code>, and
          allow it in private windows.{" "}
          <Link href="https://github.com/yt-dlp/yt-dlp/wiki/FAQ#how-do-i-pass-cookies-to-yt-dlp">
            Which ones yt-dlp names
          </Link>
        </li>
        <li>Open a private window and sign in to YouTube.</li>
        <li>
          In the same tab, open <Code>https://www.youtube.com/robots.txt</Code>.
        </li>
        <li>Export the cookies of youtube.com with the extension.</li>
        <li>
          Close the private window and do not use it again, or the cookies stop
          working.
        </li>
        <li>Choose the file here, or paste its text. Then delete the file.</li>
      </ol>
      <Textarea
        mono
        rows={3}
        aria-label="Text of cookies.txt"
        autoComplete="off"
        spellCheck={false}
        value={cookies}
        onChange={(e) => setCookies(e.target.value)}
        placeholder={
          saved ? "Paste new cookies to replace them" : "Text of cookies.txt"
        }
      />
      <Input
        ref={file}
        type="file"
        accept=".txt,text/plain"
        aria-label="cookies.txt file"
        className="hidden"
        onChange={async (e) => {
          const input = e.target;
          const chosen = input.files?.[0];
          if (chosen) setCookies(await chosen.text());
          // The same file can be chosen again.
          input.value = "";
        }}
      />
      {patch.isError && (
        <Note variant="error" size="small">
          {patch.error instanceof ApiError
            ? patch.error.message
            : "Could not save. Try again."}
        </Note>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          size="small"
          variant="primary"
          typeName="submit"
          disabled={patch.isPending || !cookies.trim()}
        >
          Save Cookies
        </Button>
        <Button size="small" onClick={() => file.current?.click()}>
          Choose File
        </Button>
        {saved && (
          <Button
            size="small"
            disabled={patch.isPending}
            onClick={() => patch.mutate({ cookies: "" })}
          >
            Remove Cookies
          </Button>
        )}
      </div>
    </form>
  );
}
