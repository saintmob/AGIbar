import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import * as protocol from '../cloud/public/protocol.js';

const KEY = 'sk-agibar-' + 'a'.repeat(43);
const NEXT_KEY = 'sk-agibar-' + 'b'.repeat(43);
const M4 = 'MiniMax-M4';
const DEEPSEEK = 'deepseek-v4-flash';
const modelList = { data: [
  { id: DEEPSEEK, mode: 'chat' },
  { id: M4 },
  { id: 'text-embedding', mode: 'embedding' },
  { id: M4 },
] };
const H3 = 'minimax-h3/head';
const videoCatalog = { data: [...modelList.data, { id: H3 }] };
const NS = 'agibar.public.v1.';
const withKey = key => ({ [NS + 'settings']: JSON.stringify({ apiKey: key }) });
const settle = () => new Promise(resolve => setImmediate(resolve));
const json = (data, status = 200) => new Response(JSON.stringify(data), { status });

async function page(initial = {}, fetcher) {
  const elements = new Map(), callbacks = [], storage = new Map(Object.entries(initial)), requests = [], clipboard = [];
  const document = { querySelector: element, getElementById: id => element('#' + id), createElement: () => element(Symbol()) };
  function element(key) {
    if (!elements.has(key)) elements.set(key, {
      id: typeof key === 'string' ? key.replace(/^#/, '') : '',
      value: '', type: 'password', hidden: false, textContent: '', handlers: {}, children: [], attributes: {},
      classList: { toggle() {} },
      setAttribute(name, value) { this.attributes[name] = value; },
      addEventListener(type, fn) { (this.handlers[type] ??= []).push(fn); },
      fire(type, event = {}) { for (const fn of this.handlers[type] || []) fn({ preventDefault() {}, ...event }); },
      click() { this.fire('click'); },
      submit() { this.fire('submit'); },
      replaceChildren(...children) { this.children = children; },
      append(child) { this.children.push(child); },
      showModal() { this.open = true; },
      close() { this.open = false; },
      focus() { document.activeElement = this; },
      contains(target) { return this === target || (this.id === 'config' && target?.id === 'api-key'); },
    });
    return elements.get(key);
  }
  const form = element('#h3-form');
  form.elements = [];
  for (const name of ['prompt','width','height','aspect_ratio','fps','seed','num_inference_steps','flow_shift','extra_params','duration']) {
    const input = element(`field-${name}`);
    input.name = name; form.elements.push(input); form.elements[name] = input;
  }
  class FormData {
    constructor(form) { this.data = form ? form.elements.map(e => [e.name, e.value]) : []; }
    [Symbol.iterator]() { return this.data[Symbol.iterator](); }
  }
  const timers = new Map();
  let timerId = 0;
  const ctx = vm.createContext({
    ...protocol,
    document,
    window: { addEventListener(type, callback) { callbacks.push([type, callback]); } },
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) },
    FormData, AbortController, Blob, TextDecoder, TypeError, Date, URL,
    crypto: { randomUUID: () => 'test-job' },
    navigator: { clipboard: { writeText: async text => clipboard.push(text) } },
    setTimeout: (fn, ms) => { timers.set(++timerId, { fn, ms }); return timerId; },
    clearTimeout: id => timers.delete(id), setInterval: () => ++timerId, clearInterval() {},
    fetch: async (url, options) => {
      requests.push({ url, options });
      return fetcher ? fetcher(url, options) : url === protocol.MODELS_ENDPOINT ? json(modelList) : json({ choices: [{ message: { content: '你好' } }] });
    },
  });
  for (const file of ['tabs.js', 'opencode.js', 'local-tools.js', 'chat-stream.js', 'chat.js', 'app.js']) {
    const source = await readFile(new URL(`../cloud/public/${file}`, import.meta.url), 'utf8');
    vm.runInContext(source.replace(/^import .*\n/gm, '').replace(/^export /gm, ''), ctx);
  }
  await settle();
  const tabs = () => element('#model-tabs').children;
  async function flushKeyTimer() {
    for (const [id, timer] of [...timers]) {
      if (timer.ms !== 400) continue;
      timers.delete(id);
      timer.fn();
    }
    await settle();
  }
  return { element, storage, timers, callbacks, requests, clipboard, tabs, document, flushKeyTimer, select: model => tabs().find(tab => tab.textContent === model).click(),
    key(value) { element('#api-key').value = value; element('#connection-form').submit(); },
    inputKey(value, event = {}) { element('#api-key').value = value; element('#api-key').fire('input', event); },
  };
}

test('retired shared key is removed without a request, and H3 history is restored', async () => {
  const ui = await page({
    [NS + 'history']: JSON.stringify([{ id: 'old', created: Date.now(), status: 'running' }]),
    [NS + 'monitor']: JSON.stringify({ enabled: true, nextAt: 0 }),
    ...withKey('sk-agi_bar-static'),
  });
  assert.equal(ui.element('#api-key').value, '');
  assert.equal(ui.requests.length, 0);
  assert.equal(ui.storage.has(NS + 'settings'), false);
  assert.equal(ui.storage.has(NS + 'monitor'), false);
  assert.equal(JSON.parse(ui.storage.get(NS + 'history'))[0].status, 'interrupted');
  ui.element('#refresh-models').click();
  assert.equal(ui.element('#config').hidden, false);
  assert.equal(ui.element('#model-workspace').hidden, true);
  ui.element('#h3-form').submit();
  assert.equal(ui.requests.length, 0);
});

test('personal key discovers and deduplicates chat tabs without a generation request', async () => {
  const ui = await page();
  ui.key(KEY);
  await settle();
  assert.equal(ui.element('#config').hidden, false);
  assert.equal(ui.element('#model-workspace').hidden, false);
  assert.deepEqual(ui.tabs().map(tab => tab.textContent), [DEEPSEEK, M4]);
  const [{ url, options }] = ui.requests;
  assert.equal(url, protocol.MODELS_ENDPOINT);
  assert.equal(options.method, 'GET');
  assert.equal(options.cache, 'no-store');
  assert.equal(options.headers.Authorization, `Bearer ${KEY}`);
  assert.equal(ui.requests.length, 1);
  ui.element('#model-tabs').fire('keydown', { target: ui.tabs()[0], key: 'End' });
  assert.equal(ui.element('#minimax').hidden, true);
  assert.equal(ui.element('#chat').hidden, false);
  assert.equal(ui.element('#chat-title').textContent, `${M4} · 对话`);
  assert.equal(ui.tabs()[1].attributes['aria-selected'], 'true');
  const reopened = await page(Object.fromEntries(ui.storage));
  assert.equal(reopened.element('#chat-title').textContent, `${M4} · 对话`);
  assert.deepEqual(reopened.requests.map(request => request.url), [protocol.MODELS_ENDPOINT]);
  reopened.element('#forget-key').click();
  assert.equal(reopened.tabs().length, 0);
  assert.equal(reopened.storage.has(NS + 'settings'), false);
});

test('discovery distinguishes HTTP auth failures and network failures and supports retry', async () => {
  let phase = 0;
  const ui = await page(withKey(KEY), async () => {
    if (phase === 0) return json({ error: KEY }, 401);
    if (phase === 1) throw new TypeError('Failed to fetch');
    return json(modelList);
  });
  assert.match(ui.element('#models-status').textContent, /401.*店内 token key/);
  assert.doesNotMatch(ui.element('#models-status').textContent, /sk-agibar-/);
  assert.equal(ui.tabs().length, 0);
  assert.equal(ui.element('#generate').disabled, true);
  ui.element('#h3-form').submit();
  assert.equal(ui.requests.length, 1);
  phase = 1; ui.element('#refresh-models').click(); await settle();
  assert.match(ui.element('#models-status').textContent, /WiFi.*CORS/);
  phase = 2; ui.element('#refresh-models').click(); await settle();
  assert.equal(ui.tabs().length, 2);
});

test('changing the key aborts old discovery and stale replies cannot replace tabs', async () => {
  let finishOld;
  const ui = await page(withKey(KEY), async (_url, options) =>
    options.headers.Authorization.endsWith(KEY)
      ? new Promise(resolve => { finishOld = resolve; })
      : json({ data: [{ id: 'new-model', mode: 'chat' }] }));
  ui.key(NEXT_KEY); await settle();
  assert.equal(ui.requests[0].options.signal.aborted, true);
  finishOld(json(modelList)); await settle();
  assert.deepEqual(ui.tabs().map(tab => tab.textContent), ['new-model']);
});

test('shared chat sends the exact model ID and retains independent results across tab changes', async () => {
  let finishM4;
  const ui = await page(withKey(KEY), async (url, request) => {
    if (url === protocol.MODELS_ENDPOINT) return json(modelList);
    const body = JSON.parse(request.body);
    if (body.model === M4) return new Promise(resolve => { finishM4 = resolve; });
    return json({ choices: [{ message: { content: 'DeepSeek 回复' } }] });
  });
  ui.select(M4);
  ui.element('#chat-prompt').value = '介绍广州';
  ui.element('#chat-tokens').value = '128';
  ui.element('#chat-form').submit(); ui.element('#chat-form').submit();
  assert.equal(ui.requests.length, 2);
  assert.deepEqual(JSON.parse(ui.requests[1].options.body), {
    model: M4, messages: [{ role: 'user', content: '介绍广州' }], max_tokens: 128, stream: true,
  });
  ui.select(DEEPSEEK);
  ui.element('#chat-form').submit();
  await settle();
  finishM4(json({ choices: [{ message: { content: 'M4 回复' } }] }));
  await settle();
  assert.equal(ui.element('#chat-result').textContent, 'DeepSeek 回复');
  ui.select(M4);
  assert.equal(ui.element('#chat-prompt').value, '介绍广州');
  assert.equal(ui.element('#chat-result').textContent, 'M4 回复');
  const restored = await page(Object.fromEntries(ui.storage));
  assert.equal(restored.element('#chat-result').textContent, 'M4 回复');
  assert.equal(restored.requests.length, 1);
});

test('only current catalog models receive tabs, including H3 when discovered', async () => {
  let catalog = modelList;
  const ui = await page(withKey(KEY), async url => {
    assert.equal(url, protocol.MODELS_ENDPOINT);
    return json(catalog);
  });
  assert.equal(ui.requests.length, 1);
  assert.match(ui.element('#models-status').textContent, /已连接.*2/);
  assert.deepEqual(ui.tabs().map(tab => tab.textContent), [DEEPSEEK, M4]);
  assert.equal(ui.element('#generate').disabled, true);
  ui.element('#h3-form').submit();
  catalog = videoCatalog;
  ui.element('#refresh-models').click(); await settle();
  assert.match(ui.element('#models-status').textContent, /已连接.*3/);
  ui.select('MiniMax H3 · 视频');
  assert.equal(ui.element('#generate').disabled, false);
  catalog = modelList;
  ui.element('#refresh-models').click(); await settle();
  assert.deepEqual(ui.tabs().map(tab => tab.textContent), [DEEPSEEK, M4]);
  assert.equal(ui.element('#minimax').hidden, true);
  catalog = { data: [] };
  ui.element('#refresh-models').click(); await settle();
  assert.equal(ui.tabs().length, 0);
  assert.equal(ui.element('#model-workspace').hidden, true);
  assert.equal(ui.element('#tool-method').hidden, true);
  assert.match(ui.element('#models-status').textContent, /暂无支持/);
  assert.deepEqual(ui.requests.map(request => request.url), Array(4).fill(protocol.MODELS_ENDPOINT));
});

test('OpenCode CLI and video methods share an exact key-free preview and copy action', async () => {
  const ui = await page(withKey(KEY), () => json(videoCatalog));
  ui.element('#use-tab-tools').click();
  const readTabs = () => ui.element('#tool-tabs').children;
  function copyPreview() {
    const text = ui.element('#tool-preview').textContent;
    assert.ok(!text.includes(KEY));
    ui.element('#copy-tool').click();
    assert.equal(ui.clipboard.at(-1), text);
    return text;
  }
  ui.select(M4);
  assert.deepEqual(readTabs().map(tab => tab.textContent), ['文字提示词', 'OpenCode CLI 命令', 'OpenCode CLI 配置']);
  assert.equal(readTabs()[0].attributes['aria-selected'], 'true');
  assert.equal(ui.element('#tool-desktop-note').hidden, false);
  assert.match(copyPreview(), /请查阅.*MiniMax-M4/);
  ui.element('#tool-tabs').fire('keydown', { target: readTabs()[0], key: 'ArrowRight' });
  assert.equal(ui.document.activeElement, readTabs()[1]);
  assert.match(copyPreview(), /agibar\/MiniMax-M4/);
  readTabs()[2].click();
  assert.deepEqual(Object.keys(JSON.parse(copyPreview()).providers.agibar.models), [M4]);

  ui.select('MiniMax H3 · 视频');
  assert.deepEqual(readTabs().map(tab => tab.textContent), ['文字提示词', 'curl 命令']);
  assert.equal(readTabs()[0].attributes['aria-selected'], 'true');
  assert.equal(ui.element('#tool-desktop-note').hidden, true);
  assert.match(ui.element('#tool-preview').textContent, /配置本机 MiniMax H3/);
  readTabs()[1].click();
  const command = copyPreview();
  assert.match(command, /curl --request POST --fail-with-body --http1.1/);
  assert.ok(command.split('\n').slice(0, -1).every(line => line.endsWith('\\')));
  ui.element('field-prompt').value = KEY;
  ui.element('#h3-form').fire('input');
  assert.match(ui.element('#tool-preview').textContent, /包含店内 token key/);
  assert.equal(ui.element('#copy-tool').disabled, true);
  ui.element('#copy-tool').click();
  assert.equal(ui.clipboard.length, 4);
  ui.select(M4);
  assert.equal(ui.element('#local-tools').hidden, false);
  assert.equal(readTabs()[2].attributes['aria-selected'], 'true');
  assert.equal(ui.requests.length, 1);
});

test('chat blocks reflected credentials and aborts in-flight requests on pagehide', async () => {
  let pending = false;
  const ui = await page(withKey(KEY), async url => url === protocol.MODELS_ENDPOINT ? json(modelList) :
    pending ? new Promise(() => {}) : json({ choices: [{ message: { content: KEY } }] }));
  ui.select(M4); ui.element('#chat-form').submit(); await settle();
  assert.match(ui.element('#chat-status').textContent, /包含密钥/);
  assert.equal(ui.storage.has(NS + `chat.${M4}`), false);
  pending = true; ui.element('#chat-form').submit();
  ui.callbacks.find(([type]) => type === 'pagehide')[1]();
  assert.equal(ui.requests.at(-1).options.signal.aborted, true);
});

test('existing Kimi state is available if the catalog still offers that model', async () => {
  const ui = await page({
    ...withKey(KEY), [NS + 'tab']: '"kimi"',
    [NS + 'kimi-chat']: JSON.stringify({ prompt: '旧问题', result: '旧回复' }),
  }, async () => json({ data: [{ id: 'k3.1-pro', mode: 'chat' }] }));
  assert.equal(ui.element('#chat-prompt').value, '旧问题');
  assert.equal(ui.element('#chat-result').textContent, '旧回复');
  ui.element('#clear-chat').click();
  const reopened = await page(Object.fromEntries(ui.storage), async () => json({ data: [{ id: 'k3.1-pro', mode: 'chat' }] }));
  assert.equal(reopened.element('#chat-result').textContent, '尚无对话结果。');
});

const waitForAbort = signal => new Promise((_, reject) => {
  signal.addEventListener('abort', () => reject(new Error('Cancelled')), { once: true });
});

test('directory refresh waits for chat or H3 to finish so their cancellation remains available', async () => {
  const ui = await page(withKey(KEY), (url, options) => url === protocol.MODELS_ENDPOINT
    ? json(videoCatalog) : waitForAbort(options.signal));
  ui.select(M4);
  ui.element('#chat-form').submit();
  assert.equal(ui.element('#refresh-models').disabled, true);
  ui.element('#refresh-models').click();
  assert.equal(ui.requests.length, 2);
  assert.equal(ui.element('#cancel-chat').hidden, false);
  ui.element('#cancel-chat').click();
  await settle();
  assert.equal(ui.requests[1].options.signal.aborted, true);
  assert.equal(ui.element('#refresh-models').disabled, false);

  ui.select('MiniMax H3 · 视频');
  ui.element('#h3-form').submit();
  assert.equal(ui.element('#refresh-models').disabled, true);
  ui.element('#refresh-models').click();
  assert.equal(ui.requests.length, 3);
  assert.equal(ui.element('#cancel').hidden, false);
  ui.element('#cancel').click();
  await settle();
  assert.equal(ui.requests[2].options.signal.aborted, true);
  assert.equal(ui.element('#refresh-models').disabled, false);
});

test('refresh prevents new model requests while the directory may change', async () => {
  let finishRefresh;
  let reloading = false;
  const ui = await page(withKey(KEY), url => {
    assert.equal(url, protocol.MODELS_ENDPOINT);
    return reloading ? new Promise(resolve => { finishRefresh = resolve; }) : json(videoCatalog);
  });
  reloading = true;
  ui.element('#refresh-models').click();
  assert.equal(ui.element('#send-chat').disabled, true);
  ui.element('#chat-form').submit();
  ui.select('MiniMax H3 · 视频');
  assert.equal(ui.element('#generate').disabled, true);
  ui.element('#h3-form').submit();
  assert.equal(ui.requests.length, 2);

  finishRefresh(json(modelList));
  await settle();
  assert.equal(ui.element('#minimax').hidden, true);
  assert.equal(ui.element('#send-chat').disabled, false);
  assert.equal(ui.element('#refresh-models').disabled, false);
});

test('OpenCode handoff reports unsupported model ID syntax without touching the clipboard', async () => {
  const model = 'model-{env:TEST_VALUE}';
  const ui = await page(withKey(KEY), async () => json({ data: [{ id: model, mode: 'chat' }] }));
  ui.select(model);
  ui.element('#use-tab-tools').click();
  ui.element('#tool-tabs').children[1].click();
  assert.match(ui.element('#tool-preview').textContent, /不适用于 OpenCode 配置/);
  assert.equal(ui.element('#copy-tool').disabled, true);
  ui.element('#copy-tool').click();
  ui.element('#tool-tabs').children[2].click();
  assert.match(ui.element('#tool-preview').textContent, /不适用于 OpenCode 配置/);
  ui.element('#copy-tool').click();
  assert.deepEqual(ui.clipboard, []);
});

const sseEvent = (delta, finishReason = null) =>
  `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finishReason }] })}\r\n\r\n`;

async function streamPage(initial = {}, model = M4) {
  let stream;
  let cancelled = false;
  const ui = await page({ ...withKey(KEY), ...initial }, async url => {
    if (url === protocol.MODELS_ENDPOINT) return json(modelList);
    return new Response(new ReadableStream({
      start(controller) { stream = controller; },
      cancel() { cancelled = true; },
    }), { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } });
  });
  ui.select(model);
  ui.element('#chat-form').submit();
  await settle();
  const encoder = new TextEncoder();
  return {
    ...ui,
    write: text => stream.enqueue(encoder.encode(text)),
    writeBytes: bytes => stream.enqueue(bytes),
    close: () => stream.close(),
    wasCancelled: () => cancelled,
  };
}

test('reasoning and text stream progressively across split UTF-8 and SSE lines', async () => {
  const ui = await streamPage();
  const body = JSON.parse(ui.requests[1].options.body);
  assert.equal(body.stream, true);
  assert.equal(body.max_tokens, 8192);
  const fixture = sseEvent({ reasoning_content: '推理一' });
  const bytes = new TextEncoder().encode(fixture);
  const firstChineseByte = bytes.findIndex(byte => byte > 127);
  ui.writeBytes(bytes.slice(0, firstChineseByte + 1));
  ui.writeBytes(bytes.slice(firstChineseByte + 1, -1));
  await settle();
  assert.equal(ui.element('#chat-reasoning').textContent, '');
  ui.writeBytes(bytes.slice(-1));
  await settle();
  assert.equal(ui.element('#chat-reasoning').textContent, '推理一');
  assert.match(ui.element('#chat-status').textContent, /正在接收推理/);
  assert.equal(ui.storage.has(NS + `chat.${M4}`), false);

  ui.write(': ping\n\ndata: {"choices": [\ndata: {"index":0,"delta":{"content":"回复"}}]}\n\n');
  await settle();
  assert.equal(ui.element('#chat-result').textContent, '回复');
  assert.match(ui.element('#chat-status').textContent, /正在接收正文/);
  ui.write(sseEvent({ content: '完成' }, 'stop') + 'data: [DONE]\n\n');
  await settle();
  assert.equal(ui.element('#chat-result').textContent, '回复完成');
  assert.match(ui.element('#chat-status').textContent, /回复完成 · HTTP 200/);
  const saved = JSON.parse(ui.storage.get(NS + `chat.${M4}`));
  assert.equal(saved.result, '回复完成');
  assert.equal(saved.reasoning, undefined);
});

test('reasoning-only length result keeps the prior successful reply on disk', async () => {
  const prior = JSON.stringify({ result: '上一次完整回复', prompt: '之前的问题', tokens: 256 });
  const ui = await streamPage({ [NS + `chat.${M4}`]: prior });
  ui.write(sseEvent({ reasoning_content: '仍在推理' }) + sseEvent({}, 'length') + 'data: [DONE]\n\n');
  await settle();
  assert.equal(ui.element('#chat-reasoning').textContent, '仍在推理');
  assert.equal(ui.element('#chat-result').textContent, '未收到正文。');
  assert.match(ui.element('#chat-status').textContent, /上游达到长度限制.*未收到正文.*提高输出上限/);
  assert.equal(ui.storage.get(NS + `chat.${M4}`), prior);
});

test('reflected key split between successive SSE events never appears in the UI or saved response', async () => {
  const ui = await streamPage();
  ui.write(sseEvent({ content: '片段 ' + KEY.slice(0, 14) }));
  await settle();
  assert.equal(ui.element('#chat-result').textContent, '片段 ');
  ui.write(sseEvent({ content: KEY.slice(14) }));
  await settle();
  assert.match(ui.element('#chat-status').textContent, /包含密钥/);
  assert.equal(ui.element('#chat-result').textContent, '尚无对话结果。');
  assert.equal(ui.storage.has(NS + `chat.${M4}`), false);
  assert.equal(ui.wasCancelled(), true);
});

test('cancelling and interrupted SSE retain only safe, unsaved partial output', async () => {
  const ui = await streamPage();
  ui.write(sseEvent({ content: '中途回复' }));
  await settle();
  ui.element('#cancel-chat').click();
  await settle();
  assert.equal(ui.wasCancelled(), true);
  assert.match(ui.element('#chat-status').textContent, /已取消等待/);
  assert.equal(ui.element('#chat-result').textContent, '中途回复');
  assert.equal(ui.storage.has(NS + `chat.${M4}`), false);
  const interrupted = await streamPage();
  interrupted.write(sseEvent({ content: '未完成' }));
  interrupted.close();
  await settle();
  assert.match(interrupted.element('#chat-status').textContent, /提前中断/);
  assert.equal(interrupted.element('#chat-result').textContent, '未完成');
  assert.equal(interrupted.storage.has(NS + `chat.${M4}`), false);
});

test('SSE error does not expose upstream details and leaves the page able to retry', async () => {
  const ui = await streamPage();
  ui.write(sseEvent({ content: '先收到安全片段' }));
  ui.write('event: error\ndata: {"message":"sensitive metadata"}\n\n');
  await settle();
  assert.match(ui.element('#chat-status').textContent, /上游在响应流中报告错误/);
  assert.doesNotMatch(ui.element('#chat-status').textContent, /sensitive/);
  assert.equal(ui.element('#send-chat').disabled, false);
});

test('stream output follows the bottom unless the reader has scrolled up', async () => {
  const ui = await streamPage();
  const outputs = ['#chat-result', '#chat-reasoning'].map(selector => ui.element(selector));
  for (const output of outputs) {
    output.clientHeight = 30;
    let top = 0;
    Object.defineProperties(output, {
      scrollHeight: { get: () => Math.max(30, output.textContent.split('\n').length * 20) },
      scrollTop: {
        get: () => top,
        set: value => { top = Math.max(0, Math.min(value, output.scrollHeight - output.clientHeight)); },
      },
    });
  }
  const [answer, reasoning] = outputs;
  ui.write(sseEvent({ content: '1\n2\n3', reasoning_content: '一\n二\n三' }));
  await settle();
  assert.equal(answer.scrollTop, answer.scrollHeight - answer.clientHeight);
  assert.equal(reasoning.scrollTop, reasoning.scrollHeight - reasoning.clientHeight);

  answer.scrollTop = 0;
  ui.write(sseEvent({ content: '\n4\n5', reasoning_content: '\n四\n五' }));
  await settle();
  assert.equal(answer.scrollTop, 0);
  assert.equal(reasoning.scrollTop, reasoning.scrollHeight - reasoning.clientHeight);

  answer.scrollTop = answer.scrollHeight;
  ui.write(sseEvent({ content: '\n6' }, 'stop') + 'data: [DONE]\n\n');
  await settle();
  assert.equal(answer.scrollTop, answer.scrollHeight - answer.clientHeight);
});

test('onboarding keeps the key visible and makes Playground and local tools keyboard accessible', async () => {
  const html = await readFile(new URL('../cloud/public/index.html', import.meta.url), 'utf8');
  assert.match(html, /<h1[^>]*>店内 token key<\/h1>/);
  assert.match(html, /href="https:\/\/agi\.bar\/github"/);
  assert.match(html, /id="refresh-models" class="primary"/);
  assert.match(html, /id="model-tabs" class="model-tabs"/);
  assert.match(html, /id="use-tabs" class="model-tabs"/);
  assert.match(html, /id="tool-tabs" class="tool-tabs"/);
  const styles = await readFile(new URL('../cloud/public/style.css', import.meta.url), 'utf8');
  assert.match(styles, /\.model-tabs button\[aria-selected="true"\]\s*\{[^}]*border-bottom-color: var\(--accent\)[^}]*background: var\(--accent-soft\)/);
  assert.doesNotMatch(html, /close-config|<section id="config"[^>]*\bhidden\b/);
  assert.equal([...html.matchAll(/class="step-icon"/g)].length, 2);
  assert.doesNotMatch(html, /id="(?:use-model|open-config|header-tools|header-playground|save-config)"|href="opencode:/);
  assert.match(html, /id="model-tabs"[^>]*><\/nav>\s*<div class="model-usage">\s*<nav id="use-tabs"/);
  const ui = await page();
  assert.equal(ui.element('#playground-gate').hidden, false);
  assert.equal(ui.element('#local-tools').hidden, true);
  ui.element('#api-key').value = 'draft input';
  assert.equal(ui.element('#api-key').value, 'draft input');
  ui.element('#show-key').click();
  assert.equal(ui.element('#api-key').type, 'text');
  ui.element('#api-key').focus();
  ui.key(KEY);
  await settle();
  assert.equal(ui.document.activeElement.textContent, DEEPSEEK);
  assert.equal(ui.element('#config').hidden, false);
  assert.equal(ui.element('#api-key').type, 'password');
  assert.equal(ui.element('#playground-gate').hidden, true);
  ui.element('#use-tabs').fire('keydown', { target: ui.element('#use-tab-playground'), key: 'ArrowRight' });
  assert.equal(ui.document.activeElement, ui.element('#use-tab-tools'));
  assert.equal(ui.element('#local-tools').hidden, false);
  assert.equal(ui.element('#use-playground').hidden, true);
  assert.equal(ui.element('#use-tab-playground').attributes['aria-selected'], 'false');
  assert.equal(ui.element('#use-tab-tools').attributes['aria-selected'], 'true');
  assert.equal(ui.element('#tool-method').hidden, false);
  assert.equal(ui.element('#tools-model').textContent, DEEPSEEK);
  ui.select(M4);
  assert.equal(ui.element('#local-tools').hidden, false);
  ui.element('#use-tabs').fire('keydown', { target: ui.element('#use-tab-tools'), key: 'ArrowLeft' });
  assert.equal(ui.element('#use-playground').hidden, false);
  assert.equal(ui.element('#use-tab-playground').attributes['aria-selected'], 'true');
  assert.equal(ui.element('#use-tab-tools').attributes['aria-selected'], 'false');
  assert.equal(ui.document.activeElement, ui.element('#use-tab-playground'));
  ui.element('#forget-key').click();
  assert.equal(ui.element('#config').hidden, false);
  assert.equal(ui.element('#model-workspace').hidden, true);
  assert.equal(ui.element('#tools-gate').hidden, false);
  assert.equal(ui.requests.filter(request => request.url !== protocol.MODELS_ENDPOINT).length, 0);
});

test('a DeepSeek Flash draft at the old ceiling can raise its budget without automatically resending', async () => {
  const name = NS + `chat.${DEEPSEEK}`;
  const draft = { result: '上一次完整回复', prompt: '保持当前问题', tokens: 4096 };
  const ui = await streamPage({ [name]: JSON.stringify(draft) }, DEEPSEEK);
  assert.equal(ui.element('#chat-tokens').max, 8192);
  assert.equal(JSON.parse(ui.requests[1].options.body).max_tokens, 4096);
  ui.write(sseEvent({ reasoning_content: '仍在推理' }) + sseEvent({}, 'length') + 'data: [DONE]\n\n');
  await settle();
  assert.match(ui.element('#chat-status').textContent, /长度限制.*未收到正文.*4,096/);
  assert.match(ui.element('#raise-chat-budget').textContent, /8,192/);
  ui.element('#raise-chat-budget').click();
  assert.equal(ui.requests.length, 2);
  assert.equal(ui.element('#chat-tokens').value, 8192);
  assert.equal(ui.element('#chat-prompt').value, draft.prompt);
  assert.deepEqual(JSON.parse(ui.storage.get(name)), { ...draft, tokens: 8192 });
  ui.element('#chat-form').submit();
  assert.equal(JSON.parse(ui.requests[2].options.body).max_tokens, 8192);
  await settle();
  ui.write(sseEvent({}, 'length') + 'data: [DONE]\n\n');
  await settle();
  assert.equal(ui.element('#raise-chat-budget').hidden, true);
  assert.match(ui.element('#chat-status').textContent, /8,192.*缩短请求或换一个模型/);
});

test('MiniMax-M4 keeps the old 4096 draft and can retry with the verified 16384 budget', async () => {
  const name = NS + `chat.${M4}`;
  const draft = { result: '已有正文', prompt: '保持原提示词', tokens: 4096 };
  const ui = await streamPage({ [name]: JSON.stringify(draft) }, M4);
  assert.equal(ui.element('#chat-tokens').max, 16384);
  assert.equal(JSON.parse(ui.requests[1].options.body).max_tokens, 4096);
  ui.write(sseEvent({ reasoning_content: '仍在推理' }) + sseEvent({}, 'length') + 'data: [DONE]\n\n');
  await settle();
  assert.match(ui.element('#chat-status').textContent, /4,096/);
  assert.match(ui.element('#raise-chat-budget').textContent, /8,192/);
  ui.element('#chat-tokens').value = 16384;
  ui.element('#chat-tokens').fire('input');
  assert.equal(ui.requests.length, 2);
  ui.element('#chat-form').submit();
  assert.deepEqual(JSON.parse(ui.requests[2].options.body), {
    model: M4, messages: [{ role: 'user', content: draft.prompt }], max_tokens: 16384, stream: true,
  });
  assert.equal(JSON.parse(ui.storage.get(name)).result, draft.result);
});

test('typing and pasting a complete key queries once after the quiet period and never rewrites input', async () => {
  const ui = await page();
  ui.inputKey(KEY.slice(0, -1), { inputType: 'insertText' });
  await ui.flushKeyTimer();
  assert.equal(ui.requests.length, 0);
  assert.equal(ui.element('#api-key').attributes['aria-invalid'], 'true');
  assert.match(ui.element('#storage-warning').textContent, /完整.*53/);

  ui.inputKey(KEY, { inputType: 'insertText' });
  const pasted = ` ${KEY} `;
  ui.inputKey(pasted, { inputType: 'insertFromPaste' });
  assert.equal(ui.requests.length, 0);
  await ui.flushKeyTimer();
  assert.equal(ui.requests.length, 1);
  assert.equal(ui.requests[0].options.headers.Authorization, `Bearer ${KEY}`);
  assert.equal(ui.element('#api-key').value, pasted);
  assert.equal(ui.element('#api-key').attributes['aria-invalid'], 'false');
  assert.equal(ui.storage.get(NS + 'settings'), withKey(KEY)[NS + 'settings']);
  ui.inputKey(pasted);
  ui.element('#connection-form').submit();
  await ui.flushKeyTimer();
  assert.equal(ui.requests.length, 1);
});

test('an unverified replacement cannot overwrite the working key or its model selection', async () => {
  let acceptReplacement = false;
  const ui = await page(withKey(KEY), (_url, options) =>
    options.headers.Authorization.endsWith(NEXT_KEY) && !acceptReplacement
      ? json({ error: NEXT_KEY }, 401) : json(modelList));
  ui.select(M4);
  ui.element('#chat-prompt').value = '保留当前草稿';
  ui.element('#chat-prompt').fire('input');
  ui.inputKey(NEXT_KEY, { inputType: 'insertFromPaste' });
  await ui.flushKeyTimer();

  assert.equal(ui.storage.get(NS + 'settings'), withKey(KEY)[NS + 'settings']);
  assert.equal(ui.element('#api-key').value, NEXT_KEY);
  assert.match(ui.element('#models-status').textContent, /仍使用原有连接.*401/);
  assert.equal(ui.element('#chat-prompt').value, '保留当前草稿');
  assert.equal(ui.element('#send-chat').disabled, false);
  ui.inputKey(KEY);
  await ui.flushKeyTimer();
  assert.equal(ui.requests.length, 2);
  assert.match(ui.element('#models-status').textContent, /已连接/);
  ui.inputKey(NEXT_KEY);
  await ui.flushKeyTimer();
  assert.equal(ui.requests.length, 2);
  assert.match(ui.element('#storage-warning').textContent, /尚未通过验证/);
  acceptReplacement = true;
  ui.element('#refresh-models').click();
  await settle();
  assert.equal(ui.requests.length, 3);
  assert.equal(ui.storage.get(NS + 'settings'), withKey(NEXT_KEY)[NS + 'settings']);
  assert.equal(ui.element('#chat-title').textContent, `${M4} · 对话`);
  assert.equal(ui.element('#chat-prompt').value, '保留当前草稿');
});

test('a new key waits for model cancellation and resumes without stopping the active request', async () => {
  const ui = await page(withKey(KEY), (url, options) => url === protocol.MODELS_ENDPOINT
    ? json(modelList) : waitForAbort(options.signal));
  ui.select(M4);
  ui.element('#chat-form').submit();
  ui.inputKey(NEXT_KEY);
  await ui.flushKeyTimer();
  assert.equal(ui.requests.length, 2);
  assert.equal(ui.requests[1].options.signal.aborted, false);
  assert.match(ui.element('#storage-warning').textContent, /请求结束后/);
  ui.element('#cancel-chat').click();
  await settle();
  assert.equal(ui.requests[1].options.signal.aborted, true);
  assert.equal(ui.requests[2].url, protocol.MODELS_ENDPOINT);
  assert.equal(ui.requests[2].options.headers.Authorization, `Bearer ${NEXT_KEY}`);
  assert.equal(ui.storage.get(NS + 'settings'), withKey(NEXT_KEY)[NS + 'settings']);
});

test('editing an in-flight replacement discards its stale result and permits retyping the key', async () => {
  let finishOld;
  let attempts = 0;
  const ui = await page(withKey(KEY), (_url, options) => {
    if (options.headers.Authorization.endsWith(KEY)) return json(modelList);
    return ++attempts === 1 ? new Promise(resolve => { finishOld = resolve; }) : json(modelList);
  });
  ui.inputKey(NEXT_KEY);
  await ui.flushKeyTimer();
  ui.inputKey(NEXT_KEY.slice(0, -1));
  assert.equal(ui.requests[1].options.signal.aborted, true);
  finishOld(json({ data: [] }));
  await settle();
  assert.equal(ui.tabs().length, 2);
  assert.equal(ui.storage.get(NS + 'settings'), withKey(KEY)[NS + 'settings']);
  ui.inputKey(NEXT_KEY);
  await ui.flushKeyTimer();
  assert.equal(attempts, 2);
  assert.equal(ui.storage.get(NS + 'settings'), withKey(NEXT_KEY)[NS + 'settings']);
});

test('a cached page restores discovery after navigating away during a model lookup', async () => {
  let finishBeforeNavigation;
  let attempts = 0;
  const ui = await page(withKey(KEY), () => ++attempts === 1
    ? new Promise(resolve => { finishBeforeNavigation = resolve; }) : json(modelList));
  assert.equal(ui.element('#refresh-models').disabled, true);
  const callback = type => ui.callbacks.find(([event]) => event === type)[1];
  callback('pagehide')();
  assert.equal(ui.requests[0].options.signal.aborted, true);
  callback('pageshow')({ persisted: false });
  assert.equal(ui.requests.length, 1);
  callback('pageshow')({ persisted: true });
  await settle();
  finishBeforeNavigation(json({ data: [] }));
  await settle();
  assert.equal(ui.requests.length, 2);
  assert.equal(ui.requests[1].options.headers.Authorization, `Bearer ${KEY}`);
  assert.equal(ui.element('#refresh-models').disabled, false);
  assert.match(ui.element('#models-status').textContent, /已连接.*2/);
  assert.deepEqual(ui.tabs().map(tab => tab.textContent), [DEEPSEEK, M4]);
  assert.equal(ui.element('#api-key').value, KEY);
});
