// Temporary test-only diagnostics. No input values, page text, URLs with queries,
// cookies, account identifiers or arbitrary exception messages are transmitted.
(() => {
  'use strict';
  let remaining=30;
  const allowed=new Set(['settingsNav','topSettings','mobileSettings','searchNav','mobileSearch','quickAddBtn','mobileAddBtn','addIdentityBtn','topNotifications','notificationsNav','trustedCurrentDevice','mainContent']);
  const report=(data)=>{
    if(remaining--<=0)return;
    fetch('/api/ui-diagnostics',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}).catch(()=>{});
  };
  window.addEventListener('error',e=>{
    let file='';try{file=new URL(e.filename,location.origin).pathname.split('/').pop();}catch(_){}
    report({kind:'error',name:e.error?.name||'Error',file,line:Number(e.lineno)||0,column:Number(e.colno)||0});
  });
  window.addEventListener('unhandledrejection',e=>report({kind:'rejection',name:e.reason?.name||'Error'}));
  document.addEventListener('click',e=>{
    const element=e.target instanceof Element?e.target:null;
    if(!element)return;
    let target=element.closest('[id]');
    while(target&&!allowed.has(target.id))target=target.parentElement?.closest('[id]');
    if(!target)return;
    const id=target.id;
    window.setTimeout(()=>report({kind:'click',target:id,dialog:!!document.querySelector('[role="dialog"]'),search:!!document.querySelector('#mainContent .search-view-head'),shell:!document.querySelector('#appShell')?.hidden,device:!!document.querySelector('#trustedManager'),viewport:window.innerWidth<641?'mobile':'desktop'}),500);
  },true);
})();
