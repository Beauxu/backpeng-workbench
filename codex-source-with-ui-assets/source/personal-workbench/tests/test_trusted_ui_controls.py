"""Isolated UI fixture: synthetic API data, no live login or real user session."""
import json
import mimetypes
import shutil
import unittest
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[1]
USER={'id':1,'username':'Fixture','role':'admin','device_id':'fixture','device_label':'Test browser','expires_at':None}
DATA={'user':USER,'app_name':'Fixture','language':'zh-CN','identities':[{'id':1,'name':'测试身份','description':'','icon':'spark','color':'violet','weekly_goal':3,'module_id':'identity','created_at':'2026-01-01T00:00:00Z'}],'tasks':[]}

class TrustedControlsTest(unittest.TestCase):
    def test_desktop_and_mobile_controls(self):
        with sync_playwright() as p:
            browser=p.chromium.launch(headless=True,executable_path=shutil.which('chromium'))
            try:
                for width in (1280,390):
                    with self.subTest(width=width):
                        page=browser.new_page(viewport={'width':width,'height':1000})
                        page.set_default_timeout(2000)
                        errors=[]
                        page.on('pageerror',lambda error:errors.append(str(error)))
                        def route(req):
                            from urllib.parse import urlsplit
                            path=urlsplit(req.request.url).path
                            api={
                                '/api/bootstrap':{'authenticated':True,'needs_setup':False,'data':DATA,'user':USER},
                                '/api/data':DATA,'/api/ai/config':{'configured':False},
                                '/api/modules':{'api_version':1,'modules':[dict((m:=json.loads(f.read_text())),entry='/modules/'+f.parent.name+'/'+m.get('entry','module.js'),style='/modules/'+f.parent.name+'/module.css') for f in (ROOT/'modules').glob('*/manifest.json')]},
                                '/api/notifications':{'notifications':[],'unread_count':0},
                                '/api/auth/devices':{'devices':[]},'/api/auth/accounts':{'accounts':[dict(USER,status='active')]},
                            }
                            if path.startswith('/api/'):
                                req.fulfill(status=200,content_type='application/json',body=json.dumps(api.get(path,{})));return
                            f=(ROOT/path.lstrip('/')) if path.startswith('/modules/') else ROOT/'static'/('index.html' if path=='/' else path.lstrip('/'))
                            if f.is_file():req.fulfill(status=200,content_type=mimetypes.guess_type(str(f))[0] or 'text/plain',body=f.read_bytes(),headers={'Content-Security-Policy':"default-src 'self'; frame-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"})
                            else:req.fulfill(status=404,body='fixture missing')
                        page.route('http://fixture.test/**',route)
                        page.goto('http://fixture.test/')
                        page.locator('#appShell:not([hidden])').wait_for()
                        actions=[('#topSettings','#workspaceNameInput'),('#quickAddBtn' if width>640 else '#mobileAddBtn','#taskTitleInput'),('#trustedCurrentDevice button','#trustedManager')]
                        for button,result in actions:
                            try:
                                page.locator(button).click()
                                page.locator(result).wait_for(state='visible')
                                print('CONTROL_OK',width,button,flush=True)
                            except Exception:
                                print('CONTROL_FAILURE',width,button,'errors',errors,flush=True)
                                print('HIT_TEST',page.locator(button).evaluate('(el)=>{const r=el.getBoundingClientRect();return {rect:{x:r.x,y:r.y,w:r.width,h:r.height},hit:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.outerHTML.slice(0,300)}}'),flush=True)
                                raise
                            if result=='#trustedManager':page.locator('#trustedManager .modal-close').click()
                            else:page.locator('[data-modal-close]').first.click()
                        page.locator('#searchNav' if width>640 else '#mobileSearch').click()
                        page.locator('.search-view-head').wait_for(state='visible')
                        self.assertEqual(errors,[])
                        page.close()
            finally:browser.close()
