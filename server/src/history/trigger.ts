import { AsyncLocalStorage } from "node:async_hooks";

/** Who or what started the action an event records. The set of kinds grows; clients tolerate unknown ones. */
export interface Trigger {
  kind:
    | "person"
    | "api_key"
    | "sweep"
    | "rss"
    | "import"
    | "retry"
    | "request"
    | "rule"
    | "startup"
    | "job";
  /** The person's name, for `person`. */
  actor: string | null;
  /** The API call an actor made, the Request's source, or the rule's or loop's name. */
  via: string | null;
}

const current = new AsyncLocalStorage<Trigger>();

/** Runs `run` so that events recorded in it, at any depth, name this trigger unless they name their own. */
export const withTrigger = <T>(trigger: Trigger, run: () => T): T =>
  current.run(trigger, run);

export const triggerNow = (): Trigger | undefined => current.getStore();
