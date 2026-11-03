import unittest
from unittest.mock import MagicMock, patch
import server


class BootstrapTests(unittest.TestCase):
    def call_route(self, path, authenticated, has_user=True):
        handler = MagicMock()
        handler.path = path
        handler.route_trusted_auth.return_value = False
        handler._auth_user = {"id":1,"username":"Backpeng","role":"admin"}
        handler.reject_blocked_ip.return_value = False
        handler.authenticated.return_value = authenticated
        handler.workspace_data.return_value = {'identities': [], 'tasks': [], 'language': 'zh-CN', 'app_name': 'fixture'}
        conn = MagicMock()
        conn.__enter__.return_value.execute.return_value.fetchone.return_value = (1,) if has_user else None
        with patch.object(server, 'route_ekko_proxy', return_value=False), patch.object(server, 'route_hermes_proxy', return_value=False), patch.object(server, 'route_openlist_request', return_value=False), patch.object(server, 'db_connect', return_value=conn), patch.object(server, 'auth_store') as store:
            store.return_value.has_accounts.return_value = has_user
            server.WorkbenchHandler.do_GET(handler)
        return handler

    def test_authenticated_bootstrap_contains_same_workspace_payload(self):
        handler = self.call_route('/api/bootstrap', True)
        handler.workspace_data.assert_called_once_with()
        handler.send_json.assert_called_once_with(200, {'needs_setup': False, 'authenticated': True, 'user': handler._auth_user, 'data': handler.workspace_data.return_value})

    def test_guest_and_initial_setup_return_status_only(self):
        for has_user in (True, False):
            handler = self.call_route('/api/bootstrap', False, has_user)
            handler.workspace_data.assert_not_called()
            handler.send_json.assert_called_once_with(200, {'needs_setup': not has_user, 'authenticated': False})

    def test_existing_status_endpoint_remains_small(self):
        handler = self.call_route('/api/status', True)
        handler.workspace_data.assert_not_called()
        handler.send_json.assert_called_once_with(200, {'needs_setup': False, 'authenticated': True, 'user': handler._auth_user})

    def test_existing_data_endpoint_uses_shared_loader(self):
        handler = self.call_route('/api/data', True)
        handler.require_auth.assert_called_once_with()
        handler.workspace_data.assert_called_once_with()
        handler.send_json.assert_called_once_with(200, handler.workspace_data.return_value)
