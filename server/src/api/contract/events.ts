import { route } from './route.ts'
import * as s from './schema.ts'

export const event = s.object({
  id: s.int(),
  at: s.instant(),
  /** A growing set: clients show kinds they do not know. */
  kind: s.string(),
  routine: s.boolean(),
  title_id: s.nullable(s.int()),
  version_id: s.nullable(s.int()),
  episode_id: s.nullable(s.int()),
  grab_id: s.nullable(s.int()),
  request_id: s.nullable(s.int()),
  message: s.string(),
  trigger: s.object({ kind: s.string(), actor: s.nullable(s.string()), via: s.nullable(s.string()) }),
  reason: s.string(),
  data: s.nullable(s.record()),
})

const names = s.optional(s.array(s.string(), { max: 100 }))
const ids = s.optional(s.array(s.int(), { max: 100 }))
const resolutions = s.optional(s.array(s.oneOf('hd', 'uhd'), { max: 2 }))

export const listEvents = route({
  method: 'GET',
  path: '/events',
  operationId: 'listEvents',
  summary: 'The Log, newest first',
  query: s.object({
    kind: names,
    exclude_kind: names,
    title_id: ids,
    exclude_title_id: ids,
    resolution: resolutions,
    exclude_resolution: resolutions,
    trigger: names,
    exclude_trigger: names,
    routine: s.optional(s.boolean()),
    before: s.optional(s.int()),
    limit: s.optional(s.int({ min: 1, max: 1000 })),
  }),
  response: s.object({ items: s.array(event) }),
})

export const getEventsSummary = route({
  method: 'GET',
  path: '/events/summary',
  operationId: 'getEventsSummary',
  summary: 'What the Log holds',
  response: s.object({ counts: s.array(s.object({ kind: s.string(), count: s.int(), routine: s.boolean() })), oldest: s.nullable(s.instant()), routine_days: s.int() }),
})

export const getEventsHistogram = route({
  method: 'GET',
  path: '/events/histogram',
  operationId: 'getEventsHistogram',
  summary: 'Events over time',
  query: s.object({ bucket: s.optional(s.oneOf('1h', '4h', '1d')), days: s.optional(s.int({ min: 1, max: 90 })) }),
  response: s.object({ bucket: s.oneOf('1h', '4h', '1d'), buckets: s.array(s.object({ at: s.instant(), events: s.int(), warnings: s.int(), errors: s.int() })) }),
})
