// About: GET /about and GET /about/notices.
import { useQuery } from '@tanstack/react-query'
import { getAbout } from '@contract/updates.ts'
import { api } from './client'
import { call } from './v2'

export function useAbout() {
  return useQuery({ queryKey: ['about'], queryFn: () => call(getAbout) })
}

/** The generated third-party notices, fetched only when the admin opens them. Still the Go server's (docs/PLAN.md). */
export function useNotices(enabled: boolean) {
  return useQuery({
    queryKey: ['about', 'notices'],
    enabled,
    staleTime: Infinity,
    queryFn: async () => {
      const { data, error } = await api.GET('/about/notices', { parseAs: 'text' })
      if (data === undefined) throw error
      return data as string
    },
  })
}
