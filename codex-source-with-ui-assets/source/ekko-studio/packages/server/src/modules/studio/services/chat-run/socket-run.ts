import { io, type Socket } from 'socket.io-client'
import { config } from '../../public/config'

export interface SocketRunOptions {
  payload: Record<string, unknown>
  token: string
  profile?: string
  timeoutMs?: number
  includeEvents?: boolean
  maxRecordedEvents?: number
}

export interface SocketRunResult {
  status: number
  body: Record<string, unknown>
}

type ChatRunEvent = Record<string, unknown> & {
  event?: string
  session_id?: string
  run_id?: string
  delta?: string
  output?: string | null
  reasoning?: string | null
  error?: unknown
}

const CHAT_RUN_EVENTS = [
  'run.started',
  'run.queued',
  'message.delta',
  'message.interim',
  'reasoning.delta',
  'thinking.delta',
  'reasoning.available',
  'tool.started',
  'tool.completed',
  'tool.failed',
  'run.completed',
  'run.failed',
  'usage.updated',
  'session.title.updated',
  'approval.requested',
  'approval.resolved',
  'clarify.requested',
  'clarify.resolved',
  'agent.event',
]

function chatRunBaseUrl(): string {
  return (process.env.HERMES_WEB_UI_URL || `http://127.0.0.1:${config.port}`).replace(/\/$/, '')
}

/**
 * Drive one chat run through the local chat-run socket, using an already-issued user JWT.
 * Used by server-initiated runs (inbound hooks) that have no HTTP request context.
 */
export function runChatViaSocket(options: SocketRunOptions): Promise<SocketRunResult> {
  const profile = String(options.profile || 'default').trim() || 'default'
  const timeoutMs = Math.max(1_000, Math.min(options.timeoutMs ?? 900_000, 3_600_000))
  const includeEvents = options.includeEvents === true
  const maxRecorded = Math.max(1, Math.min(options.maxRecordedEvents ?? 200, 2_000))

  return new Promise((resolve) => {
    const events: ChatRunEvent[] = []
    let output = ''
    let reasoning = ''
    let runId = ''
    let sessionId = String(options.payload.session_id || '')
    let settled = false

    const socket: Socket = io(`${chatRunBaseUrl()}/chat-run`, {
      auth: { token: options.token },
      query: { profile },
      transports: ['websocket', 'polling'],
      reconnection: false,
      timeout: 30_000,
    })

    const cleanup = () => {
      clearTimeout(timer)
      socket.removeAllListeners()
      socket.disconnect()
    }

    const finish = (status: number, response: Record<string, unknown>) => {
      if (settled) return
      settled = true
      cleanup()
      resolve({
        status,
        body: {
          ...response,
          session_id: sessionId || undefined,
          run_id: runId || undefined,
          output,
          ...(reasoning ? { reasoning } : {}),
          ...(includeEvents ? { events } : {}),
        },
      })
    }

    const record = (event: ChatRunEvent) => {
      if (!includeEvents) return
      if (events.length >= maxRecorded) events.shift()
      events.push(event)
    }

    const timer = setTimeout(() => {
      finish(504, { ok: false, status: 'timeout', error: `chat-run timed out after ${timeoutMs}ms` })
    }, timeoutMs)

    socket.on('connect_error', (err: Error) => {
      finish(503, { ok: false, status: 'connect_error', error: err.message })
    })

    socket.on('connect', () => {
      socket.emit('run', { ...options.payload, profile })
    })

    for (const eventName of CHAT_RUN_EVENTS) {
      socket.on(eventName, (event: ChatRunEvent = {}) => {
        const tagged = { ...event, event: event.event || eventName }
        record(tagged)
        if (typeof tagged.session_id === 'string' && tagged.session_id) sessionId = tagged.session_id
        if (typeof tagged.run_id === 'string' && tagged.run_id) runId = tagged.run_id
        if (eventName === 'message.delta' && typeof tagged.delta === 'string') output += tagged.delta
        if ((eventName === 'reasoning.delta' || eventName === 'thinking.delta') && typeof tagged.delta === 'string') reasoning += tagged.delta
        if (eventName === 'run.completed') {
          if (typeof tagged.output === 'string' && tagged.output) output = tagged.output
          if (typeof tagged.reasoning === 'string' && tagged.reasoning) reasoning = tagged.reasoning
          finish(200, { ok: true, status: 'completed', event: eventName })
          return
        }
        if (eventName === 'run.failed') {
          finish(500, { ok: false, status: 'failed', event: eventName, error: tagged.error || 'chat-run failed' })
          return
        }
        if (eventName === 'approval.requested' || eventName === 'clarify.requested') {
          finish(409, { ok: false, status: 'requires_action', event: eventName, action: tagged })
        }
      })
    }
  })
}
