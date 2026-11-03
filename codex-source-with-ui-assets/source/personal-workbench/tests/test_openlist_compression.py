import gzip
import unittest
from openlist_gateway import _compress_static_asset


class CompressionTests(unittest.TestCase):
    def test_round_trip_and_size(self):
        body = b'const example = "static text";\n' * 1000
        encoded, compressed = _compress_static_asset(body, 'gzip, deflate, br')
        self.assertTrue(compressed)
        self.assertEqual(gzip.decompress(encoded), body)
        self.assertLess(len(encoded), len(body) // 2)

    def test_negotiation(self):
        body = b'x' * 4096
        for header in ['', 'br', 'gzip;q=0', 'gzip;q=invalid', 'gzip;q=2', '*']:
            self.assertEqual(_compress_static_asset(body, header), (body, False))
        self.assertTrue(_compress_static_asset(body, 'br, gzip;q=0.5')[1])

    def test_content_cache_reuses_compression_and_is_bounded(self):
        from unittest.mock import patch
        import openlist_gateway as gateway
        with gateway._gzip_cache_lock:
            gateway._gzip_cache.clear()
            gateway._gzip_cache_bytes = 0
        first = b'first asset' * 1000
        with patch.object(gateway.gzip, 'compress', wraps=gzip.compress) as compress:
            gateway._compress_static_asset(first, 'gzip')
            gateway._compress_static_asset(first, 'gzip')
            self.assertEqual(compress.call_count, 1)
        with patch.object(gateway, '_GZIP_CACHE_ENTRIES', 2):
            for n in range(5):
                gateway._compress_static_asset(str(n).encode() * 3000, 'gzip')
            self.assertLessEqual(len(gateway._gzip_cache), 2)
            self.assertEqual(gateway._gzip_cache_bytes, sum(map(len, gateway._gzip_cache.values())))

    def test_small_body_unchanged(self):
        self.assertEqual(_compress_static_asset(b'hello', 'gzip'), (b'hello', False))
