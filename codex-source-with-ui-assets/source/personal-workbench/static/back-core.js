/* BACK Protocol v3 — 前端插件内核（阶段1）.
 *
 * 纯 ES module，无外部依赖。所有基础能力都通过插件上下文 ctx 暴露：
 *   - services：ctx.provide / ctx.inject，随插件生命周期回收
 *   - events：ctx.on / ctx.emit，随插件作用域自动解绑
 *   - slots：ctx.slot(name, def)，由外壳的 [data-back-slot] 宿主渲染
 *   - cleanup：ctx.onCleanup，插件停用或卡片卸载时逆序执行
 *   - plugins：v3 插件（apply）+ v2 模块适配器（registerV2 / mountCard）
 *
 * 注意：本文件被 app.js 与 module-canvas.js 通过严格相同的 URL（?v=20261216a）
 * 引用，确保浏览器里只有一个内核实例。升级版本号时必须同步修改两处。
 */
export const BACK_PROTOCOL = 'back/3';

export function defineBackPlugin(def = {}) {
  if (!def || typeof def.id !== 'string' || !def.id.trim()) {
    throw new Error('BACK plugin requires an id');
  }
  const plugin = { ...def, id: def.id.trim(), protocol: def.protocol || BACK_PROTOCOL };
  if (plugin.requires && !Array.isArray(plugin.requires)) plugin.requires = [plugin.requires];
  return plugin;
}

export function createBackCore() {
  const services = new Map();
  const slots = new Map(); // name -> Map(itemId -> slotDef)
  const listeners = new Map(); // event -> Set(handler)
  const plugins = new Map(); // id -> record
  const icons = new Map();
  const messages = new Map(); // locale -> { key: text }
  const slotHosts = new Set(); // { host, name, args, render }
  const hostIndex = new WeakMap(); // host -> entry
  let locale = 'zh-CN';
  let seq = 0;

  function assertEvent(event) {
    if (typeof event !== 'string' || !/^[a-z0-9][a-z0-9._-]*$/i.test(event)) {
      throw new Error(`Invalid BACK event: ${String(event)}`);
    }
  }

  function createScope() {
    const disposers = new Set();
    let disposed = false;
    return {
      add(fn) {
        if (typeof fn !== 'function') return () => {};
        if (disposed) {
          try { fn(); } catch (error) { console.warn('[back] cleanup after dispose failed', error); }
          return () => {};
        }
        disposers.add(fn);
        return () => disposers.delete(fn);
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        for (const fn of [...disposers].reverse()) {
          try { fn(); } catch (error) { console.warn('[back] cleanup failed', error); }
        }
        disposers.clear();
      },
      get disposed() { return disposed; },
      get size() { return disposers.size; },
    };
  }

  function provide(name, value) {
    if (!name) throw new Error('BACK service requires a name');
    services.set(name, value);
    return () => {
      if (services.get(name) === value) services.delete(name);
    };
  }

  function service(name) {
    return services.has(name) ? services.get(name) : null;
  }

  function on(event, handler) {
    assertEvent(event);
    if (typeof handler !== 'function') throw new Error('BACK event listener must be a function');
    let set = listeners.get(event);
    if (!set) { set = new Set(); listeners.set(event, set); }
    set.add(handler);
    return () => {
      set.delete(handler);
      if (!set.size) listeners.delete(event);
    };
  }

  function once(event, handler) {
    let off = () => {};
    off = on(event, (payload) => { off(); handler(payload); });
    return off;
  }

  function emit(event, payload) {
    assertEvent(event);
    const set = listeners.get(event);
    if (!set) return 0;
    let count = 0;
    for (const handler of [...set]) {
      try { handler(payload); count += 1; } catch (error) { console.error('[back] listener failed', event, error); }
    }
    return count;
  }

  function slot(name, def = {}) {
    if (!name) throw new Error('BACK slot requires a name');
    const itemId = def.id || `${def.pluginId || 'anon'}-${++seq}`;
    let bucket = slots.get(name);
    if (!bucket) { bucket = new Map(); slots.set(name, bucket); }
    const item = {
      ...def,
      id: itemId,
      order: Number.isFinite(def.order) ? def.order : 0,
    };
    bucket.set(itemId, item);
    refreshSlots(name);
    emit('slot.changed', { name, action: 'add', id: itemId });
    return () => {
      const current = slots.get(name);
      if (!current || current.get(itemId) !== item) return;
      current.delete(itemId);
      if (!current.size) slots.delete(name);
      refreshSlots(name);
      emit('slot.changed', { name, action: 'remove', id: itemId });
    };
  }

  function slotDefinitions(name) {
    const bucket = slots.get(name);
    if (!bucket) return [];
    return [...bucket.values()].sort((a, b) => (a.order - b.order) || String(a.id).localeCompare(String(b.id)));
  }

  function renderSlot(name, host, args = {}) {
    if (!host) return () => {};
    host.dataset.backSlot = name;
    const entry = { host, name, args: { ...args } };
    const render = () => {
      host.replaceChildren();
      for (const def of slotDefinitions(name)) {
        let out = null;
        try {
          out = typeof def.render === 'function' ? def.render(entry.args, { kernel: api, pluginId: def.pluginId }) : def.element;
        } catch (error) {
          console.error('[back] slot render failed', name, def.id, error);
          continue;
        }
        if (out === null || out === undefined) continue;
        const wrap = document.createElement('div');
        wrap.className = 'back-slot-item';
        wrap.dataset.backSlotItem = def.id;
        if (out instanceof Node) wrap.append(out);
        else wrap.textContent = String(out);
        host.append(wrap);
      }
      host.hidden = host.childElementCount === 0;
    };
    entry.render = render;
    slotHosts.add(entry);
    hostIndex.set(host, entry);
    render();
    return () => {
      slotHosts.delete(entry);
      if (hostIndex.get(host) === entry) hostIndex.delete(host);
    };
  }

  function mountSlots(root = document, args = {}) {
    if (!root || typeof root.querySelectorAll !== 'function') return;
    for (const host of root.querySelectorAll('[data-back-slot]')) {
      const name = host.dataset.backSlot;
      if (!name) continue;
      const previous = hostIndex.get(host);
      if (previous && previous.name === name) {
        Object.assign(previous.args, args);
        continue;
      }
      if (previous) slotHosts.delete(previous);
      renderSlot(name, host, args);
    }
  }

  function refreshSlots(name) {
    for (const entry of [...slotHosts]) {
      if (!entry.host.isConnected && entry.host !== document.body) {
        slotHosts.delete(entry);
        continue;
      }
      if (!name || entry.name === name) entry.render();
    }
  }

  function context(base = {}, meta = {}) {
    const scope = meta.scope || createScope();
    const pluginId = meta.pluginId || base.pluginId || 'anonymous';
    const ctx = {
      ...base,
      pluginId,
      back: api,
      kernel: api,
      locale: base.locale || locale,
      t: (key, vars) => api.t(key, vars),
      icon: (name) => api.icon(name) || (typeof base.icon === 'function' ? base.icon(name) : ''),
      service,
      inject: service,
      emit,
      on(event, handler) { return scope.add(on(event, handler)); },
      once(event, handler) { const off = once(event, handler); scope.add(off); return off; },
      provide(name, value) { return scope.add(provide(name, value)); },
      slot(name, def = {}) { return scope.add(slot(name, { ...def, pluginId, id: def.id || pluginId })); },
      onCleanup(fn) { return scope.add(fn); },
      cleanup: scope.add,
      dispose: () => scope.dispose(),
      get disposed() { return scope.disposed; },
      scope,
    };
    return ctx;
  }

  function registerPlugin(input, base = {}) {
    const plugin = defineBackPlugin(typeof input === 'function' ? input() : input);
    const existing = plugins.get(plugin.id);
    if (existing && existing.active) return existing;

    const ctx = context(base, { pluginId: plugin.id });
    let record;
    const dispose = () => {
      if (!record || record.disposed) return;
      record.disposed = true;
      record.active = false;
      ctx.scope.dispose();
      if (plugins.get(plugin.id) === record) plugins.delete(plugin.id);
      emit('plugin.disposed', { id: plugin.id });
    };
    record = {
      id: plugin.id,
      protocol: plugin.protocol,
      meta: plugin,
      ctx,
      active: true,
      disposed: false,
      dispose,
    };
    plugins.set(plugin.id, record);
    try {
      const result = typeof plugin.apply === 'function' ? plugin.apply(ctx, plugin) : undefined;
      if (typeof result === 'function') ctx.onCleanup(result);
      else if (result && typeof result.dispose === 'function') ctx.onCleanup(() => result.dispose());
    } catch (error) {
      console.error('[back] plugin apply failed', plugin.id, error);
      dispose();
      throw error;
    }
    emit('plugin.registered', { id: plugin.id, protocol: plugin.protocol });
    return record;
  }

  function registerV2(meta, impl) {
    if (!meta || !impl || !meta.id) return null;
    if (impl.id && impl.id !== meta.id) return null;
    const existing = plugins.get(meta.id);
    if (existing && existing.protocol === 'back/2' && existing.impl === impl) return existing;
    const record = {
      id: meta.id,
      protocol: 'back/2',
      meta,
      impl,
      active: true,
      disposed: false,
      v2: {
        render: impl.render,
        mount: impl.mount,
        update: impl.update,
        destroy: impl.destroy,
        exportData: impl.exportData,
        importData: impl.importData,
        clearData: impl.clearData,
      },
      dispose() {
        if (this.disposed) return;
        this.disposed = true;
        this.active = false;
        if (plugins.get(this.id) === this) plugins.delete(this.id);
        emit('plugin.disposed', { id: this.id });
      },
    };
    plugins.set(meta.id, record);
    emit('plugin.registered', { id: meta.id, protocol: 'back/2' });
    return record;
  }

  function getPlugin(id) {
    return plugins.get(id) || null;
  }

  // BACK/3 card modules declare their canvas card through
  // ctx.slot('canvas.tile', { id, card: { render, mount, update, destroy, ... } }).
  // Resolve that card contribution while registering the plugin on first use.
  function resolveCard(plugin, base = {}) {
    if (!plugin || typeof plugin !== 'object') return null;
    if (typeof plugin.render === 'function' || typeof plugin.renderDetail === 'function') return plugin;
    if (plugin.protocol === BACK_PROTOCOL && typeof plugin.apply === 'function' && plugin.id) {
      if (!plugins.has(plugin.id)) registerPlugin(plugin, base);
      const definition = slotDefinitions('canvas.tile').find((item) => item.pluginId === plugin.id && item.card);
      if (definition) return definition.card;
    }
    return plugin.card || null;
  }

  function hasPlugin(id) {
    return plugins.has(id);
  }

  function mountCard(pluginId, impl, baseCtx = {}) {
    if (!impl) throw new Error('BACK card requires a module implementation');
    const ctx = context(baseCtx, { pluginId });
    let element = null;
    let mounted = null;
    let disposed = false;
    const dispose = () => {
      if (disposed) return;
      disposed = true;
      try {
        if (typeof mounted === 'function') mounted();
        else if (mounted && typeof mounted.destroy === 'function') mounted.destroy();
      } catch (error) { console.warn('[back] card unmount failed', pluginId, error); }
      try { if (typeof impl.destroy === 'function') impl.destroy(ctx); }
      catch (error) { console.warn('[back] module destroy failed', pluginId, error); }
      ctx.scope.dispose();
    };
    try {
      element = typeof impl.render === 'function' ? impl.render(ctx) : null;
      mounted = typeof impl.mount === 'function' ? impl.mount(element, ctx) : null;
    } catch (error) {
      ctx.scope.dispose();
      throw error;
    }
    return {
      pluginId,
      ctx,
      element,
      mounted,
      dispose,
      get disposed() { return disposed; },
    };
  }

  function diagnostics() {
    const slotCounts = {};
    for (const [name, bucket] of slots.entries()) slotCounts[name] = bucket.size;
    return {
      protocol: BACK_PROTOCOL,
      pluginCount: plugins.size,
      serviceCount: services.size,
      plugins: [...plugins.values()].map((item) => ({
        id: item.id,
        protocol: item.protocol,
        active: Boolean(item.active),
        name: item.meta?.name || item.meta?.title || item.impl?.name || item.id,
      })),
      slots: slotCounts,
      services: [...services.keys()],
      hosts: [...slotHosts].filter((entry) => entry.host.isConnected).map((entry) => entry.name),
    };
  }

  const api = {
    protocol: BACK_PROTOCOL,
    version: BACK_PROTOCOL,
    // i18n
    setLocale(next) { locale = next || 'zh-CN'; return locale; },
    getLocale() { return locale; },
    registerMessages(loc, dict) {
      if (!loc || !dict) return () => {};
      messages.set(loc, { ...(messages.get(loc) || {}), ...dict });
      return () => {};
    },
    t(key, vars) {
      const dict = messages.get(locale) || {};
      let text = dict[key] ?? messages.get('zh-CN')?.[key] ?? key;
      if (vars) text = text.replace(/\{(\w+)\}/g, (match, name) => (vars[name] ?? match));
      return text;
    },
    // icons
    defineIcon(name, svg) { if (name && svg) icons.set(name, svg); },
    defineIcons(map) { for (const [name, svg] of Object.entries(map || {})) { if (name && svg) icons.set(name, svg); } },
    icon(name) { return icons.get(name) || ''; },
    // services
    provide,
    service,
    inject: service,
    // events
    on,
    once,
    emit,
    // slots
    slot,
    slotDefinitions,
    renderSlot,
    mountSlots,
    refreshSlots,
    // plugins
    registerPlugin,
    activatePlugin: registerPlugin,
    registerV2,
    resolveCard,
    getPlugin,
    hasPlugin,
    context,
    createScope,
    mountCard,
    diagnostics,
  };

  return api;
}

const back = createBackCore();
if (typeof window !== 'undefined') window.Back = back;
export default back;
