import Router from '@koa/router'
import * as ctrl from '../controllers/chat-hooks'
import { requireSuperAdmin } from '../public/auth'

export const chatHookRoutes = new Router()
export const chatHookPublicRoutes = new Router()

chatHookPublicRoutes.post('/hooks/:token', ctrl.receiveHook)

chatHookRoutes.get('/api/studio/hooks/endpoints', requireSuperAdmin, ctrl.listHooks)
chatHookRoutes.post('/api/studio/hooks/endpoints', requireSuperAdmin, ctrl.createHook)
chatHookRoutes.patch('/api/studio/hooks/endpoints/:id', requireSuperAdmin, ctrl.updateHook)
chatHookRoutes.delete('/api/studio/hooks/endpoints/:id', requireSuperAdmin, ctrl.removeHook)
chatHookRoutes.post('/api/studio/hooks/endpoints/:id/rotate', requireSuperAdmin, ctrl.rotateHook)
chatHookRoutes.get('/api/studio/hooks/events', requireSuperAdmin, ctrl.listEvents)
