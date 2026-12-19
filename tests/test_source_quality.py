import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

import app
import source_quality as quality


READY = dict(revision=1, source='xingchen', line='6', kind='ready', height=1080, wait=2)
FAILED = dict(revision=1, source='xingchen', line='6', kind='failed')
MINUTE = dict(revision=1, source='xingchen', line='6', kind='minute', stalls=1, height=1080)


class SharedQualityTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / 'accounts.sqlite3'
        self.store = quality.Store()
        self.client = app.app.test_client()
        app.rate_buckets.clear()
        for p in (patch.dict(app.app.config, ACCOUNT_DATABASE=str(self.path)),
                  patch.object(app, 'quality_store', self.store),
                  patch.object(app, 'quality_admission', quality.Admission())):
            p.start()
            self.addCleanup(p.stop)

    def test_validation_denies_private_data_arbitrary_keys_and_invalid_metrics(self):
        for sample in (READY, FAILED, MINUTE, dict(READY, source='kanju', line='')):
            self.assertTrue(quality.valid_sample(sample))
        for change in (dict(height=True), dict(height=-1), dict(wait=61), dict(line='ep-4'),
                       dict(item='title'), dict(source=[]), dict(source='unlisted'), dict(kind='other'),
                       dict(source='kanju'), dict(revision=1.0), dict(line='1-3')):
            self.assertFalse(quality.valid_sample({**READY, **change}))
        self.assertFalse(quality.valid_sample(dict(MINUTE, stalls=21)))

    def test_rate_limited_per_line_even_on_reconnect(self):
        admit = quality.Admission().admit
        self.assertIsNone(admit('a', MINUTE, 0))
        self.assertEqual(admit('a', READY, 10), 'ready')
        self.assertIsNone(admit('a', READY, 20))
        self.assertIsNone(admit('a', MINUTE, 30))
        self.assertEqual(admit('a', MINUTE, 70), 'minute')
        self.assertEqual(admit('a', FAILED, 80), 'dropped')
        self.assertIsNone(admit('a', FAILED, 81))
        self.assertEqual(admit('a', dict(READY, line='7'), 82), 'ready')
        self.assertEqual(admit('a', READY, 191), 'ready')

    def test_new_device_sees_aggregate_not_members_or_episode(self):
        room = self.client.post('/api/watch-rooms', json={'selection':dict(
            source='kanju', item='private', episode='ep-one')}).json['room']
        self.addCleanup(app.room_programs.pop, room, None)
        def results():
            return self.client.get('/api/discover/source-quality').json['scores']
        for i in range(4):
            client = app.socketio.test_client(app.app)
            self.addCleanup(client.disconnect)
            client.emit('source_quality', READY)
            client.emit('join', dict(room=room, username='member'+str(i),
                client_key='private-client-key-'+str(i), role='companion' if not i else 'member'))
            client.emit('source_quality', dict(READY, revision=9))
            client.emit('source_quality', READY)
            if i < 3:
                self.assertEqual(results(), [])
        self.assertEqual(results(), [dict(source='xingchen', line='6', score=1080)])
        with closing(sqlite3.connect(self.path.with_name('source-quality.sqlite3'))) as db:
            self.assertEqual(db.execute('SELECT source,line,ready FROM quality_hour').fetchall(),
                             [('xingchen','6',3)])
        self.assertFalse(self.path.exists())

    def test_rolling_retention_cold_start_outage_and_persistence(self):
        with patch('source_quality.time.time',return_value=3600000) as clock:
            for _ in range(12):
                self.store.access(self.path, READY, 'ready')
            self.assertEqual(quality.Store().access(self.path)[0]['score'],1080)
            self.store.access(self.path, MINUTE, 'minute')
            self.assertLess(self.store.access(self.path)[0]['score'],1080)
            clock.return_value += 7200
            for _ in range(3):
                self.store.access(self.path, FAILED, 'failed')
            self.assertEqual(self.store.access(self.path)[0]['score'],-3000)
            clock.return_value += 168*3600
            self.assertEqual(self.store.access(self.path),[])
            with closing(sqlite3.connect(self.path.with_name('source-quality.sqlite3'))) as db:
                self.assertEqual(db.execute('SELECT COUNT(*) FROM quality_hour').fetchone()[0],0)
