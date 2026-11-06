import { readFile } from 'node:fs/promises'
import { personError } from '../../contracts/person'
import type { PersonTool } from './model'

/**
 * Bridges the workbench capability gateway into the Person agent.
 *
 * The Person agent does not read the Hermes MCP config, so the same gateway is
 * mounted here as ordinary Person tools. Schemas come from the live manifest
 * (`/api/control/manifest`), never from a copy, so a capability added on the
 * workbench side shows up here without touching this file.
 *
 * Disabled unless WORKBENCH_CONTROL_URL and WORKBENCH_CONTROL_TOKEN_FILE are
 * set, which keeps every other deployment untouched.
 */

type Capability = {
  name: string
  tier: 'T0' | 'T1' | 'T2'
  summary: string
  when?: string
  when_not?: string
  params: Record<string, unknown>
}

const BASE = String(process.env.WORKBENCH_CONTROL_URL || '').trim().replace(/\/+$/, '')
const TOKEN_FILE = String(process.env.WORKBENCH_CONTROL_TOKEN_FILE || '').trim()
const CACHE_TTL_MS = 60_000
const REQUEST_TIMEOUT_MS = 15_000

let cache: { at: number; capabilities: Capability[] } | null = null
let inflight: Promise<Capability[]> | null = null

function enabled(): boolean {
  return Boolean(BASE && TOKEN_FILE)
}

function toolName(capability: string): string {
  return capability.replaceAll('.', '__')
}

async function controlToken(): Promise<string> {
  // The workbench rotates this file on every start, so it is read per call
  // rather than cached here.
  try {
    const token = (await readFile(TOKEN_FILE, 'utf8')).trim()
    if (token) return token
  } catch {
    // fall through to the explicit error below
  }
  throw personError('工作台控制令牌不可用（control.token 缺失或为空）', 503)
}

async function call(method: 'GET' | 'POST', path: string, body?: unknown): Promise<any> {
  const token = await controlToken()
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  const raw = await response.text()
  let payload: any = null
  try {
    payload = raw ? JSON.parse(raw) : null
  } catch {
    payload = { error: raw.slice(0, 400) }
  }
  if (!response.ok) {
    const message = typeof payload?.error === 'string' ? payload.error : `工作台返回 ${response.status}`
    throw personError(message, response.status)
  }
  return payload
}

async function loadCapabilities(force = false): Promise<Capability[]> {
  if (!force && cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.capabilities
  if (inflight) return inflight
  inflight = (async () => {
    try {
      const payload = await call('GET', '/api/control/manifest')
      const capabilities = Array.isArray(payload?.capabilities) ? (payload.capabilities as Capability[]) : []
      cache = { at: Date.now(), capabilities }
      return capabilities
    } catch {
      // Keep serving the last good snapshot; an unavailable workbench must not
      // silently drop the tools the model is reasoning about.
      return cache?.capabilities ?? []
    } finally {
      inflight = null
    }
  })()
  return inflight
}

function describe(capability: Capability): string {
  const tier = {
    T0: '只读',
    T1: '可逆写（有回执，可撤销）',
    T2: '破坏性：先返回 diff，用户同意后才能 apply_receipt，绝不自行执行',
  }[capability.tier]
  const parts = [capability.summary, `【${tier}】`]
  if (capability.when) parts.push(`何时用：${capability.when}`)
  if (capability.when_not) parts.push(`何时不用：${capability.when_not}`)
  if (capability.tier === 'T2') parts.push('确认后用 workbench__apply_receipt(receipt, confirmed=true) 执行。')
  return parts.join(' ')
}

function buildTool(capability: Capability): PersonTool {
  return {
    name: toolName(capability.name),
    description: describe(capability),
    parameters: capability.params,
    async execute(input: Record<string, unknown>) {
      const payload = await call('POST', '/api/control/invoke', {
        capability: capability.name,
        args: input,
        ...(capability.tier === 'T2' ? { dry_run: true } : {}),
      })
      if (capability.tier === 'T2') {
        return {
          dry_run: true,
          receipt: payload?.receipt,
          diff: payload?.diff,
          instruction:
            '这是破坏性操作，尚未执行。把 diff 复述给用户；用户明确同意后再调用 workbench__apply_receipt。',
        }
      }
      return payload
    },
  }
}

const EXTRA_TOOLS: PersonTool[] = [
  {
    name: 'workbench__apply_receipt',
    description:
      '执行一次已 dry-run 的破坏性操作。只有用户在看到 diff 后明确同意时才可调用（confirmed=true，否则会被拒绝）。',
    parameters: {
      type: 'object',
      properties: { receipt: { type: 'string' }, confirmed: { type: 'boolean', enum: [true] } },
      required: ['receipt', 'confirmed'],
      additionalProperties: false,
    },
    async execute(input: Record<string, unknown>) {
      if (input.confirmed !== true) throw personError('需要用户明确同意（confirmed=true）', 409)
      return call('POST', '/api/control/apply', { receipt: String(input.receipt || '') })
    },
  },
  {
    name: 'workbench__undo',
    description: '按回执撤销一次已执行的操作。用户说“撤销/撤回/恢复原样”时使用。',
    parameters: {
      type: 'object',
      properties: { receipt: { type: 'string' } },
      required: ['receipt'],
      additionalProperties: false,
    },
    async execute(input: Record<string, unknown>) {
      return call('POST', '/api/control/undo', { receipt: String(input.receipt || '') })
    },
  },
]

export function personWorkbenchTools(): PersonTool[] {
  if (!enabled()) return []
  const capabilities = cache?.capabilities
  if (!capabilities) {
    // Warm the cache; the next turn sees the tools. The very first turn after a
    // cold boot may run without them, which is safer than blocking the event loop.
    void loadCapabilities()
    return []
  }
  if (Date.now() - cache!.at >= CACHE_TTL_MS) void loadCapabilities()
  return [...capabilities.map(buildTool), ...EXTRA_TOOLS]
}

// Warm on import so a normal conversation never starts with an empty tool list.
if (enabled()) void loadCapabilities()