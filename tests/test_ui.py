import tempfile
import threading
import unittest
import urllib.error
import urllib.request

from tomato.server import make_server


class UITests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.server = make_server(port=0, db_path=self.tmp.name + "/test.db", eval_enabled=True)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base = "http://127.0.0.1:" + str(self.server.server_port)

    def tearDown(self):
        self.server.service.stop.set()
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
        self.tmp.cleanup()

    def test_static_routes(self):
        for path, mime, marker in [
            ("/", "text/html", "Dispatch Studio"),
            ("/ui", "text/html", "Dispatch Studio"),
            ("/ui/app.css", "text/css", "#E23744"),
            ("/ui/app.js", "application/javascript", "/api/eval/actors"),
        ]:
            with self.subTest(path=path), urllib.request.urlopen(self.base + path) as response:
                self.assertEqual(response.status, 200)
                self.assertEqual(response.headers.get_content_type(), mime)
                self.assertIn(marker.lower(), response.read().decode("utf-8").lower())

    def test_existing_and_unknown_routes(self):
        for path in ("/health", "/docs", "/openapi.json"):
            with self.subTest(path=path), urllib.request.urlopen(self.base + path) as response:
                self.assertEqual(response.status, 200)
        with self.assertRaises(urllib.error.HTTPError) as error:
            urllib.request.urlopen(self.base + "/ui/unknown")
        self.assertEqual(error.exception.code, 404)
