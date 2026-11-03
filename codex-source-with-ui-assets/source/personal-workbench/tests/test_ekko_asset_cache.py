import unittest
from unittest.mock import patch
import ekko_proxy as ep
from test_ekko_proxy import FakeHandler, FakeConn, FakeResponse


class AssetCacheTests(unittest.TestCase):
    def setUp(self):
        ep._asset_cache.clear()
        ep._asset_cache_bytes = 0
        FakeConn.calls = []

    def request(self, encoding='gzip', extra=None):
        headers = {'Host': 'workbench.test', 'Accept-Encoding': encoding}
        headers.update(extra or {})
        h = FakeHandler('/ekko/assets/js/sample-hash.js', headers=headers)
        with patch.object(ep.http.client, 'HTTPConnection', FakeConn):
            ep.proxy_http(h, lambda _: True)
        return h

    def test_repeated_request_reuses_identical_bytes(self):
        FakeConn.response = FakeResponse(headers=[('Content-Type', 'text/javascript'),
            ('Cache-Control', 'public, max-age=31536000, immutable'), ('Vary', 'Accept-Encoding')], body=b'fixture')
        first = self.request()
        second = self.request()
        self.assertEqual(first.wfile.getvalue(), second.wfile.getvalue())
        self.assertEqual(len(FakeConn.calls), 1)
        self.assertEqual(ep._asset_cache_bytes, 7)

    def test_negotiated_variants_and_revalidation_go_upstream(self):
        for encoding, extra in [('gzip', {}), ('identity', {}), ('gzip', {'If-None-Match': 'fixture'}), ('gzip', {'Cache-Control': 'no-cache'})]:
            FakeConn.response = FakeResponse(headers=[('Content-Type', 'text/javascript'),
                ('Cache-Control', 'public, immutable')], body=b'fixture')
            self.request(encoding, extra)
        self.assertEqual(len(FakeConn.calls), 4)

    def test_ttl_and_memory_limits(self):
        with patch.object(ep, '_ASSET_CACHE_LIMIT', 10):
            ep._store_asset(('a',), [], b'123456')
            ep._store_asset(('b',), [], b'123456')
            self.assertIsNone(ep._cached_asset(('a',)))
            self.assertEqual(ep._asset_cache_bytes, 6)
        with patch.object(ep.time, 'monotonic', return_value=10**20):
            self.assertIsNone(ep._cached_asset(('b',)))
        self.assertEqual(ep._asset_cache_bytes, 0)

    def test_only_fixed_public_ui_images_get_private_browser_ttl(self):
        for path, content_type, expected in [('/ekko/logo.png','image/png',True),('/ekko/person/idle.gif','image/gif',True),('/ekko/api/auth/avatar','image/png',False),('/ekko/logo.png','text/html',False)]:
            headers=[('Content-Type',content_type),('Cache-Control','max-age=0')]
            if content_type=='text/html':headers.append(('Content-Security-Policy',"frame-ancestors 'none'"))
            h=FakeHandler(path,headers={'Host':'workbench.test'})
            ep._send_response(h,FakeResponse(headers=headers))
            self.assertEqual(('cache-control','private, max-age=300') in h.events,expected)

    def test_unauthenticated_image_does_not_reach_upstream(self):
        h=FakeHandler('/ekko/logo.png',headers={'Host':'workbench.test'})
        h.authed=False
        with patch.object(ep.http.client,'HTTPConnection',FakeConn):ep.proxy_http(h,lambda _:True)
        self.assertEqual(FakeConn.calls,[])
        self.assertTrue(any(e[:2]==('error',401) for e in h.events))

    def test_available_stream_bytes_forwarded_with_read1(self):
        class Stream(FakeResponse):
            def read(self, size=-1):
                raise AssertionError('blocking read used instead of read1')
            def read1(self, size=-1):
                return self._body.read(3)
        h = FakeHandler(headers={'Host':'workbench.test'})
        ep._send_response(h, Stream(body=b'abcdefghi'))
        self.assertEqual(h.wfile.getvalue(), b'abcdefghi')
