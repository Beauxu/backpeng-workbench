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

ATOM = """<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom"
      xmlns:media="http://search.yahoo.com/mrss/"
      xmlns:yt="http://www.youtube.com/xml/schemas/2015">
  <title>OpenAI</title>
  <entry>
    <id>yt:video:abc123</id>
    <yt:videoId>abc123</yt:videoId>
    <title>Getting started with ChatGPT</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=abc123" />
    <published>2026-12-10T19:07:27+00:00</published>
    <media:group>
      <media:description>Practical walkthrough &amp; notes.</media:description>
      <media:thumbnail url="https://i.ytimg.com/vi/abc123/hq720.jpg" />
      <media:content url="https://www.youtube.com/v/abc123?version=3" type="application/x-shockwave-flash" />
    </media:group>
  </entry>
</feed>"""

RSS_BLOG = """<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel>
    <title>Example Blog</title>
    <item>
      <title>A post</title>
      <link>https://example.com/posts/a</link>
      <guid>https://example.com/posts/a</guid>
      <pubDate>Fri, 11 Dec 2026 08:00:00 GMT</pubDate>
      <description><![CDATA[Short intro. <img src="https://cdn.example.com/a.jpg">]]></description>
      <content:encoded><![CDATA[<p>Longer body with <strong>markup</strong>.</p>]]></content:encoded>
    </item>
  </channel>
</rss>"""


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

    def test_parse_source_supports_all_platforms(self):
        cases = [
            ("https://x.com/OpenAI", "x", "OpenAI"),
            ("https://example.com/feed.xml", "rss", "https://example.com/feed.xml"),
            ("https://www.youtube.com/@OpenAI", "youtube", "@OpenAI"),
            ("https://space.bilibili.com/2", "bilibili", "2"),
            ("https://github.com/openai/openai-python", "github", "openai/openai-python"),
            ("https://t.me/s/durov", "telegram", "durov"),
            ("https://instagram.com/openai", "instagram", "openai"),
        ]
        for raw, platform, key in cases:
            with self.subTest(raw=raw):
                source = xfeed.parse_source({"platform": platform, "key": raw})
                self.assertIsNotNone(source)
                self.assertEqual(source["platform"], platform)
                self.assertEqual(source["key"], key)

    def test_parse_source_keeps_legacy_handles(self):
        source = xfeed.parse_source("@OpenAI")
        self.assertEqual(source, {"platform": "x", "key": "OpenAI", "id": "x:openai"})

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

    def test_parse_atom_video_feed(self):
        items = xfeed.parse_feed(ATOM, {"platform": "youtube", "key": "@OpenAI", "id": "youtube:@openai"})
        self.assertEqual(len(items), 1)
        item = items[0]
        self.assertEqual(item["id"], "youtube:abc123")
        self.assertEqual(item["title"], "Getting started with ChatGPT")
        self.assertEqual(item["text"], "Practical walkthrough & notes.")
        self.assertEqual(item["url"], "https://www.youtube.com/watch?v=abc123")
        self.assertEqual(item["source_label"], "OpenAI")
        self.assertEqual(item["media"][0]["url"], "https://i.ytimg.com/vi/abc123/hq720.jpg")
        self.assertEqual(item["media"][1]["type"], "video")

    def test_parse_rss_prefers_content_and_image(self):
        items = xfeed.parse_feed(RSS_BLOG, {"platform": "rss", "key": "https://example.com/feed.xml", "id": "rss:https://example.com/feed.xml"})
        self.assertEqual(len(items), 1)
        item = items[0]
        self.assertIn("Longer body with markup", item["text"])
        self.assertEqual(item["title"], "A post")
        self.assertEqual(item["source_label"], "Example Blog")
        self.assertTrue(any(row["url"].endswith("a.jpg") for row in item["media"]))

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

    def test_fetch_many_mixed_platforms(self):
        def fake_source(source, force=False):
            return {
                "source": "test",
                "source_id": source["id"],
                "platform": source["platform"],
                "key": source["key"],
                "label": source["key"],
                "items": [{
                    "id": f"{source['platform']}:1",
                    "platform": source["platform"],
                    "source_id": source["id"],
                    "source_key": source["key"],
                    "source_label": source["key"],
                    "text": "hello",
                    "title": "",
                    "url": "https://example.com/1",
                    "published_at": "2026-12-09T21:01:40Z",
                    "media": [],
                }],
            }

        rows = [
            {"platform": "rss", "key": "https://example.com/feed.xml"},
            {"platform": "github", "key": "openai/openai-python"},
            "OpenAI",
        ]
        with mock.patch.object(xfeed, "fetch_source", side_effect=fake_source):
            result = xfeed.fetch_many(rows)
        self.assertEqual(len(result["sources"]), 3)
        self.assertEqual(len(result["items"]), 3)
        self.assertEqual({row["platform"] for row in result["sources"]}, {"x", "rss", "github"})

    def test_parse_link_preview_extracts_readable_content(self):
        document = """<html><head><title>Example article</title>
        <meta property="og:site_name" content="Example">
        <meta property="og:description" content="A short description &amp; more.">
        <meta property="og:image" content="/cover.jpg"></head>
        <body><nav>Skip me</nav><p>This is the first paragraph of the article, with enough text to keep.</p>
        <p>Second paragraph with another useful sentence for the preview reader.</p>
        <script>ignore()</script></body></html>"""
        preview = xfeed.parse_link_preview(document, "https://example.com/posts/1")
        self.assertEqual(preview["title"], "Example article")
        self.assertEqual(preview["site"], "Example")
        self.assertEqual(preview["description"], "A short description & more.")
        self.assertEqual(preview["image"], "https://example.com/cover.jpg")
        self.assertIn("first paragraph", preview["paragraphs"][0])

    def test_fetch_link_preview_rejects_non_https(self):
        with self.assertRaises(ValueError):
            xfeed.fetch_link_preview("http://example.com/a")

    def test_fetch_link_preview_reads_html(self):
        body = b"<html><title>Hello</title><body><p>Enough text for a readable link preview.</p></body></html>"
        with mock.patch.object(xfeed, "_read_url", return_value=(body, "text/html")):
            preview = xfeed.fetch_link_preview("https://example.com/a")
        self.assertEqual(preview["title"], "Hello")
        self.assertTrue(preview["paragraphs"])

    def test_fetch_image_rejects_non_public_and_non_https(self):
        with self.assertRaises(ValueError):
            xfeed.fetch_image("https://127.0.0.1/a.png")
        with self.assertRaises(ValueError):
            xfeed.fetch_image("http://pbs.twimg.com/a.png")

    def test_fetch_image_accepts_public_image(self):
        with mock.patch.object(xfeed, "_read_url", return_value=(b"png", "image/png")):
            body, content_type = xfeed.fetch_image("https://pbs.twimg.com/media/example.jpg")
        self.assertEqual(body, b"png")
        self.assertEqual(content_type, "image/png")


if __name__ == "__main__":
    unittest.main()
