// About: GET /about and GET /about/notices.
import { useQuery } from "@tanstack/react-query";
import { getAbout, getNotices } from "@contract/updates.ts";
import { call } from "./v2";

export function useAbout() {
  return useQuery({ queryKey: ["about"], queryFn: () => call(getAbout) });
}

/** The generated third-party notices, fetched only when the admin opens them. */
export function useNotices(enabled: boolean) {
  return useQuery({
    queryKey: ["about", "notices"],
    enabled,
    staleTime: Infinity,
    queryFn: () => call(getNotices).then((r) => r.markdown),
  });
}
