import socket
import unittest
from unittest.mock import patch
from http.server import ThreadingHTTPServer
import server


class BacklogTests(unittest.TestCase):
    def test_listen_receives_expanded_backlog(self):
        with patch.object(socket.socket, 'listen') as listen:
            httpd = server.WorkbenchHTTPServer(('127.0.0.1', 0), server.WorkbenchHandler)
            try:
                listen.assert_called_once_with(128)
                self.assertIs(httpd.RequestHandlerClass, server.WorkbenchHandler)
                self.assertEqual(httpd.server_address[0], '127.0.0.1')
                self.assertTrue(httpd.daemon_threads)
            finally:
                httpd.server_close()

    def test_stdlib_class_not_modified_globally(self):
        self.assertIsNot(server.WorkbenchHTTPServer, ThreadingHTTPServer)
        self.assertEqual(server.WorkbenchHTTPServer.request_queue_size, 128)
        self.assertNotIn('request_queue_size', ThreadingHTTPServer.__dict__)
