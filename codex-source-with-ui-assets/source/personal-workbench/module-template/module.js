/* =============================================================================
 * 模块开发示例：随手记（scratchpad）
 *
 * 这是一个「麻雀虽小五脏俱全」的模块：一个文本框，内容自动保存到服务器。
 * 它演示了模块系统的全部要点，每一处都有注释。写新模块时，把这个目录
 * 复制一份再改（或直接跑 scripts/new-module.sh <id> <名称>）。
 *
 * 模块 = 一个默认导出的对象，运行时（static/module-canvas.js）会这样用它：
 *
 *   const plugin = (await import('/modules/<id>/module.js?v=<version>')).default;
 *   const element = plugin.render(ctx);            // ① 搭出 DOM（可选）
 *   const mounted  = plugin.mount(element, ctx);   // ② 挂数据与交互（可选）
 *   // 用户改设置时：plugin.update?.(element, instanceWithNewSettings)
 *   // 模块被移除/身份切换时：插件级 destroy?.()，或 mount 返回的清理函数
 *
 * ctx 里有这些（都是运行时给的，直接用）：
 *   ctx.api(url, method?, body?)  已带鉴权的 fetch 封装；失败会 throw {status, message}
 *   ctx.identity                  当前身份对象（.id 是数字）
 *   ctx.instance                  当前实例记录（.instance_id 是唯一字符串）
 *   ctx.settings                  本实例的设置值（manifest.settings 的 default 被用户改过后的样子）
 *   ctx.escape(str)               HTML 转义。凡是塞进 innerHTML 的用户/服务器数据，必须过它
 *   ctx.toast(message, 'error'?)  右上角弹一条通知
 *   ctx.locale                    当前界面语言，如 'zh-CN'
 *   ctx.updateSettings(patch)     以编程方式改本实例的设置（合并 patch）
 * ========================================================================== */

export default {
  // 必须和目录名、manifest.json 的 id 一致
  id: 'scratchpad',
  apiVersion: 2,

  /* ---------------------------------------------------------------------------
   * ① render(ctx)：返回一个 DOM 元素（同步、纯结构、不请求数据）。
   *    没有它也可以（全在 mount 里建 DOM），但分开写更清晰。
   * ------------------------------------------------------------------------- */
  render(ctx) {
    const settings = ctx.settings || {};
    const root = document.createElement('article');
    root.className = 'module-card sp-card'; // module-card 是统一卡片骨架；sp- 前缀是本模块私有类
    // 注意：title/placeholder 来自设置（用户可改），属于「不可信输入」，必须 escape
    root.innerHTML = `
      <div class="module-card-head">
        <h3 class="module-card-title">${ctx.escape(settings.title || '随手记')}</h3>
      </div>
      <textarea class="sp-editor" rows="7"
        placeholder="${ctx.escape(settings.placeholder || '')}"
        aria-label="${ctx.escape(settings.title || '随手记')}"></textarea>
      <p class="sp-status" data-sp-status hidden></p>`;
    return root;
  },

  /* ---------------------------------------------------------------------------
   * ② mount(element, ctx)：挂数据、绑事件。返回一个「清理函数」——
   *    模块被移除、身份切换、重新渲染时运行时会调它。
   *    在这里注册的所有定时器/监听器/AbortController 都要在清理函数里释放，
   *    否则会内存泄漏（切几次身份就攒一堆）。
   * ------------------------------------------------------------------------- */
  mount(element, ctx) {
    const editor = element.querySelector('.sp-editor');
    const status = element.querySelector('[data-sp-status]');
    const settings = ctx.settings || {};

    // 通用数据接口：每个实例一个 JSON 文档（上限 64KB），整体读、整体写。
    // 不需要为模块写任何后端代码。
    // 注意用 ctx.dataUrl（运行时算好的读写地址）而不是自己拼 URL：
    // 身份画布和总览画布的地址不同，dataUrl 会自动区分。
    const endpoint = ctx.dataUrl;

    let disposed = false;
    let saveTimer = null;

    const showSaved = (stamp) => {
      if (!settings.showTimestamp) return; // 设置项驱动 UI 的例子
      status.hidden = false;
      status.textContent = stamp ? `已保存 · ${new Date(stamp).toLocaleString(ctx.locale)}` : '';
    };

    // —— 读取：进入模块时拉一次 ——
    ctx.api(endpoint)
      .then((res) => {
        if (disposed) return; // 异步回来时模块可能已被卸载
        const text = res?.data?.text;
        if (typeof text === 'string') editor.value = text;
        showSaved(res?.updated_at);
      })
      .catch(() => { /* 首次使用没有数据也算正常 */ });

    // —— 保存：输入后 600ms 防抖，整体覆盖写 ——
    const save = () => {
      const text = editor.value;
      ctx.api(endpoint, 'PUT', { data: { text } })
        .then((res) => { if (!disposed) showSaved(res?.updated_at || new Date().toISOString()); })
        .catch((err) => ctx.toast(err.message || '保存失败', 'error'));
    };
    const onInput = () => {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(save, 600);
    };
    editor.addEventListener('input', onInput);

    // —— 清理函数：释放本 mount 里产生的一切 ——
    return () => {
      disposed = true;
      clearTimeout(saveTimer);
      editor.removeEventListener('input', onInput);
    };
  },

  /* ---------------------------------------------------------------------------
   * ③ update(element, instance)：用户在设置抽屉里改了设置后调用。
   *    instance.config.settings 是新值。最小实现：什么都不做（下次进页面自然刷新）；
   *    讲究点就地把新设置应用到 DOM（下面演示了标题/提示语的热更新）。
   * ------------------------------------------------------------------------- */
  update(element, instance) {
    const settings = instance?.config?.settings || instance?.settings || {};
    const titleEl = element.querySelector('.module-card-title');
    const editor = element.querySelector('.sp-editor');
    if (titleEl && settings.title) titleEl.textContent = settings.title; // textContent 天然安全
    if (editor && typeof settings.placeholder === 'string') editor.placeholder = settings.placeholder;
  },

  /* ---------------------------------------------------------------------------
   * ④ destroy()：插件级清理（和 mount 的清理函数二选一或并用）。
   *    本例不需要，留空说明。做「长连接/全局监听」的模块会用到它。
   * ------------------------------------------------------------------------- */
};
