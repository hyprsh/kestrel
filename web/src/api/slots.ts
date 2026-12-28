// The Slots, as the Library still reads them from the Go server.
import { useQuery } from '@tanstack/react-query'
import { api } from './client'
import { failure } from './queries'
import type { components } from './schema.gen'

export type Slot = components['schemas']['Slot']

/** The Slots in order. */
export function useSlots() {
  return useQuery({
    queryKey: ['slots'],
    queryFn: async () => {
      const { data, error, response } = await api.GET('/slots')
      if (!data) throw failure(error, response)
      return data.items
    },
  })
}
