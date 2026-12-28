// The search pipeline: GET /search/status, kept live by the stream's `search` frames.
import { useQuery } from '@tanstack/react-query'
import { api } from './client'
import type { components } from './schema.gen'

export type SearchStatus = components['schemas']['SearchStatus']

/** Still the Go server's: nothing keeps it live until Activity moves. */
export function useSearchStatus() {
  return useQuery({
    queryKey: ['search'],
    queryFn: async (): Promise<SearchStatus> => {
      const { data, error } = await api.GET('/search/status')
      if (!data) throw error
      return data
    },
  })
}
