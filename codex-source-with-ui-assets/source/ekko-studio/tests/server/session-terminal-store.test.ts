import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

describe('session terminal binding (P3-B)', () => {
  let db: any = null

  beforeEach(async () => {
    vi.resetModules()
    const { DatabaseSync } = await import('node:sqlite')
    db = new DatabaseSync(':memory:')
    vi.doMock('../../packages/server/src/modules/studio/infrastructure/database/index', () => ({
      getDb: () => db,
      isSqliteAvailable: () => true,
      getStoragePath: () => ':memory:',
    }))
  })

  afterEach(() => {
    db?.close()
    db = null
    vi.doUnmock('../../packages/server/src/modules/studio/infrastructure/database/index')
    vi.resetModules()
  })

  async function store() {
    return import('../../packages/server/src/modules/studio/repositories/session-terminal-store')
  }

  it('falls back to the conservative server target when nothing was ever chosen', async () => {
    const { resolveSessionTerminal } = await store()
    expect(resolveSessionTerminal({ sessionId: 's1', profile: 'default', sticky: true }))
      .toEqual({ terminal: 'server', from: 'default' })
  })

  it('keeps the run-provided target and records it immediately', async () => {
    const { resolveSessionTerminal, getSessionTerminalBinding } = await store()
    expect(resolveSessionTerminal({ sessionId: 's1', requested: 'hand', deviceId: ' dev-1 ', profile: 'default', sticky: true }))
      .toEqual({ terminal: 'hand', deviceId: 'dev-1', from: 'run' })
    expect(getSessionTerminalBinding('s1')).toMatchObject({
      session_id: 's1', terminal: 'hand', device_id: 'dev-1', profile: 'default',
    })
  })

  it('reuses the last choice when a later run omits terminal', async () => {
    const { resolveSessionTerminal } = await store()
    resolveSessionTerminal({ sessionId: 's1', requested: 'hand', deviceId: 'dev-1', profile: 'default', sticky: true })
    expect(resolveSessionTerminal({ sessionId: 's1', profile: 'default', sticky: true }))
      .toEqual({ terminal: 'hand', deviceId: 'dev-1', from: 'sticky' })
  })

  it('overwrites the record on every switch, so a new target takes effect at once', async () => {
    const { resolveSessionTerminal, getSessionTerminalBinding } = await store()
    resolveSessionTerminal({ sessionId: 's1', requested: 'hand', deviceId: 'dev-1', profile: 'default', sticky: true })
    resolveSessionTerminal({ sessionId: 's1', requested: 'box', profile: 'default', sticky: true })
    expect(getSessionTerminalBinding('s1')).toMatchObject({ terminal: 'box', device_id: null })
    expect(resolveSessionTerminal({ sessionId: 's1', profile: 'default', sticky: true }))
      .toEqual({ terminal: 'box', from: 'sticky' })
  })

  it('does not narrow tools when memory is disabled (workflow / group chat)', async () => {
    const { resolveSessionTerminal } = await store()
    expect(resolveSessionTerminal({ sessionId: 's1', profile: 'default', sticky: false }))
      .toEqual({ terminal: undefined, from: 'none' })
  })

  it('ignores unknown terminal values instead of trusting the client', async () => {
    const { resolveSessionTerminal } = await store()
    expect(resolveSessionTerminal({ sessionId: 's1', requested: 'phone', profile: 'default', sticky: true }))
      .toEqual({ terminal: 'server', from: 'default' })
  })
})
