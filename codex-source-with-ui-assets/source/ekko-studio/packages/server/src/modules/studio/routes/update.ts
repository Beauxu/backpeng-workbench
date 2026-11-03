import Router from '@koa/router'

/**
 * Self-update surface — intentionally empty in this fork.
 *
 * Upstream exposes `/api/studio/update` plus a GitHub "preview" flow that
 * downloads release tags, installs them and restarts the running process. This
 * deployment is maintained in-house, so none of those endpoints are registered:
 * the app never reaches a vendor release channel.
 *
 * The router is kept so existing imports keep resolving.
 */
export const updateRoutes = new Router()