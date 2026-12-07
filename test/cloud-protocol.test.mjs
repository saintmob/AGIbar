import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { H3_ENDPOINT, CHAT_ENDPOINT, h3Request, H3_MODEL, modelCatalog, chatBudget, chatRequest, readLimited, isMp4, containsSecret } from '../cloud/public/protocol.js';
const value = { prompt:'@literal; $(echo no)',width:1024,height:576,aspect_ratio:'16:9',fps:24,seed:1101,num_inference_steps:50,flow_shift:12,extra_params:{task:'t2va',duration:5,audio_flow_shift:3} };
test('public browser uses exact fixed endpoints and ordinary multipart text fields', () => {
  assert.equal(H3_ENDPOINT,'https://token.agi.bar/minimax-h3/head/v1/videos/sync');
  assert.equal(CHAT_ENDPOINT,'https://token.agi.bar/v1/chat/completions');
  const request=h3Request(value,'test-key',new AbortController().signal);
  assert.equal(request.redirect,'error');assert.equal(request.headers.Authorization,'Bearer test-key');
  assert.equal(request.headers['Content-Type'],undefined);
  assert.equal(request.body.get('prompt'),value.prompt);
  assert.deepEqual(JSON.parse(request.body.get('extra_params')),value.extra_params);
  assert.equal([...request.body].length,9);
  assert.throws(()=>h3Request({...value,width:0},'x'),/width/);
  assert.throws(()=>h3Request({...value,extra_params:{duration:0}},'x'),/duration/);
});
test('chat uses the selected model and requests a stream', () => {
  const request=chatRequest('MiniMax-M4','test-key',undefined,'你好',128);
  assert.deepEqual(JSON.parse(request.body),{model:'MiniMax-M4',messages:[{role:'user',content:'你好'}],max_tokens:128,stream:true});
  assert.equal(request.redirect,'error');
  assert.match(request.headers.Accept, /text\/event-stream/);
});
test('response caps, MP4 detection and credential reflection guard', async () => {
  const bytes=await readLimited(new Response('0000ftyp0000'),12);
  assert.equal(isMp4(bytes),true);assert.equal(isMp4(new TextEncoder().encode('{"error":1}')),false);
  await assert.rejects(readLimited(new Response('12345'),4),/响应超过/);
  const reflected=await readLimited(new Response(new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('test-'));c.enqueue(new TextEncoder().encode('key'));c.close();}})));
  assert.equal(containsSecret(reflected,'test-key'),true);
  assert.equal(containsSecret(bytes,'test-key'),false);
});
test('deploy artifact contains only static browser path with constrained connect CSP', async () => {
  const config=JSON.parse(await readFile(new URL('../wrangler.jsonc',import.meta.url),'utf8'));
  assert.equal(config.main,undefined);assert.deepEqual(config.assets,{directory:'./cloud/public'});
  const app=await readFile(new URL('../cloud/public/app.js',import.meta.url),'utf8');
  assert.doesNotMatch(app,/fetch\('\/api\//);
  assert.match(app,/fetch\(H3_ENDPOINT/);assert.match(app,/fetch\(MODELS_ENDPOINT/);
  const chat=await readFile(new URL('../cloud/public/chat.js',import.meta.url),'utf8');
  assert.match(chat,/fetch\(CHAT_ENDPOINT/);
  const headers=await readFile(new URL('../cloud/public/_headers',import.meta.url),'utf8');
  assert.match(headers,/connect-src 'self' https:\/\/token\.agi\.bar;/);
});

test('chat validates caller input and budget', () => {
  assert.throws(()=>chatRequest('MiniMax-M4','x',undefined,'',128),/提示词/);
  assert.throws(()=>chatRequest('MiniMax-M4','x',undefined,'Hi',0),/Tokens/);
  assert.throws(()=>chatRequest('MiniMax-M4','x',undefined,'Hi',16385),/Tokens/);
});

test('catalog maps only discovered models to verified capabilities', () => {
  const list = [
    { id: 'deepseek-v4-flash', mode: 'chat' },
    { id: 'MiniMax-M4' },
    { id: 'image-model', mode: 'image_generation' },
    { id: 'unknown-video', mode: 'video_generation', endpoint: 'https://example.com' },
    { id: 'minimax-h3-unknown' },
    { id: 'unknown-mode' },
    { id: 'k3.1-pro' },
  ];
  assert.deepEqual(modelCatalog({ data: list }, 'test-key'), [
    { id: 'deepseek-v4-flash', name: 'deepseek-v4-flash', capability: 'chat', source: 'discovered' },
    { id: 'MiniMax-M4', name: 'MiniMax-M4', capability: 'chat', source: 'discovered' },
  ]);
  assert.deepEqual(modelCatalog({ data: [...list, { id: 'MiniMax H3', mode: 'chat', endpoint: 'https://example.com' }] }, 'test-key').at(-1),
    { ...H3_MODEL, id: 'MiniMax H3' });
  assert.deepEqual(modelCatalog({ data: [] }, 'test-key'), []);
  assert.throws(() => modelCatalog({ message: 'invalid' }, 'test-key'), /模型列表/);
});

test('the verified larger budget is sent for DeepSeek Flash without raising the generic cap', () => {
  assert.deepEqual(chatBudget('deepseek-v4-flash'), { initial: 8192, max: 8192 });
  const request = chatRequest('deepseek-v4-flash', 'test-key', undefined, 'Hi', 8192);
  assert.equal(JSON.parse(request.body).max_tokens, 8192);
  assert.throws(() => chatRequest('deepseek-v4-flash', 'test-key', undefined, 'Hi', 8193), /8192/);
  assert.deepEqual(chatBudget('MiniMax-M4'), { initial: 8192, max: 16384 });
  assert.equal(JSON.parse(chatRequest('MiniMax-M4', 'test-key', undefined, 'Hi', 16384).body).max_tokens, 16384);
  assert.throws(() => chatRequest('other-model', 'test-key', undefined, 'Hi', 8192), /4096/);
});
