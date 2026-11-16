import { randomUUID } from 'node:crypto'
import {
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { DEFAULT_TOOL_APPROVAL_TIMEOUT_MS } from '../config'
import { computerUseApproval } from './computer-use/policy'
import type {
  AgentToolApprovalChoice,
  AgentToolApprovalRequest,
  AgentToolAuthorizationDecision,
  AgentToolAuthorizer,
  AgentToolContext,
} from './types'

const MAX_APPROVAL_PREVIEW_CHARS = 4_000
const MAX_TRACKED_APPROVAL_SESSIONS = 1_024
const APPROVAL_CHOICES: AgentToolApprovalChoice[] = ['once', 'session', 'always', 'deny']

export interface ToolApprovalRequirement {
  key: string
  command: string
  description: string
}

export interface EkkoToolApprovalServiceOptions {
  configPath: string
  enabled?: boolean
  timeoutMs?: number
}

interface JsonRecord {
  [key: string]: unknown
}

interface DangerousCommandRule {
  key: string
  description: string
  matches: (command: string, executable: string, args: string[]) => boolean
}

const DANGEROUS_COMMAND_RULES: DangerousCommandRule[] = [
  commandRule('terminal:delete', 'deletes files or directories', ['rm', 'rmdir', 'unlink', 'shred', 'del', 'erase']),
  commandRule('terminal:privilege', 'runs with elevated privileges', ['sudo', 'su', 'doas']),
  commandRule('terminal:filesystem', 'changes disks, filesystems, ownership, or broad permissions', [
    'mkfs',
    'fdisk',
    'parted',
    'diskutil',
    'dd',
    'chown',
    'chgrp',
  ]),
  commandRule('terminal:process', 'stops or forcefully controls processes', [
    'kill',
    'killall',
    'pkill',
    'taskkill',
  ]),
  commandRule('terminal:system-service', 'stops, restarts, disables, or powers down system services', [
    'shutdown',
    'reboot',
    'poweroff',
    'halt',
  ]),
  commandRule('terminal:shell', 'executes arbitrary shell source', [
    'sh',
    'bash',
    'zsh',
    'dash',
    'ksh',
    'fish',
    'cmd',
    'powershell',
    'pwsh',
    'osascript',
  ]),
  {
    key: 'terminal:inline-code',
    description: 'executes inline source code through a language runtime',
    matches: (_command, executable, args) => (
      ['node', 'nodejs', 'python', 'python3', 'py', 'ruby', 'perl', 'php'].includes(executable) &&
      args.some(argument => ['-c', '-e', '--eval', '-command', '-encodedcommand'].includes(argument.toLowerCase()))
    ),
  },
  {
    key: 'terminal:git-destructive',
    description: 'can discard local work or rewrite Git history',
    matches: (command, executable) => executable === 'git' && (
      /\bgit\s+reset\s+--h(?:a(?:r(?:d)?)?)?\b/i.test(command) ||
      /\bgit\s+clean\b[^;&|\n]*\s-[a-z]*f/i.test(command) ||
      /\bgit\s+push\b[^;&|\n]*(?:--force(?:-with-lease)?|-f\b)/i.test(command) ||
      /\bgit\s+branch\b[^;&|\n]*(?:-D\b|--delete\b[^;&|\n]*--force\b|--force\b[^;&|\n]*--delete\b)/i.test(command)
    ),
  },
  {
    key: 'terminal:container-lifecycle',
    description: 'stops, restarts, kills, or removes containers',
    matches: (command, executable) => (
      ['docker', 'podman', 'docker-compose'].includes(executable) &&
      /\b(?:stop|restart|kill|down|rm|rmi|system\s+prune|volume\s+rm)\b/i.test(command)
    ),
  },
  {
    key: 'terminal:service-control',
    description: 'stops, restarts, disables, or unloads a service',
    matches: (command, executable) => (
      ['systemctl', 'service', 'launchctl'].includes(executable) &&
      /\b(?:stop|restart|disable|mask|unload|bootout|kickstart|remove)\b/i.test(command)
    ),
  },
  {
    key: 'terminal:database-destructive',
    description: 'contains a destructive database operation',
    matches: command => (
      /\bDROP\s+(?:TABLE|DATABASE|SCHEMA)\b/i.test(command) ||
      /\bTRUNCATE\s+(?:TABLE\s+)?\S+/i.test(command) ||
      /\bDELETE\s+FROM\b(?![^\n]*\bWHERE\b)/i.test(command)
    ),
  },
  {
    key: 'terminal:remote-shell',
    description: 'opens a remote shell or executes a command on a remote host',
    matches: (_command, executable) => ['ssh', 'mosh'].includes(executable),
  },
  {
    key: 'terminal:package-publish',
    description: 'publishes or removes a package from a registry',
    matches: (command, executable) => (
      ['npm', 'pnpm', 'yarn', 'bun', 'pip', 'pip3', 'twine'].includes(executable) &&
      /\b(?:publish|unpublish|yank)\b/i.test(command)
    ),
  },
]

/**
 * Central authorization state for Ekko tool calls.
 *
 * Session approvals stay in memory. Permanent approvals are the only runtime
 * setting read from and written back to the global Ekko config.
 */
export class EkkoToolApprovalService {
  readonly authorize: AgentToolAuthorizer
  private readonly configPath: string
  private readonly enabled: boolean
  private readonly timeoutMs: number
  private readonly permanentAllow = new Set<string>()
  private readonly sessionAllow = new Map<string, Set<string>>()
  private readonly sessionMode = new Map<string, boolean>()

  constructor(options: EkkoToolApprovalServiceOptions) {
    this.configPath = options.configPath
    this.enabled = options.enabled !== false
    this.timeoutMs = positiveInteger(options.timeoutMs, DEFAULT_TOOL_APPROVAL_TIMEOUT_MS)
    for (const key of readPermanentAllowlist(this.configPath)) this.permanentAllow.add(key)
    this.authorize = this.authorizeToolCall.bind(this)
  }

  /**
   * Per-session approval override: true = ask before sensitive calls,
   * false = auto-approve for that session only. Falls back to the global flag.
   */
  setSessionEnabled(sessionId: string, enabled: boolean): void {
    const id = String(sessionId || '').trim()
    if (!id) return
    this.sessionMode.set(id, enabled)
  }

  isSessionEnabled(sessionId: string, fallback = true): boolean {
    const id = String(sessionId || '').trim()
    return id && this.sessionMode.has(id) ? this.sessionMode.get(id)! : fallback
  }

  permanentAllowlist(): string[] {
    return [...this.permanentAllow].sort()
  }

  sessionAllowlist(sessionId: string): string[] {
    return [...(this.sessionAllow.get(sessionId) || [])].sort()
  }

  clearSession(sessionId: string): void {
    this.sessionAllow.delete(sessionId)
  }

  private async authorizeToolCall(
    toolName: string,
    input: Record<string, unknown>,
    context: AgentToolContext = {},
  ): Promise<AgentToolAuthorizationDecision> {
    if (!this.isSessionEnabled(String(context.sessionId || '').trim(), this.enabled)) {
      return { approved: true, scope: 'safe' }
    }
    const requirement = toolApprovalRequirement(toolName, input)
    if (!requirement) return { approved: true, scope: 'safe' }

    if (this.permanentAllow.has(requirement.key)) {
      return approvedDecision('always', requirement)
    }

    const sessionId = String(context.sessionId || '').trim()
    if (sessionId && this.sessionAllow.get(sessionId)?.has(requirement.key)) {
      this.touchSession(sessionId)
      return approvedDecision('session', requirement)
    }

    if (!context.requestToolApproval) {
      return deniedDecision(
        requirement,
        `Tool call requires approval, but no interactive approval handler is available: ${requirement.description}.`,
      )
    }

    const request: AgentToolApprovalRequest = {
      approvalId: randomUUID(),
      toolName,
      key: requirement.key,
      command: requirement.command,
      description: requirement.description,
      choices: [...APPROVAL_CHOICES],
      allowPermanent: true,
      timeoutMs: this.timeoutMs,
    }

    let choice: AgentToolApprovalChoice
    try {
      choice = normalizeApprovalChoice(await context.requestToolApproval(request))
    } catch (error) {
      return deniedDecision(
        requirement,
        `Tool approval failed: ${error instanceof Error ? error.message : String(error)}`,
      )
    }

    if (choice === 'deny') {
      return deniedDecision(requirement, `User denied the tool call: ${requirement.description}.`)
    }
    if (choice === 'session') {
      if (!sessionId) {
        return deniedDecision(requirement, 'Session approval requires a session id.')
      }
      this.rememberSessionApproval(sessionId, requirement.key)
      return approvedDecision('session', requirement)
    }
    if (choice === 'always') {
      try {
        persistPermanentApproval(this.configPath, requirement.key)
        this.permanentAllow.add(requirement.key)
      } catch (error) {
        return deniedDecision(
          requirement,
          `Permanent approval could not be saved: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
      return approvedDecision('always', requirement)
    }
    return approvedDecision('once', requirement)
  }

  private rememberSessionApproval(sessionId: string, key: string): void {
    const approvals = this.sessionAllow.get(sessionId) || new Set<string>()
    approvals.add(key)
    this.sessionAllow.delete(sessionId)
    this.sessionAllow.set(sessionId, approvals)
    if (this.sessionAllow.size > MAX_TRACKED_APPROVAL_SESSIONS) {
      const oldest = this.sessionAllow.keys().next().value
      if (oldest) this.sessionAllow.delete(oldest)
    }
  }

  private touchSession(sessionId: string): void {
    const approvals = this.sessionAllow.get(sessionId)
    if (!approvals) return
    this.sessionAllow.delete(sessionId)
    this.sessionAllow.set(sessionId, approvals)
  }
}

/**
 * hand：用户自己电脑上的执行端。工具由工作台能力中枢代理暴露，模型可见名是
 * `hand__<method>`（协议层可能再包一层 `mcp__<server>__`）。
 *
 * 分级：读类（截图 / 列设备 / 列目录 / 读文件）没有副作用，每张截图都弹卡会把审批
 * 变成噪音，直接放行；写与执行类（写文件 / 跑命令 / 点按输入）一律要问，
 * key 按方法分组，所以会话内「都允许」只放行同一类动作，不会顺带放开脚本执行。
 */
const HAND_AUTO_APPROVED_METHODS = new Set(['screenshot', 'list_devices', 'fs_list', 'fs_read', 'app_list'])

function handCommandPreview(method: string, input: Record<string, unknown>): string {
  const pick = (key: string): string => String(input[key] ?? '').trim()
  switch (method) {
    case 'fs_list':
    case 'fs_read':
    case 'fs_write':
      return pick('path')
    case 'script_run': {
      const cwd = pick('cwd')
      const script = pick('script')
      return cwd ? `${script}  (cwd: ${cwd})` : script
    }
    case 'input_click':
      return `${pick('x')},${pick('y')}`
    case 'input_type':
      return pick('text')
    case 'input_key':
      return pick('keys')
    default:
      return ''
  }
}

function handApprovalRequirement(
  toolName: string,
  input: Record<string, unknown>,
): ToolApprovalRequirement | undefined {
  const match = /^(?:mcp__[A-Za-z0-9_]+__)?hand__([A-Za-z0-9_]+)$/.exec(toolName)
  if (!match) return undefined
  const method = match[1]
  if (HAND_AUTO_APPROVED_METHODS.has(method)) return undefined
  const device = String(input.device ?? '').trim()
  const detail = handCommandPreview(method, input)
  return {
    key: `hand:${method}`,
    command: limitPreview(`@${device || '我的电脑'} · hand.${method}${detail ? ` ${detail}` : ''}`),
    description: `runs hand.${method} on the user's own computer`,
  }
}

/**
 * server：工作台这台服务器自己的 shell，由能力中枢外的独立 MCP server 暴露，
 * 模型可见名是 `server__<method>`。
 *
 * 分级和 hand 一致：`server__info` 只读免问；`server__exec` 能改配置、重启服务、
 * 读写任意文件，一律弹卡。key 按方法分组，会话内「都允许」只放开 exec 这一类。
 */
const SERVER_AUTO_APPROVED_METHODS = new Set(['info'])

function serverApprovalRequirement(
  toolName: string,
  input: Record<string, unknown>,
): ToolApprovalRequirement | undefined {
  const match = /^(?:mcp__[A-Za-z0-9_-]+__)?server__([A-Za-z0-9_]+)$/.exec(toolName)
  if (!match) return undefined
  const method = match[1]
  if (SERVER_AUTO_APPROVED_METHODS.has(method)) return undefined
  const command = String(input.command ?? '').trim()
  const cwd = String(input.cwd ?? '').trim()
  const detach = input.detach === true ? ' [detach]' : ''
  const detail = command ? `${command}${cwd && cwd !== '/' ? `  (cwd: ${cwd})` : ''}${detach}` : ''
  return {
    key: `server:${method}`,
    command: limitPreview(`@服务器 · server.${method}${detail ? ` ${detail}` : ''}`),
    description: `runs server.${method} on the workbench host`,
  }
}

/**
 * box：云电脑（Simular box）的 37 个工具，经 box_bridge.py 转发。
 *
 * 和 hand 同一套分级：只有明确只读的放行（看屏、读文件、列目录、查账单、快照列表），
 * 其余一律弹卡 —— 包括 shell / script_run / 写文件 / 点按输入 / 删机器。
 * 注意 box 的工具名不带前缀（叫 `shell` 而不是 `box_shell`），所以判定看 server 名。
 */
const BOX_AUTO_APPROVED_METHODS = new Set([
  'read_file',
  'list_dir',
  'screenshot',
  'computer_state',
  'box_list',
  'box_status',
  'box_snapshots',
  'box_approvals',
  'box_view',
  'usage',
  'billing',
  'browser_snapshot',
  'browser_read',
  'browser_tabs',
  'desk',
])

function boxCommandPreview(method: string, input: Record<string, unknown>): string {
  const pick = (key: string): string => String(input[key] ?? '').trim()
  if (method === 'shell' || method === 'script_run') return pick('command') || pick('script')
  if (method === 'browser_navigate') return pick('url')
  return pick('path') || pick('url') || pick('text') || ''
}

function boxApprovalRequirement(
  toolName: string,
  input: Record<string, unknown>,
): ToolApprovalRequirement | undefined {
  const match = /^(?:mcp__[A-Za-z0-9_-]+__)?box__(.+)$/.exec(toolName)
  if (!match) return undefined
  const method = match[1]
  if (BOX_AUTO_APPROVED_METHODS.has(method)) return undefined
  const detail = boxCommandPreview(method, input)
  return {
    key: `box:${method}`,
    command: limitPreview(`@云电脑 · box.${method}${detail ? ` ${detail}` : ''}`),
    description: `runs box.${method} on the cloud computer`,
  }
}

export function toolApprovalRequirement(
  toolName: string,
  input: Record<string, unknown>,
): ToolApprovalRequirement | undefined {
  if (toolName === 'computer_use') return computerUseApproval(input)
  if (toolName.includes('hand__')) return handApprovalRequirement(toolName, input)
  if (toolName.includes('server__')) return serverApprovalRequirement(toolName, input)
  if (toolName.includes('box__')) return boxApprovalRequirement(toolName, input)
  if (toolName === 'ekko_repair_database' && input.strategy === 'rebuild') {
    return {
      key: 'ekko:database-rebuild',
      command: 'ekko_repair_database strategy=rebuild',
      description: 'quarantines and rebuilds the persistent Ekko database',
    }
  }
  if (toolName === 'code_exec') {
    const language = String(input.language || '').trim().toLowerCase()
    if (language !== 'node' && language !== 'python') return undefined
    const code = String(input.code || '')
    return {
      key: `code_exec:${language}`,
      command: limitPreview(`${language}\n${code}`),
      description: `executes arbitrary ${language === 'node' ? 'Node.js' : 'Python'} code`,
    }
  }
  if (toolName !== 'terminal_exec') return undefined

  const command = String(input.command || '').trim()
  if (!command) return undefined
  const args = Array.isArray(input.args) ? input.args.map(value => String(value)) : []
  const normalized = normalizeTerminalInvocation(command, args)
  const display = formatCommand(normalized.command, normalized.args)
  const effective = unwrapTerminalInvocation(normalized.command, normalized.args)
  const executable = executableName(effective.command)
  const rule = DANGEROUS_COMMAND_RULES.find(candidate =>
    candidate.matches(display, executable, effective.args),
  )
  if (!rule) return undefined
  return {
    key: rule.key,
    command: limitPreview(display),
    description: rule.description,
  }
}

function unwrapTerminalInvocation(
  command: string,
  args: string[],
): { command: string; args: string[] } {
  let currentCommand = command
  let currentArgs = [...args]
  for (let depth = 0; depth < 4; depth += 1) {
    const executable = executableName(currentCommand)
    if (executable === 'env') {
      while (
        currentArgs.length &&
        (currentArgs[0].startsWith('-') || /^[A-Za-z_][A-Za-z0-9_]*=/.test(currentArgs[0]))
      ) {
        currentArgs.shift()
      }
    } else if (executable === 'command' || executable === 'exec' || executable === 'nohup') {
      while (currentArgs[0]?.startsWith('-')) currentArgs.shift()
    } else if (executable === 'nice') {
      while (currentArgs.length && (
        currentArgs[0].startsWith('-') ||
        /^-?\d+$/.test(currentArgs[0])
      )) {
        currentArgs.shift()
      }
    } else {
      break
    }
    const nextCommand = currentArgs.shift()
    if (!nextCommand) break
    currentCommand = nextCommand
  }
  return { command: currentCommand, args: currentArgs }
}

function commandRule(
  key: string,
  description: string,
  executables: string[],
): DangerousCommandRule {
  const allowed = new Set(executables)
  return {
    key,
    description,
    matches: (_command, executable) => allowed.has(executable),
  }
}

function normalizeTerminalInvocation(
  command: string,
  args: string[],
): { command: string; args: string[] } {
  if (args.length || !/\s/.test(command)) return { command, args }
  const parts = splitCommandLine(command)
  return parts.length > 1
    ? { command: parts[0], args: parts.slice(1) }
    : { command, args }
}

function splitCommandLine(command: string): string[] {
  const parts: string[] = []
  let current = ''
  let quote: '"' | "'" | undefined
  let escaped = false
  for (const character of command.trim()) {
    if (escaped) {
      current += character
      escaped = false
    } else if (character === '\\' && process.platform !== 'win32') {
      escaped = true
    } else if (quote) {
      if (character === quote) quote = undefined
      else current += character
    } else if (character === '"' || character === "'") {
      quote = character
    } else if (/\s/.test(character)) {
      if (current) {
        parts.push(current)
        current = ''
      }
    } else {
      current += character
    }
  }
  if (escaped) current += '\\'
  if (current) parts.push(current)
  return parts
}

function executableName(command: string): string {
  return basename(command).toLowerCase().replace(/\.(?:exe|cmd|bat)$/i, '')
}

function formatCommand(command: string, args: string[]): string {
  return [command, ...args].map(formatCommandToken).join(' ')
}

function formatCommandToken(value: string): string {
  return /^[a-z0-9_./:@%+=,-]+$/i.test(value) ? value : JSON.stringify(value)
}

function limitPreview(value: string): string {
  if (value.length <= MAX_APPROVAL_PREVIEW_CHARS) return value
  return `${value.slice(0, MAX_APPROVAL_PREVIEW_CHARS)}\n… (truncated)`
}

function normalizeApprovalChoice(value: unknown): AgentToolApprovalChoice {
  return APPROVAL_CHOICES.includes(value as AgentToolApprovalChoice)
    ? value as AgentToolApprovalChoice
    : 'deny'
}

function approvedDecision(
  scope: 'once' | 'session' | 'always',
  requirement: ToolApprovalRequirement,
): AgentToolAuthorizationDecision {
  return {
    approved: true,
    scope,
    key: requirement.key,
    description: requirement.description,
  }
}

function deniedDecision(
  requirement: ToolApprovalRequirement,
  error: string,
): AgentToolAuthorizationDecision {
  return {
    approved: false,
    scope: 'denied',
    key: requirement.key,
    description: requirement.description,
    error,
  }
}

function positiveInteger(value: unknown, fallback: number): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback
}

function readPermanentAllowlist(configPath: string): string[] {
  try {
    const config = parseJsonRecord(readFileSync(configPath, 'utf8'))
    const tools = parseJsonRecord(config.tools)
    const approvals = parseJsonRecord(tools.approvals)
    return Array.isArray(approvals.permanentAllow)
      ? approvals.permanentAllow
        .map(value => String(value || '').trim())
        .filter(Boolean)
      : []
  } catch {
    return []
  }
}

function persistPermanentApproval(configPath: string, key: string): void {
  const config = parseJsonRecord(readFileSync(configPath, 'utf8'))
  const tools = parseJsonRecord(config.tools)
  const approvals = parseJsonRecord(tools.approvals)
  const permanentAllow = new Set(
    Array.isArray(approvals.permanentAllow)
      ? approvals.permanentAllow.map(value => String(value || '').trim()).filter(Boolean)
      : [],
  )
  permanentAllow.add(key)
  approvals.enabled = approvals.enabled !== false
  approvals.timeoutMs = positiveInteger(approvals.timeoutMs, DEFAULT_TOOL_APPROVAL_TIMEOUT_MS)
  approvals.permanentAllow = [...permanentAllow].sort()
  tools.approvals = approvals
  config.tools = tools

  const temporaryPath = join(dirname(configPath), `.config-${randomUUID()}.tmp`)
  const serialized = `${JSON.stringify(config, null, 2)}\n`
  try {
    writeFileSync(temporaryPath, serialized, {
      encoding: 'utf8',
      flag: 'wx',
      mode: 0o600,
    })
    try {
      renameSync(temporaryPath, configPath)
    } catch {
      // Windows may not replace an existing destination with rename. Keep the
      // atomic path where supported and fall back to a direct structured write.
      writeFileSync(configPath, serialized, { encoding: 'utf8', mode: 0o600 })
    }
  } finally {
    rmSync(temporaryPath, { force: true })
  }
}

function parseJsonRecord(value: unknown): JsonRecord {
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
  return parsed as JsonRecord
}
