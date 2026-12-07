import unittest
from unittest.mock import Mock, patch
from services import maptiler_standby as standby

class MapTilerStandbyTests(unittest.TestCase):
    def setUp(self):
        standby._UNTIL = 0
    def tearDown(self):
        standby._UNTIL = 0

    @patch.dict("os.environ", {"MAPTILER_STANDBY_ENABLED":"0","MAPTILER_STANDBY_BROWSER_KEY":"public","MAPTILER_STANDBY_SERVER_KEY":"secret"})
    @patch.object(standby.requests, "get")
    def test_disabled(self, get):
        self.assertEqual(standby.browser_config(), {"standby_browser_key":""})
        standby.geocode_get("https://api.maptiler.com/test",params={"key":"primary"})
        self.assertEqual(get.call_count,1)
    @patch.dict("os.environ", {"MAPTILER_STANDBY_ENABLED":"1","MAPTILER_STANDBY_BROWSER_KEY":"public","MAPTILER_STANDBY_SERVER_KEY":"secret"})
    @patch.object(standby.requests, "get")
    def test_failover(self, get):
        get.side_effect = [Mock(status_code=403),Mock(status_code=200),Mock(status_code=200)]
        self.assertEqual(standby.browser_config(), {"standby_browser_key":"public"})
        standby.geocode_get("https://api.maptiler.com/test",params={"key":"primary","q":"x"})
        standby.geocode_get("https://api.maptiler.com/test",params={"key":"primary"})
        self.assertEqual([c.kwargs["params"]["key"] for c in get.call_args_list],["primary","secret","secret"])

    @patch.dict("os.environ", {"MAPTILER_STANDBY_ENABLED":"1","MAPTILER_ACTIVE_PROVIDER":"secondary","MAPTILER_STANDBY_BROWSER_KEY":"public","MAPTILER_STANDBY_SERVER_KEY":"secret"})
    @patch.object(standby.requests, "get")
    def test_explicit_secondary_migration(self, get):
        get.return_value = Mock(status_code=429)
        self.assertEqual(standby.browser_config(), {"standby_browser_key":"public","active_provider":"secondary"})
        self.assertEqual(standby.geocode_key(None), "secret")
        standby.geocode_get("https://api.maptiler.com/test",params={"key":"primary"})
        self.assertEqual(get.call_count,1)
        self.assertEqual(get.call_args.kwargs["params"]["key"],"secret")
