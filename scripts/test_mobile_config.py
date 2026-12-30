"""Offline migration and packaging tests. Run with python3 -m unittest scripts.test_mobile_config."""
import json
from pathlib import Path
from shutil import copy
import subprocess
import sys
import tempfile
import unittest

from scripts.prepare_mobile_renderer import ROOT, prepare


DOCUMENT = ROOT / "mobile/test/fixtures/mobile-config.json"


class ConfigTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.directory = Path(tmp.name)
        self.document = self.directory / DOCUMENT.name
        copy(DOCUMENT, self.document)

    def cli(self, *args):
        return subprocess.run([sys.executable, str(ROOT / 'scripts/mobile_config.py'),
                               '--file', str(self.document), *args], capture_output=True, text=True)

    def test_migration(self):
        before = json.loads(self.document.read_text())
        old = before['urls']['buses'].split('/api/')[0]
        new = 'https://provider.invalid/service'
        output = self.cli('--move', old, new, '--url', 'nearby', new + '/v4/local',
                          '--maintenance', 'on', '--message', 'Service break',
                          '--until', '2099-01-01T12:00:00+05:30')
        self.assertEqual(output.returncode, 0, output.stderr)
        data = json.loads(self.document.read_text())
        self.assertEqual(data['revision'], before['revision'] + 1)
        self.assertEqual(data['urls']['nearby'], new + '/v4/local')
        self.assertEqual(data['urls']['maintenance'], new + '/api/maintenance')
        self.assertEqual(data['urls']['download'], before['urls']['download'])
        self.assertTrue(data['maintenance']['enabled'])
        self.assertEqual(self.cli('--maintenance', 'off').returncode, 0)
        self.assertFalse(json.loads(self.document.read_text())['maintenance']['enabled'])

    def test_move_failover_paths(self):
        output=self.cli('--failover', 'nearby', 'https://alternate.invalid/api/local')
        self.assertEqual(output.returncode, 0, output.stderr)
        output=self.cli('--move','https://alternate.invalid','https://other.invalid/v3')
        self.assertEqual(output.returncode, 0, output.stderr)
        data=json.loads(self.document.read_text())
        self.assertEqual(data['failover']['nearby'],'https://other.invalid/v3/api/local')

    def test_rejects_unsafe_changes_and_leaves_manifest_intact(self):
        for args in [('--url', 'download', 'http://host.invalid/installer'),
                     ('--failover','event','https://backup.invalid'),
                     ('--failover','buses','http://backup.invalid'),
                     ('--mirror', 'https://user:secret@host.invalid'),
                     ('--maintenance', 'on', '--message', 'missing expiry')]:
            self.assertNotEqual(self.cli(*args).returncode, 0)
        self.assertEqual(self.document.read_bytes(), DOCUMENT.read_bytes())

    def test_mobile_only_fleet_bindings(self):
        for name in ['fleet.html','coach-model.mjs', 'fleet-map.mjs', 'fleet-motion.mjs', 'fleet-view.mjs',
                     'map-provider.js', 'api-config.js', 'site-status.js', 'analytics.js']:
            copy(ROOT / 'frontend' / name, self.directory)
        prepare(self.directory)
        self.assertEqual((self.directory / "fleet-sleep.html").read_bytes(), (ROOT / "mobile/fleet-sleep.html").read_bytes())
        for name, source in [('site-status.js', 'status'), ('fleet-map.mjs', 'body')]:
            binding = (self.directory / name).read_text()
            self.assertIn(f'if ({source}.kind === "sleep") openFleetSleep({source}); else location.replace("./maintenance.html"', binding)
        self.assertIn('state.expires_at', (self.directory / "site-status.js").read_text())
        for file in self.directory.glob('*.js'):
            self.assertNotIn('onrender.com', file.read_text())
        for file in self.directory.iterdir():
            if file.suffix in {'.mjs','.html','.js'}:
                for text in ('api.maptiler.com','const mapKey =','noidabus.netlify.app','/api/web-status'):
                    self.assertNotIn(text, file.read_text(),file.name)
        self.assertIn('window.NoidaMobile.fleetBuses', (self.directory / 'api-config.js').read_text())
        self.assertIn('window.NoidaMobile.catalogue', (self.directory / 'fleet-motion.mjs').read_text())
        self.assertIn('window.NoidaMobile.fleetStatus', (self.directory / 'site-status.js').read_text())


if __name__ == '__main__':
    unittest.main()
