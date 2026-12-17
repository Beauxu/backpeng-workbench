"""Real app interaction using a disposable workspace and test-only credentials."""
import os
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[1]
class CanvasBrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp=tempfile.TemporaryDirectory()
        with socket.socket() as sock:sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
        cls.url=f'http://127.0.0.1:{port}'
        cls.log=open(Path(cls.tmp.name)/'server.log','w')
        cls.proc=subprocess.Popen(['/tmp/wbvenv/bin/python',str(ROOT/'server.py')],cwd=ROOT,env={**os.environ,'PORT':str(port),'WORKBENCH_HOST':'127.0.0.1','WORKBENCH_DATA_DIR':cls.tmp.name,'WORKBENCH_COOKIE_SECURE':'0','WORKBENCH_TRUSTED_PROXIES':'','WORKBENCH_HERMES_AUTOSTART':'0'},stdin=subprocess.DEVNULL,stdout=cls.log,stderr=cls.log)
        import urllib.request
        for _ in range(80):
            try:urllib.request.urlopen(cls.url+'/health');break
            except OSError:time.sleep(.1)
        cls.pw=sync_playwright().start();cls.browser=cls.pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
    @classmethod
    def tearDownClass(cls):
        cls.browser.close();cls.pw.stop();cls.proc.terminate();cls.proc.wait(timeout=10);cls.log.close();cls.tmp.cleanup()
    def test_real_pages_add_remove_resize_overlap_and_reload(self):
        ctx=self.browser.new_context(viewport={'width':1280,'height':900});page=ctx.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
        page.goto(self.url)
        page.wait_for_selector('#authScreen:not([hidden])')
        page.locator('#authPassword').fill('canvas-test-password')
        if page.locator('#authConfirm').is_visible():page.locator('#authConfirm').fill('canvas-test-password')
        page.locator('#authSubmit').click()
        page.wait_for_selector('.canvas-tile:not([hidden])',timeout=15000)
        self.assertEqual(page.locator('.canvas-tile:not([hidden])').count(),4)
        self.assertTrue(page.locator('#themeToggle').is_visible())
        self.assertEqual(page.locator('#themeToggle svg path').count(),1)
        page.locator('#themeToggle').click()
        self.assertEqual(page.locator('html').get_attribute('data-wb-theme'),'night')
        page.reload();page.wait_for_selector('.canvas-tile:not([hidden])')
        self.assertEqual(page.locator('html').get_attribute('data-wb-theme'),'night')
        page.locator('#topSettings').click()
        page.wait_for_selector('.settings-page')
        settings_errors=[]
        page.on('response',lambda r:settings_errors.append(r.status) if '/api/settings' in r.url and r.status>=400 else None)
        # 顶栏模式按钮：night → auto（跟随系统=浅色）→ light
        page.locator('#themeToggle').click()
        page.locator('#themeToggle').click()
        page.wait_for_timeout(150)
        self.assertEqual(page.locator('html').get_attribute('data-wb-theme'),'light')
        self.assertEqual(settings_errors,[])
        for width in (390,320):
            page.set_viewport_size({'width':width,'height':844})
            self.assertTrue(page.locator('#themeToggle').is_visible())
            box=page.locator('#themeToggle').bounding_box()
            self.assertLessEqual(box['x']+box['width'],width)
            page.locator('#themeToggle').click()
        page.set_viewport_size({'width':1280,'height':900})
        response=page.request.get(self.url+'/app.js?v=old-version')
        self.assertEqual(response.headers['cache-control'],'no-cache, must-revalidate')
        page.locator('#overviewNav').click()
        page.wait_for_selector('[data-canvas-action=edit]')
        page.locator('[data-canvas-action=edit]').click()
        page.locator('[data-canvas-key=tasks] [data-canvas-remove]').click()
        page.wait_for_function("() => document.querySelector('[data-canvas-status]').textContent==='已保存'")
        page.reload();page.wait_for_selector('.canvas-tile:not([hidden])')
        self.assertEqual(page.locator('.canvas-tile:not([hidden])').count(),3)
        page.locator('[data-canvas-action=edit]').click();page.locator('[data-canvas-action=add]').click()
        page.get_by_role('button',name='待处理事项',exact=True).click()
        page.wait_for_function("() => document.querySelector('[data-canvas-status]').textContent==='已保存'")
        self.assertEqual(page.locator('.canvas-tile:not([hidden])').count(),4)
        page.locator('[data-canvas-overlap]').check();page.wait_for_function("() => document.querySelector('[data-canvas-status]').textContent==='已保存'")
        handle=page.locator('[data-canvas-key=tasks] [data-canvas-resize]');handle.scroll_into_view_if_needed();box=handle.bounding_box();page.mouse.move(box['x']+10,box['y']+10);page.mouse.down();page.mouse.move(box['x']-80,box['y']+54,steps=5);page.mouse.up()
        page.wait_for_function("() => document.querySelector('[data-canvas-status]').textContent==='已保存'")
        page.set_viewport_size({'width':390,'height':844});self.assertEqual(page.locator('[data-canvas-profile]').inner_text(),'手机布局')
        before=page.request.get(self.url+'/api/canvases/overview').json()['layout']
        handle=page.locator('[data-canvas-key=tasks] [data-canvas-resize]');handle.focus();handle.press('ArrowDown');
        page.wait_for_function("() => document.querySelector('[data-canvas-status]').textContent==='已保存'")
        after=page.request.get(self.url+'/api/canvases/overview').json()['layout']
        self.assertEqual([i['desktop'] for i in before['instances']],[i['desktop'] for i in after['instances']])
        self.assertNotEqual([i['mobile'] for i in before['instances']],[i['mobile'] for i in after['instances']])
        page.set_viewport_size({'width':1280,'height':900})
        page.locator('[data-identity-route]').first.click();page.wait_for_selector('[data-canvas-template] button')
        page.locator('[data-canvas-action=template]').click();page.wait_for_selector('.canvas-template-dialog .canvas-tile:not([hidden])')
        page.get_by_role('button',name='关闭底板',exact=True).click()
        page.wait_for_selector('.canvas-template-dialog',state='detached')
        # Both existing identity types use the same canvas, including learner milestones.
        self.assertEqual(page.locator('[data-canvas-key=milestones]:not([hidden])').count(),1)
        page.locator('[data-identity-route]').nth(1).click();page.wait_for_selector('[data-canvas-key=summary]:not([hidden])')
        page.locator('[data-canvas-action=edit]').click();page.locator('[data-canvas-key=plan] [data-canvas-remove]').click()
        page.wait_for_function("() => document.querySelector('[data-canvas-status]').textContent==='已保存'")
        page.locator('[data-canvas-action=follow]').click();page.wait_for_function("() => document.querySelector('[data-canvas-status]').textContent==='已重新跟随底板'")
        self.assertEqual(page.locator('[data-canvas-key=plan]:not([hidden])').count(),1)
        page.locator('#topToolbox').click();page.wait_for_selector('[data-canvas-key=collaboration]:not([hidden])')
        page.locator('[data-action=open-device]').click();page.wait_for_selector('[data-canvas-key=send]:not([hidden])')
        self.assertEqual(page.locator('.canvas-tile:not([hidden])').count(),3)
        # Persisted geometry survives a failed write, including on the real UI.
        page.locator('[data-canvas-action=edit]').click()
        page.route('**/api/canvases/tool-device',lambda route: route.fulfill(status=500,content_type='application/json',body='{"error":"test save failure"}') if route.request.method=='PUT' else route.continue_())
        page.locator('[data-canvas-key=history] [data-canvas-remove]').click()
        page.wait_for_function("() => document.querySelector('[data-canvas-status]').textContent.includes('保存失败')")
        self.assertEqual(page.locator('.canvas-tile:not([hidden])').count(),3)
        page.unroute('**/api/canvases/tool-device')
        # Test-only account cannot save an admin-only module.
        made=page.request.post(self.url+'/api/auth/accounts/create',headers={'Origin':self.url},data={'username':'canvas-member','password':'member-test-password'})
        self.assertEqual(made.status,201)
        member=self.browser.new_context()
        logged=member.request.post(self.url+'/api/login',headers={'Origin':self.url},data={'username':'canvas-member','password':'member-test-password','trust_days':1})
        self.assertEqual(logged.status,200)
        member_page=member.new_page();member_page.goto(self.url);member_page.wait_for_selector('.canvas-tile:not([hidden])')
        self.assertEqual(member_page.locator('.canvas-tile:not([hidden])').count(),3)
        denied=member.request.put(self.url+'/api/canvases/overview',headers={'Origin':self.url},data={'layout':after})
        self.assertEqual(denied.status,400)
        member.close()
        self.assertEqual(errors,[])
        ctx.close()
