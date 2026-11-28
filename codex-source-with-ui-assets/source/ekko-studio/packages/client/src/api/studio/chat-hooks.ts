import { request } from '../client'

export interface ChatHookEndpoint {
  id: string
  name: string
  token_prefix: string
  session_id: string
  profile: string
  prompt_template: string
  default_kind: string
  enabled: boolean
  rate_limit_per_min: number
  last_used_at: number
  created_at: number
  updated_at: number
}

export interface ChatHookEndpointInput {
  name: string
  session_id: string
  profile?: string
  prompt_template?: string
  default_kind?: string
  enabled?: boolean
  rate_limit_per_min?: number
}

export interface ChatHookSecret {
  endpoint: ChatHookEndpoint
  token: string
  url: string
  example?: string
}

export interface ChatHookEvent {
  id: string
  hook_id: string
  kind: string
  source: string
  event_id: string
  status: string
  run_id: string
  session_id: string
  error: string
  prompt_chars: number
  created_at: number
}

export async function fetchChatHookEndpoints(): Promise<ChatHookEndpoint[]> {
  const result = await request<{ endpoints: ChatHookEndpoint[] }>('/api/studio/hooks/endpoints')
  return result.endpoints
}

export async function createChatHookEndpoint(input: ChatHookEndpointInput): Promise<ChatHookSecret> {
  return request<ChatHookSecret>('/api/studio/hooks/endpoints', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export async function updateChatHookEndpoint(
  id: string,
  input: Partial<ChatHookEndpointInput>,
): Promise<ChatHookEndpoint | null> {
  const result = await request<{ endpoint: ChatHookEndpoint | null }>(
    `/api/studio/hooks/endpoints/${encodeURIComponent(id)}`,
    { method: 'PATCH', body: JSON.stringify(input) },
  )
  return result.endpoint
}

export async function deleteChatHookEndpoint(id: string): Promise<void> {
  await request(`/api/studio/hooks/endpoints/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export async function rotateChatHookToken(id: string): Promise<ChatHookSecret> {
  return request<ChatHookSecret>(`/api/studio/hooks/endpoints/${encodeURIComponent(id)}/rotate`, {
    method: 'POST',
  })
}

export async function fetchChatHookEvents(hookId?: string, limit = 50): Promise<ChatHookEvent[]> {
  const params = new URLSearchParams()
  if (hookId) params.set('hook_id', hookId)
  params.set('limit', String(limit))
  const result = await request<{ events: ChatHookEvent[] }>(`/api/studio/hooks/events?${params.toString()}`)
  return result.events
}
