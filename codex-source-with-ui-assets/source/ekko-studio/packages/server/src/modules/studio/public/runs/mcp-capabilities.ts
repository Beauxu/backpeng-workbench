/** Studio guidance follows configured toolsets, including lazily loaded MCPs. */
export interface StudioMcpCapabilities {
  api: boolean
  browser: boolean
  devices: boolean
  use: boolean
  interaction: boolean
  workbench: boolean
}

export function studioMcpCapabilities(servers: unknown): StudioMcpCapabilities {
  const capabilities: StudioMcpCapabilities = {
    api: false, browser: false, devices: false, use: false, interaction: false,
    workbench: false,
  }
  if (!servers || typeof servers !== 'object' || Array.isArray(servers)) return capabilities
  for (const [name, value] of Object.entries(servers)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue
    const server = value as Record<string, any>
    if (server.enabled === false || server.disabled === true) continue
    if (name === 'workbench-control') {
      capabilities.workbench = true
      continue
    }
    const match = /^(?:ekko|hermes)-studio-(api|browser|devices|use|interaction|plan)$/.exec(name)
    const toolset = match?.[1]
    if (toolset) capabilities[toolset === 'plan' ? 'interaction' : toolset as keyof StudioMcpCapabilities] = true
  }
  return capabilities
}
