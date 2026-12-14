from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name('smoke_test.sh')


class SmokeModelSelectionTest(unittest.TestCase):
    def run_smoke(self, models, ending='response.completed', text='OK'):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / '.env').write_text('')
            binary = root / 'bin'
            binary.mkdir()
            docker = binary / 'docker'
            docker.write_text('#!/bin/sh\nprintf "52\\t1\\t1\\tsk-test-admin-fixture\\n"\n')
            docker.chmod(0o755)
            curl = binary / 'curl'
            curl.write_text('#!' + sys.executable + '''
import json,os,sys
args=sys.argv[1:]
url=args[-1]
if '/v1/models' in url:
 models=json.loads(os.environ['TEST_MODELS'])
 if '?' in url:
  print(json.dumps({'data':[{'id':m} for m in models], 'models':[{'slug':'gpt-6.3-astra','supported_reasoning_levels':[{'effort':effort} for effort in ['low','medium','high','xhigh','max']], 'multi_agent_reasoning_effort':'max'}]}))
 else:
  print(json.dumps({'data':[{'id':m} for m in models]}))
elif url.endswith('/v1/responses'):
 payload=json.loads(args[args.index('-d')+1])
 assert payload['stream'] and 'Accept: text/event-stream' in args
 with open(os.environ['TEST_INFERENCE_LOG'],'w') as f: f.write(payload['model'])
 for delta in os.environ['TEST_TEXT']:
  print('data:',json.dumps({'type':'response.output_text.delta','delta':delta}))
 if os.environ['TEST_ENDING']:
  print('data:',json.dumps({'type':os.environ['TEST_ENDING'],'response':{'status':'completed'}}))
 print('data: [DONE]')
else:
 print('HTTP/1.1 200 OK')
''')
            curl.chmod(0o755)
            log = root / 'inference'
            env = {**os.environ, 'PATH': str(binary) + ':' + os.environ['PATH'],
                   'TEST_ENDING': ending, 'TEST_TEXT': text,
                   'APP_DIR': str(root), 'TEST_MODELS': json.dumps(models), 'TEST_INFERENCE_LOG': str(log)}
            result = subprocess.run(['bash', str(SCRIPT), '--profile', 'codex', '--mode', 'responses'],
                                    env=env, text=True, capture_output=True)
            return result, log.read_text() if log.exists() else None

    def test_restricted_admin_token_uses_a_visible_routable_model(self):
        result, model = self.run_smoke(['gpt-6-sol', 'gpt-5.6'])
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(model, 'gpt-6-sol')
        self.assertNotIn('sk-test-admin-fixture', result.stdout + result.stderr)

    def test_retired_default_is_skipped_even_when_stale_metadata_permits_it(self):
        result, model = self.run_smoke(['gpt-6-sol', 'gpt-5.5'])
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(model, 'gpt-6-sol')

    def test_latest_sol_is_preferred_when_visible(self):
        result, model = self.run_smoke(['gpt-6.1-sol', 'gpt-6.2-sol'])
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(model, 'gpt-6.2-sol')

    def test_stream_requires_successful_completion_and_visible_output(self):
        for ending, text in [('', 'OK'), ('response.failed', 'OK'), ('response.incomplete', 'OK'),
                             ('error', 'OK'), ('response.completed', ''), ('response.completed', 'NOT OK')]:
            with self.subTest(ending=ending, text=text):
                result, model = self.run_smoke(['gpt-6.2-sol'], ending, text)
                self.assertEqual(model, 'gpt-6.2-sol')
                self.assertNotEqual(result.returncode, 0)
                self.assertNotIn('sk-test-admin-fixture', result.stdout + result.stderr)

    def test_empty_or_non_codex_model_list_fails_before_inference(self):
        for models in ([], ['gpt-image-2-4K'], ['claude-sonnet-4-6']):
            with self.subTest(models=models):
                result, model = self.run_smoke(models)
                self.assertNotEqual(result.returncode, 0)
                self.assertIsNone(model)

    def test_codex_catalog_mode_checks_gpt63_and_ultra_mapping(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / '.env').write_text('')
            binary = root / 'bin'
            binary.mkdir()
            docker = binary / 'docker'
            docker.write_text('#!/bin/sh\nprintf "52\\t1\\t1\\tsk-test-admin-fixture\\n"\n')
            docker.chmod(0o755)
            curl = binary / 'curl'
            curl.write_text('#!' + sys.executable + '''
import json,sys
url=sys.argv[-1]
if url.endswith('/v1/models?client_version=0.177.0'):
 print(json.dumps({'models':[{'slug':'gpt-6.3-astra','supported_reasoning_levels':[{'effort':effort} for effort in ['low','medium','high','xhigh','max']], 'multi_agent_reasoning_effort':'max'}]}))
else:
 print('HTTP/1.1 200 OK')
''')
            curl.chmod(0o755)
            env = {**os.environ, 'PATH': str(binary) + ':' + os.environ['PATH'], 'APP_DIR': str(root)}
            result = subprocess.run(['bash', str(SCRIPT), '--profile', 'codex', '--mode', 'catalog'],
                                    env=env, text=True, capture_output=True)
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            self.assertIn('Ultra maps to max', result.stdout)
            self.assertNotIn('sk-test-admin-fixture', result.stdout + result.stderr)


if __name__ == '__main__':
    unittest.main()
