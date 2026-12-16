import json
import os
import unittest
from unittest.mock import patch, MagicMock

import app as application
import danmaku_service as service


class DanmakuTests(unittest.TestCase):
    def setUp(self):
        config = patch.dict(os.environ, DANMAKU_API_BASE="", DANMAKU_API_TOKEN="", DANMAKU_PROVIDER="")
        config.start()
        self.addCleanup(config.stop)
        application.rate_buckets.clear()
        service._cache.clear()
        self.sockets = []
        self.client = application.app.test_client()
        self.created = self.client.post('/api/watch-rooms', json={'selection':{'source':'sample','item':'sintel','episode':'video'}}).json
        self.room = self.created['room']

    def tearDown(self):
        for client in self.sockets:
            client.disconnect()

    def connect(self, room=None, role="member"):
        client=application.socketio.test_client(application.app)
        self.sockets.append(client)
        client.emit('join', {'room':room or self.room,'username':'真实成员','role':role})
        return client

    def test_friend_messages_use_membership_and_episode_revision(self):
        first=self.connect(role='companion');second=self.connect();outsider=self.connect('other-test-room')
        first.emit('video_event',dict(room=self.room,type='seek',time=60,program_revision=1))
        for client in (first,second,outsider):client.get_received()
        payload=dict(room=self.room,message='<b>大家好</b>',time=60,program_revision=1,username='冒名')
        self.assertTrue(first.emit('danmaku_message',payload,callback=True)['ok'])
        pushed=[e['args'][0] for e in second.get_received() if e['name']=='danmaku_message']
        self.assertEqual(pushed[0]['username'],'真实成员')
        self.assertFalse([e for e in outsider.get_received() if e['name']=='danmaku_message'])
        self.assertFalse(outsider.emit('danmaku_message',payload,callback=True)['ok'])
        self.assertFalse(first.emit('danmaku_message',{**payload,'program_revision':0},callback=True)['ok'])
        self.assertFalse(first.emit('danmaku_message',{**payload,'time':float('nan')},callback=True)['ok'])
        self.assertFalse(first.emit('danmaku_message',{**payload,'time':500},callback=True)['ok'])
        self.assertEqual(len(second.emit('request_danmaku',dict(room=self.room,program_revision=1),callback=True)['items']),1)

    def test_rate_limit_and_episode_change_clear(self):
        first=self.connect(role='companion');first.emit('video_event',dict(room=self.room,type='seek',time=60,program_revision=1))
        p=dict(room=self.room,message='hello',time=60,program_revision=1)
        for _ in range(5):self.assertTrue(first.emit('danmaku_message',p,callback=True)['ok'])
        self.assertFalse(first.emit('danmaku_message',p,callback=True)['ok'])
        self.client.put('/api/watch-rooms/'+self.room+'/program',json={'selection':{'source':'sample','item':'bunny','episode':'video'}},headers={'Authorization':'Bearer '+self.created['owner']})
        self.assertNotIn(self.room,application.room_danmaku)
        self.assertFalse(first.emit('request_danmaku',dict(room=self.room,program_revision=1),callback=True)['ok'])

    def test_missing_credentials_are_explicit_and_no_external_request(self):
        with patch.dict(os.environ,{'DANDANPLAY_APP_ID':'','DANDANPLAY_APP_SECRET':''}),patch.object(service.requests,'get') as get:
            self.assertFalse(self.client.get('/api/danmaku/status').json['available'])
            self.assertEqual(self.client.get('/api/danmaku/search?q=测试').status_code,503)
            self.assertEqual(self.client.get('/api/danmaku/comments/123').status_code,503)
            get.assert_not_called()

    def test_public_payload_is_normalized_and_private_provider_fields_are_not_forwarded(self):
        with patch.object(service,'_get',return_value={'animes':[{'animeTitle':'测试','episodes':[{'episodeId':123,'episodeTitle':'第1集','secret':'x'}]}]}):
            self.assertEqual(service.search('测试'),[{'id':'123','title':'测试','episode':'第1集'}])
        with patch.object(service,'_get',return_value={'comments':[{'p':'12.5,1,16777215,user','m':'hello','user':'private'},{'p':'nan,1','m':'bad'}]}):
            self.assertEqual(service.comments('123'),[{'id':'public-0','time':12.5,'text':'hello','kind':'public'}])
        with self.assertRaises(service.DanmakuError):service.comments('../../admin')

    def test_signed_api_uses_fixed_host_no_redirect_and_cache(self):
        response=MagicMock();response.status_code=200;response.iter_content.return_value=[json.dumps({'comments':[]}).encode()]
        response.__enter__.return_value=response
        with patch.dict(os.environ,{'DANDANPLAY_APP_ID':'test-app','DANDANPLAY_APP_SECRET':'do-not-expose'}),patch.object(service.requests,'get',return_value=response) as get:
            service.comments('123');service.comments('123');get.assert_called_once()
            args,kwargs=get.call_args;self.assertEqual(args[0],'https://api.dandanplay.net/api/v2/comment/123')
            self.assertFalse(kwargs['allow_redirects']);self.assertIn('X-Signature',kwargs['headers'])
            self.assertNotIn('do-not-expose',str(kwargs));self.assertNotIn('AppSecret',str(kwargs))

    def test_client_templates_load_features_without_exposing_provider_secret(self):
        page=self.client.get('/mobile-room/history-danmaku-test').text
        for item in ['room-experience.js','watch-history.js','danmaku-core.js','messageMode']:self.assertIn(item,page)
        self.assertNotIn('APP_SECRET',page)
        self.assertIn('watchHistoryDialog',self.client.get('/discover').text)

    def test_custom_server_without_developer_account_and_private_token(self):
        env = dict(DANMAKU_API_BASE='https://dm.example.org/private-prefix/api/v2/',
                   DANMAKU_API_TOKEN='custom-token', DANDANPLAY_APP_ID='', DANDANPLAY_APP_SECRET='')
        response = MagicMock(status_code=200)
        response.__enter__.return_value = response
        episode = {'episodeId': 998877665544332211, 'episodeNumber': '210', 'private': 'ignored'}
        response.iter_content.return_value = [json.dumps({'animes': [
            {'animeTitle': '测试年番', 'episodes': [episode]}]}).encode()]
        with patch.dict(os.environ, env), patch.object(service.requests, 'get', return_value=response) as get:
            status = self.client.get('/api/danmaku/status').json
            self.assertTrue(status['available'] and status['custom'])
            self.assertNotIn('private-prefix', str(status))
            self.assertNotIn('custom-token', str(status))
            rows = self.client.get('/api/danmaku/search?q=测试年番&episode=210&url=https://other.example').json
            self.assertEqual(rows['results'], [{'id': str(episode['episodeId']), 'title': '测试年番',
                                               'episode': '第210集', 'number': 210}])
            args, options = get.call_args
            self.assertEqual(args[0], env['DANMAKU_API_BASE']+'search/episodes')
            self.assertEqual(options['params'], {'anime':'测试年番', 'v2':'true', 'episode':'210'})
            self.assertEqual(options['headers']['Authorization'], 'Bearer custom-token')
            self.assertNotIn('X-AppId', options['headers'])
            self.assertFalse(options['allow_redirects'])

    def test_danmu_api_path_auth_metadata_and_transient_ids(self):
        env = dict(DANMAKU_PROVIDER='danmu_api', DANMAKU_API_BASE='http://danmu-api:9321/api/v2',
                   DANMAKU_API_TOKEN='test-only', DANDANPLAY_APP_ID='unused', DANDANPLAY_APP_SECRET='unused')
        response = MagicMock(status_code=200)
        response.__enter__.return_value = response
        with patch.dict(os.environ, env), patch.object(service.requests, 'get', return_value=response) as get:
            status = self.client.get('/api/danmaku/status').json
            self.assertTrue(status['available'] and status['aggregate'])
            self.assertNotIn('test-only', str(status))
            for ident in (10002, 10025):
                response.iter_content.return_value = [json.dumps({'animes': [{
                    'animeTitle':'测试剧 第2季(2022)【动漫】from tencent',
                    'episodes':[{'episodeId':ident,'episodeTitle':'【qq】 第210集 重逢','url':'private'}]
                }]}).encode()]
                rows = self.client.get('/api/danmaku/search?q=测试剧&episode=210').json['results']
                self.assertEqual(rows, [dict(id=str(ident), title='测试剧 第2季', year='2022',
                                             category='动漫', platform='tencent', episode='第210集 重逢')])
                self.assertEqual(get.call_args.args[0], 'http://danmu-api:9321/test-only/api/v2/search/episodes')
                self.assertEqual(get.call_args.kwargs['params'], {'anime':'测试剧','episode':'210'})
                self.assertNotIn('Authorization', get.call_args.kwargs['headers'])
                self.assertNotIn('X-AppId', get.call_args.kwargs['headers'])
            response.iter_content.return_value = [b'{"comments":[{"p":"12.5,1,0","m":"ok"}]}']
            self.assertEqual(service.comments('10025')[0]['time'], 12.5)
            self.assertEqual(get.call_args.kwargs['params'], {'format':'json'})

    def test_danmu_api_rejects_missing_config_or_other_cleartext_hosts(self):
        with patch.dict(os.environ, DANMAKU_PROVIDER='danmu_api', DANDANPLAY_APP_ID='unused',
                        DANDANPLAY_APP_SECRET='unused'), patch.object(service.requests, 'get') as get:
            for base, token in [('', 'secret'), ('http://danmu-api:9321/api/v2', ''),
                                ('http://danmu-api:9321/other', 'secret'),
                                ('http://danmu-api:9321/api/v2', '../invalid'),
                                ('http://other:9321/api/v2', 'secret')]:
                os.environ.update(DANMAKU_API_BASE=base, DANMAKU_API_TOKEN=token)
                self.assertFalse(service.status()['available'])
                with self.assertRaises(service.DanmakuError):
                    service.search('测试')
            get.assert_not_called()

    def test_custom_provider_cache_and_secrets_are_isolated(self):
        response = MagicMock(status_code=200)
        response.__enter__.return_value = response
        response.iter_content.return_value = [b'{"comments":[{"p":"1,1,0","m":"test"}]}']
        with patch.dict(os.environ, DANDANPLAY_APP_ID='app', DANDANPLAY_APP_SECRET='secret'), \
                patch.object(service.requests, 'get', return_value=response) as get:
            service.comments('123')
            for i in (1, 2):
                os.environ['DANMAKU_API_BASE'] = f'https://dm{i}.example.org/api/v2'
                service.comments('123')
                service.comments('123')
                self.assertEqual(get.call_count, i+1)
                self.assertEqual(get.call_args.args[0], f'https://dm{i}.example.org/api/v2/comment/123')
                for header in ('Authorization', 'X-AppId', 'X-Signature'):
                    self.assertNotIn(header, get.call_args.kwargs['headers'])

    def test_invalid_config_redirect_timeout_and_oversize_do_not_leak_secrets_or_fall_back(self):
        with patch.dict(os.environ, DANDANPLAY_APP_ID='app', DANDANPLAY_APP_SECRET='secret',
                        DANMAKU_API_TOKEN='private-token'), patch.object(service.requests, 'get') as get:
            for base in ['http://public.example/api', '/', 'https://u:p@dm.example', 'https://host:invalid',
                         'https://dm.example/?token=abc', 'https://dm.example/#abc']:
                os.environ['DANMAKU_API_BASE'] = base
                self.assertFalse(service.configured())
                with self.assertRaises(service.DanmakuError):
                    service.comments('456')
            get.assert_not_called()
            os.environ['DANMAKU_API_BASE'] = 'https://dm.example/private-token'
            r = get.return_value.__enter__.return_value
            r.status_code = 302
            r.headers = {'Location':'https://cas.dandanplay.net/api/comment/456'}
            with self.assertRaises(service.DanmakuError):
                service.comments('456')
            get.assert_called_once()
            r.status_code = 200
            r.iter_content.return_value = [b' ' * (service.MAX_BYTES + 1)]
            with self.assertRaises(service.DanmakuError):
                service.comments('456')
            get.side_effect = service.requests.Timeout('private-token')
            reply = self.client.get('/api/danmaku/comments/456')
            self.assertEqual(reply.status_code, 503)
            self.assertNotIn('private-token', reply.text)

    def test_official_cdn_redirect_strips_credentials_and_blocks_foreign_targets(self):
        redirect=MagicMock();redirect.status_code=302;redirect.__enter__.return_value=redirect
        final=MagicMock();final.status_code=200;final.__enter__.return_value=final;final.iter_content.return_value=[b'{"comments":[]}']
        with patch.dict(os.environ,{'DANDANPLAY_APP_ID':'test-app','DANDANPLAY_APP_SECRET':'secret'}):
            redirect.headers={'Location':'https://cas.dandanplay.net/api/comment/123?from=0'}
            with patch.object(service.requests,'get',side_effect=[redirect,final]) as get:
                service.comments('123');self.assertEqual(get.call_count,2)
                self.assertNotIn('X-AppId',get.call_args.kwargs['headers'])
                self.assertNotIn('X-Signature',get.call_args.kwargs['headers'])
            service._cache.clear();redirect.headers={'Location':'https://127.0.0.1/private'}
            with patch.object(service.requests,'get',return_value=redirect) as get:
                with self.assertRaises(service.DanmakuError):service.comments('123')
                get.assert_called_once()


if __name__=='__main__':unittest.main()
