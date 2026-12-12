import os
import unittest
from unittest.mock import patch

import accounts
import app as application
from source_discovery import is_search_page
from source_search import selection_page


ROOT = 'https://www.xingchenys.com'
PROGRAM = dict(source='xingchen', item='9129', episode='2-4')


class XingchenTests(unittest.TestCase):
    def setUp(self):
        self.client = application.app.test_client()
        application.rate_buckets.clear()

    @patch.dict(os.environ, DISCOVERY_SEARCH_ENABLED='1', DISCOVERY_DISABLED_SEARCH_SOURCES='')
    @patch('source_search._fetch_path', side_effect=AssertionError('verification stays local'))
    def test_native_catalogue_and_room(self, _fetch):
        self.assertIn('data-live-source="xingchen"', self.client.get('/discover').text)
        search = self.client.post('/api/discover/search', json=dict(source='xingchen', q='斗破苍穹'))
        self.assertEqual(search.json['status'], 'client_required')
        detail = self.client.post('/api/discover/detail', json=dict(source='xingchen', page_url=ROOT+'/movie/9129.html'))
        self.assertEqual(detail.json['status'], 'client_required')
        self.assertEqual(detail.json['page_url'], ROOT+'/movie/9129/')
        self.assertTrue(is_search_page(ROOT+'/search/abc/'))
        with patch.dict(application.room_programs, {}), patch.dict(application.room_activity, {}):
            room = self.client.post('/api/watch-rooms', json=dict(selection=PROGRAM))
            self.assertEqual(room.status_code, 201)
            result = self.client.get('/api/watch-rooms/'+room.json['room']+'/program').json
            self.assertEqual(result['program'], dict(PROGRAM, page=ROOT+'/watch/9129-2-4/', exact_episode=True))
        self.assertEqual(accounts.history_key(PROGRAM), 'xingchen:9129:2-4')
        for invalid in ['0-4', '2-0', '2-4?token=x', '2-4-1', 'ep1']:
            self.assertIsNone(selection_page('xingchen', '9129', invalid))
            with self.assertRaises(ValueError):
                accounts.history_key(dict(PROGRAM, episode=invalid))

    @patch.dict(os.environ, DISCOVERY_DISABLED_SEARCH_SOURCES='xingchen')
    def test_disabled_source(self):
        self.assertNotIn('data-live-source="xingchen"', self.client.get('/discover').text)
        self.assertEqual(self.client.post('/api/watch-rooms', json=dict(selection=PROGRAM)).status_code, 400)
