import { readStudioPackageInfo } from './package-info'
import type { StudioHealthDependencies } from '../contracts/health'

declare const __APP_VERSION__: string

/**
 * Health surface for the Studio shell.
 *
 * The upstream build polls the npm registry for a newer release and surfaces an
 * "update available" banner. This fork is maintained in-house, so that check is
 * removed entirely: nothing here talks to a vendor release channel.
 */
export class StudioHealthService {
  private readonly packageInfo = readStudioPackageInfo()
  private readonly localVersion = typeof __APP_VERSION__ !== 'undefined'
    ? __APP_VERSION__
    : this.packageInfo?.version || ''

  constructor(private readonly dependencies: StudioHealthDependencies) {}

  async snapshot() {
    const rawVersion = await this.dependencies.getPrimaryAgentVersion()
    const primaryAgentVersion = rawVersion.split('\n')[0].replace('Hermes Agent ', '') || ''
    const agentBridge = await this.dependencies.getPrimaryAgentBridgeHealth()

    return {
      status: 'ok',
      platform: this.dependencies.platform,
      version: primaryAgentVersion,
      gateway: 'running',
      webui_version: this.localVersion,
      node_version: process.versions.node,
      agent_bridge: agentBridge,
      is_docker: this.dependencies.isDockerContainer(),
    }
  }
}