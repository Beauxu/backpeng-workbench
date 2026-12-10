import unittest
from unittest import mock

from services import xfeed


SAMPLE = """<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <title>Twitter @OpenAI</title>
  <item>
    <title>Hello world</title>
    <link>https://x.com/OpenAI/status/123456</link>
    <guid>https://x.com/OpenAI/status/123456</guid>
    <pubDate>Wed, 09 Dec 2026 21:01:40 GMT</pubDate>
    <description><![CDATA[Hello world<br><br>Second line & more
      <img src="https://pbs.twimg.com/media/example.jpg?name=orig" />
      <video src="https://video.twimg.com/example.mp4"></video>]]></description>
  </item>
</channel></rss>"""


class XFeedTest(unittest.TestCase):
    def setUp(self):
        xfeed._CACHE.clear()

    def test_parse_handle_accepts_links_and_handles(self):
        self.assertEqual(xfeed.parse_handle("https://x.com/OpenAI"), "OpenAI")
        self.assertEqual(xfeed.parse_handle("https://twitter.com/OpenAI/status/123"), "OpenAI")
        self.assertEqual(xfeed.parse_handle("mobile.x.com/OpenAI/"), "OpenAI")
        self.assertEqual(xfeed.parse_handle("https://www.x.com/OpenAI"), "OpenAI")
        self.assertEqual(xfeed.parse_handle("https://mobile.twitter.com/OpenAI"), "OpenAI")
        self.assertEqual(xfeed.parse_handle("@OpenAI"), "OpenAI")
        self.assertIsNone(xfeed.parse_handle("https://x.com/i/flow/login"))
        self.assertIsNone(xfeed.parse_handle("bad handle"))
        self.assertIsNone(xfeed.parse_handle("https://example.com/OpenAI"))

    def test_fetch_image_rejects_non_twimg_hosts(self):
        with self.assertRaises(ValueError):
            xfeed.fetch_image("https://example.com/a.png")
        with self.assertRaises(ValueError):
            xfeed.fetch_image("http://pbs.twimg.com/a.png")

    def test_parse_rss_normalises_text_and_media(self):
        items = xfeed.parse_rss(SAMPLE, "OpenAI")
        self.assertEqual(len(items), 1)
        item = items[0]
        self.assertEqual(item["id"], "123456")
        self.assertEqual(item["url"], "https://x.com/OpenAI/status/123456")
        self.assertIn("Hello world", item["text"])
        self.assertIn("Second line & more", item["text"])
        self.assertEqual(item["media"][0]["type"], "image")
        self.assertTrue(item["media"][0]["url"].startswith("https://pbs.twimg.com/"))
        self.assertEqual(item["media"][1]["type"], "video")
        self.assertTrue(item["published_at"].startswith("2026-12-09T21:01:40"))

    def test_fetch_feed_falls_back_to_second_base(self):
        with mock.patch.object(xfeed, "BASES", ("https://bad.example", "https://good.example")), \
             mock.patch.object(xfeed, "_fetch_from_base", side_effect=[xfeed.XFeedError("down"), xfeed.parse_rss(SAMPLE, "OpenAI")]):
            result = xfeed.fetch_feed("OpenAI")
        self.assertEqual(result["source"], "https://good.example")
        self.assertEqual(result["items"][0]["id"], "123456")

    def test_fetch_many_reports_invalid_and_deduplicates(self):
        def fake_fetch(handle, force=False):
            return {
                "handle": handle,
                "source": "https://good.example",
                "items": [{
                    "id": handle.lower(),
                    "handle": handle,
                    "text": "hello",
                    "url": f"https://x.com/{handle}/status/1",
                    "published_at": "2026-12-09T21:01:40Z",
                    "media": [],
                }],
            }

        with mock.patch.object(xfeed, "fetch_feed", side_effect=fake_fetch):
            result = xfeed.fetch_many(["OpenAI", "@openai", "bad handle"])
        self.assertEqual(len(result["sources"]), 1)
        self.assertEqual(result["sources"][0]["handle"], "OpenAI")
        self.assertTrue(result["sources"][0]["ok"])
        self.assertEqual(len(result["errors"]), 1)
        self.assertEqual(len(result["items"]), 1)


if __name__ == "__main__":
    unittest.main()
