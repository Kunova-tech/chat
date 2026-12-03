import { useQuery } from '@tanstack/react-query'
import { api } from './client'

export function useServerHealth() {
  return useQuery({
    queryKey: ['health'],
    queryFn: () => api<{ status: string }>('/actuator/health'),
    refetchInterval: 30_000,
    retry: false,
  })
}
