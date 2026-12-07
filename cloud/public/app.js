import { H3_ENDPOINT, MODELS_ENDPOINT, h3Request, modelsRequest, modelCatalog, personalKey, readJson, requestError, upstreamError, readLimited, isMp4, containsSecret } from './protocol.js';
import { mountChat } from './chat.js';
import { mountLocalTools } from './local-tools.js';
import { bindTabKeyboard } from './tabs.js';
const $ = selector => document.querySelector(selector);
const form = $('#h3-form');
const defaults = { prompt: 'A cinematic paper boat crosses a rain puddle while rainfall and distant city ambience remain synchronized.', width: 1024, height: 576, aspect_ratio: '16:9', fps: 24, seed: 1101, num_inference_steps: 50, flow_shift: 12, extra_params: { task: 't2va', duration: 5, audio_flow_shift: 3 } };
const numeric = ['width','height','fps','seed','num_inference_steps','flow_shift'];
const namespace = 'agibar.public.v1.';
function load(name, fallback) { try { return JSON.parse(localStorage.getItem(namespace + name)) ?? fallback; } catch { return fallback; } }
function save(name, value) {
  try { localStorage.setItem(namespace + name, JSON.stringify(value)); return true; }
  catch { $('#storage-warning').textContent = '浏览器存储不可用或已满；本轮仍可使用，刷新后可能丢失。请下载视频或清空历史。'; return false; }
}
let history = load('history', []);
if (!Array.isArray(history)) history = [];
history = history.filter(job => job && typeof job.id === 'string').slice(0,10);
for (const job of history) if (job.status === 'running') { job.status = 'interrupted'; job.message = '页面已重新打开，原同步请求无法恢复；请先确认上游情况，再决定是否重新生成。'; }
save('history', history);
try { localStorage.removeItem(namespace + 'monitor'); } catch {}
const savedSettings = load('settings', {});
let apiKey = personalKey(savedSettings?.apiKey);
// Migrate the retired one-model storage format, without adding a catalog entry.
const legacyChatId = 'k3.1-pro';
const legacyChat = load('kimi-chat', null);
if (legacyChat && !load(`chat.${legacyChatId}`, null)) save(`chat.${legacyChatId}`, legacyChat);
if (apiKey) save('settings', { apiKey });
else { try { localStorage.removeItem(namespace + 'settings'); } catch {} }
let theme = load('theme', 'dark');
function applyTheme() { const dark = theme === 'dark' || (theme === 'system' && typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches); if (document.documentElement?.dataset) document.documentElement.dataset.theme = dark ? 'dark' : 'light'; $('#theme-toggle').textContent = dark ? '☀︎ 浅色' : '◐ 深色'; }
applyTheme();
$('#theme-toggle').addEventListener('click', () => { theme = document.documentElement?.dataset?.theme === 'dark' ? 'light' : 'dark'; save('theme', theme); applyTheme(); });
function setForm(value) {
  for (const name of Object.keys(defaults)) form.elements[name].value = name === 'extra_params' ? JSON.stringify(value[name] ?? defaults[name],null,2) : value[name] ?? defaults[name];
  form.elements.duration.value = (value.extra_params ?? defaults.extra_params).duration;
  updatePreview();
}
function payload() {
  const value = Object.fromEntries(new FormData(form));
  for (const name of numeric) value[name] = Number(value[name]);
  value.extra_params = JSON.parse(value.extra_params);
  if (!value.extra_params || typeof value.extra_params !== 'object' || Array.isArray(value.extra_params)) throw new Error('extra_params 必须是 JSON 对象。');
  delete value.duration;
  return value;
}
const quote = value => `'${String(value).replaceAll("'", "'\\''")}'`;
let previewPayload;
const localTools = mountLocalTools({ getVideoCommand: curlPreview, getKey: () => apiKey });
function previewContainsKey(value, key) {
  const pending = [value];
  while (pending.length) {
    const item = pending.pop();
    if (typeof item === 'string' && item.includes(key)) return true;
    if (item && typeof item === 'object') {
      for (const [name, field] of Object.entries(item)) pending.push(name, field);
    }
  }
  return false;
}
function curlPreview() {
  if (!previewPayload) throw new Error('请检查视频参数中的 extra_params JSON。');
  if (apiKey && previewContainsKey(previewPayload, apiKey)) throw new Error('视频参数包含店内 token key，已阻止显示和复制。');
  return [
    'curl --request POST --fail-with-body --http1.1',
    `  --url ${quote(H3_ENDPOINT)}`,
    '  --header "Authorization: Bearer $H3_API_KEY"',
    ...Object.entries(previewPayload).map(([k,v]) => `  --form-string ${quote(`${k}=${k === 'extra_params' ? JSON.stringify(v) : v}`)}`),
    '  --output h3-video.mp4',
  ].join(' \\\n');
}
function updatePreview() {
  try { previewPayload = payload(); save('generation', previewPayload); }
  catch { previewPayload = null; }
  localTools.refresh();
}
setForm(load('generation', defaults));
$('#reset').addEventListener('click', () => setForm(defaults));
form.elements.duration.addEventListener('input', () => { try { const extra = JSON.parse(form.elements.extra_params.value); extra.duration = Number(form.elements.duration.value); form.elements.extra_params.value = JSON.stringify(extra,null,2); } catch {} });
form.elements.extra_params.addEventListener('input', () => { try { form.elements.duration.value = JSON.parse(form.elements.extra_params.value).duration; } catch {} });
form.addEventListener('input', updatePreview);
let active, resultUrl;
let connected = false;
function persistHistory() {
  if (save('history',history)) return;
  // Retain metadata when localStorage cannot hold another video.
  for (const job of history) if (job.video) { delete job.video; job.cacheNote = '浏览器容量不足，视频未保留；请在当前结果中下载。'; }
  save('history',history);
}
function renderHistory() {
  $('#history').replaceChildren();
  for (const job of history) {
    const button = document.createElement('button'); button.className = 'history-item'; button.disabled = Boolean(active);
    button.textContent = `${new Date(job.created).toLocaleString()} · ${{ running:'生成中',done:'已完成',error:'失败',interrupted:'连接中断',cancelled:'已取消等待' }[job.status] || job.status}`;
    button.addEventListener('click', () => showJob(job)); $('#history').append(button);
  }
}
function showJob(job, blob) {
  if (resultUrl) { URL.revokeObjectURL(resultUrl); resultUrl = null; }
  const result = $('#result'); result.replaceChildren();
  const message = document.createElement('p'); message.textContent = `${job.message || ''}${job.cacheNote ? ` ${job.cacheNote}` : ''}`; result.append(message);
  if (blob || job.video) {
    const src = blob ? (resultUrl = URL.createObjectURL(blob)) : job.video;
    const video = document.createElement('video'); video.controls = true; video.playsInline = true; video.src = src; result.append(video);
    const link = document.createElement('a'); link.className = 'download'; link.href = src; link.download = 'h3-video.mp4'; link.textContent = '↓ 下载 MP4'; result.append(link);
  }
  const detail = document.createElement('pre'); detail.textContent = JSON.stringify({ id:job.id,status:job.status,httpStatus:job.httpStatus,elapsedMs:job.elapsedMs,bytes:job.bytes,body:job.body },null,2); result.append(detail);
}
function busy(value) {
  for (const element of form.elements) element.disabled = value && element.id !== 'cancel';
  $('#cancel').hidden = !value; $('#reset').disabled = value; $('#clear-history').disabled = value;
  syncVideoConnection();
  modelBusyChanged();
  renderHistory();
}
const toDataURL = blob => new Promise((resolve,reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(blob); });
form.addEventListener('submit', async event => {
  event.preventDefault(); if (active) return;
  if (!apiKey) { focusKey(); return; }
  if (discovery) { $('#h3-status').textContent = '请等模型目录刷新完成。'; return; }
  if (!connected || !tabs.some(tab => tab.model.capability === 'h3-video')) { $('#h3-status').textContent = '请先连接并确认目录已发现 H3。'; return; }
  let value; try { value = payload(); } catch { $('#h3-status').textContent = '请检查 extra_params JSON。'; return; }
  const job = { id:crypto.randomUUID(),created:Date.now(),status:'running',message:'等待同步接口返回。' };
  history.unshift(job); history = history.slice(0,10); persistHistory();
  const controller = new AbortController(); active = controller; busy(true); showJob(job);
  const tick = () => { $('#h3-status').textContent = `生成中 · ${Math.floor((Date.now()-job.created)/1000)} 秒。请保持页面开启。`; };
  tick(); const interval = setInterval(tick,1000); const timeout = setTimeout(() => controller.abort(),1200000);
  try {
    const response = await fetch(H3_ENDPOINT,h3Request(value,apiKey,controller.signal));
    job.httpStatus = response.status;
    job.elapsedMs = Date.now()-job.created;
    const bytes = await readLimited(response);
    if(containsSecret(bytes,apiKey))throw new Error('上游响应包含密钥，已阻止显示或下载。');
    if (!response.ok || !isMp4(bytes)) {
      job.status='error'; job.message=response.ok ? '接口未返回 MP4，请查看响应内容。':`上游 HTTP ${response.status}`; job.body=new TextDecoder().decode(bytes.slice(0,64000)).replaceAll(apiKey,'[REDACTED]'); showJob(job);
    } else {
      const blob = new Blob([bytes],{type:'video/mp4'}); job.bytes=blob.size; job.status='done'; job.message='视频生成完成。';
      if (blob.size <= 2*1024*1024) job.video=await toDataURL(blob);
      else job.cacheNote='视频超过 2 MiB，仅本次页面可下载；历史仅保存状态，请立即下载。';
      persistHistory(); showJob(job,blob);
    }
  } catch (exception) { job.status=controller.signal.aborted ? 'cancelled':'interrupted'; job.message=`${exception instanceof TypeError ? '连接失败：请确认店内 WiFi 与 API 的 CORS 设置。' : exception.message} 等待已中断；上游可能仍在运行或计费，本站无法恢复同步连接。`; showJob(job); }
  finally { clearInterval(interval);clearTimeout(timeout);job.elapsedMs=Date.now()-job.created;active=null;persistHistory();busy(false);$('#h3-status').textContent=job.message; }
});
$('#cancel').addEventListener('click', () => active?.abort());
$('#clear-history').addEventListener('click', () => { history=[];persistHistory();renderHistory();$('#result').replaceChildren();if(resultUrl)URL.revokeObjectURL(resultUrl); });
renderHistory(); if (history[0]) showJob(history[0]);

function syncVideoConnection() {
  $('#generate').disabled = Boolean(active || discovery) || !connected || activeModel?.capability !== 'h3-video';
  $('#h3-connection').textContent = connected ? '视频生成走独立接口。' : '等待确认 AGI Bar 连接。';
}

const chat = mountChat({ getKey: () => connected && !discovery ? apiKey : '', load, save, onBusy: modelBusyChanged });
const panels = {
  'h3-video': { id: 'minimax' },
  chat: { id: 'chat', select: chat.select },
};
const modelTabs = $('#model-tabs');
const modelsStatus = $('#models-status');
const refresh = $('#refresh-models');
let tabs = [];
let desiredTab = load('tab', null);
if (desiredTab === 'kimi') desiredTab = legacyChatId;
let discovery;
let hasCatalog = false;
let activeModel;

function selectTab(tab, remember = false) {
  activeModel = tab?.model;
  syncTools();
  if (remember && tab) {
    desiredTab = tab.model.id;
    save('tab', desiredTab);
  }
  for (const entry of tabs) {
    const selected = entry === tab;
    entry.button.classList.toggle('active', selected);
    entry.button.setAttribute('aria-selected', String(selected));
    entry.button.tabIndex = selected ? 0 : -1;
  }
  for (const [capability, { id, select }] of Object.entries(panels)) {
    const selected = tab?.model.capability === capability;
    const panel = $(`#${id}`);
    panel.hidden = !selected;
    if (selected) panel.setAttribute('aria-labelledby', tab.button.id);
    select?.(selected ? tab.model.id : null);
  }
  syncVideoConnection();
}

function renderTabs(models) {
  const focused = document.activeElement;
  const focusedModel = tabs.find(tab => tab.button === focused)?.model.id;
  tabs = models.map((model, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = `tab-model-${index}`;
    button.textContent = model.capability === 'h3-video' ? `${model.name} · 视频` : model.name;
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-controls', panels[model.capability].id);
    const tab = { model, button };
    button.addEventListener('click', () => selectTab(tab, true));
    return tab;
  });
  modelTabs.replaceChildren(...tabs.map(tab => tab.button));
  const selected = tabs.find(tab => tab.model.id === desiredTab) || tabs.find(tab => tab.model.capability === 'chat') || tabs[0];
  selectTab(selected);
  if (focusedModel) (tabs.find(tab => tab.model.id === focusedModel) || selected)?.button.focus();
  return selected;
}

bindTabKeyboard(modelTabs, () => tabs.map(tab => tab.button), index => selectTab(tabs[index], true));

const usageTabs = [
  { button: $('#use-tab-playground'), panel: $('#use-playground') },
  { button: $('#use-tab-tools'), panel: $('#local-tools') },
];
function selectUsage(index) {
  for (const [position, { button, panel }] of usageTabs.entries()) {
    const selected = position === index;
    button.setAttribute('aria-selected', String(selected));
    button.tabIndex = selected ? 0 : -1;
    panel.hidden = !selected;
  }
}
for (const [index, { button }] of usageTabs.entries()) {
  button.addEventListener('click', () => selectUsage(index));
}
bindTabKeyboard($('#use-tabs'), () => usageTabs.map(tab => tab.button), selectUsage);
selectUsage(0);

const NEED_KEY = '需要店内 token key 才能连接。';
const KEY_DELAY = 400;
let keyTimer;
let queuedKey;
let lastAttempt;

function catalogStatus() {
  return tabs.length ? `已连接 · 发现 ${tabs.length} 个模型` : '已连接 · 目录暂无支持的模型';
}
function cancelDiscovery() {
  discovery?.controller.abort();
  discovery = null;
}

async function discoverModels(key, { fromForm = false } = {}) {
  if (discovery?.key === key) return;
  cancelDiscovery();
  const controller = new AbortController();
  const request = discovery = { key, controller };
  lastAttempt = key;
  syncAccess();
  modelsStatus.textContent = '正在检查连接并获取模型…';
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(MODELS_ENDPOINT, modelsRequest(key, controller.signal));
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(upstreamError(response.status));
    }
    const data = await readJson(response, key, 256 * 1024);
    if (discovery !== request) return;
    controller.signal.throwIfAborted();
    const models = modelCatalog(data, key);
    const moveFocus = fromForm && config.contains(document.activeElement);
    if (key !== apiKey) {
      apiKey = key;
      save('settings', { apiKey });
    }
    connected = true;
    hasCatalog = true;
    const selected = renderTabs(models);
    syncAccess();
    if (moveFocus) selected?.button.focus();
    modelsStatus.textContent = catalogStatus();
  } catch (error) {
    if (discovery !== request) return;
    if (key === apiKey) connected = false;
    const previous = connected ? '仍使用原有连接。' : tabs.length ? '仍显示上次获取的模型。' : '';
    modelsStatus.textContent = `无法获取模型列表。${previous} ${requestError(error, controller.signal)}`;
    if (key === personalKey(keyInput.value)) warning.textContent = '未能连接。请检查 key 或店内网络，再用「刷新模型」重试。';
    syncAccess();
  } finally {
    clearTimeout(timeout);
    if (discovery === request) {
      discovery = null;
      syncAccess();
    }
  }
}

const keyInput = $('#api-key');
const config = $('#config');
const workspace = $('#model-workspace');
const showKey = $('#show-key');
const warning = $('#storage-warning');
function syncAccess() {
  const ready = hasCatalog && tabs.length > 0;
  workspace.hidden = !ready;
  modelTabs.hidden = !ready;
  $('#playground-gate').hidden = ready;
  $('#playground-gate').textContent = hasCatalog ? '目录暂无可试用的模型。' : '连接后即可在此试用模型。';
  syncRefresh();
  syncVideoConnection();
  syncTools();
  chat.sync();
}
function syncRefresh() {
  refresh.hidden = !apiKey && !personalKey(keyInput.value);
  refresh.disabled = Boolean(keyTimer || discovery || active || chat.busy());
}
function modelBusyChanged() {
  syncRefresh();
  if (active || chat.busy() || keyTimer || !queuedKey) return;
  const { key, retry } = queuedKey;
  queuedKey = null;
  if (key === personalKey(keyInput.value)) connectEnteredKey({ retry });
}
function syncTools() {
  const model = hasCatalog ? activeModel : null;
  $('#tools-gate').hidden = Boolean(model);
  $('#tools-model').hidden = !model;
  $('#tools-model').textContent = model?.name || '';
  $('#tools-gate').textContent = hasCatalog ? '目录暂无可接入的模型。' : '连接后可复制文字提示词、OpenCode CLI 配置或视频命令。';
  localTools.select(model);
}
function focusKey() { keyInput.focus(); }
function maskKey() {
  keyInput.type = 'password';
  showKey.textContent = '显示';
  showKey.setAttribute('aria-pressed', 'false');
}
function stopKeyTimer() {
  clearTimeout(keyTimer);
  keyTimer = null;
}

function connectEnteredKey({ fromForm = false, retry = false, resume = false } = {}) {
  stopKeyTimer();
  const key = personalKey(keyInput.value);
  syncRefresh();
  if (!key) {
    if (keyInput.value.trim() || fromForm || retry) {
      keyInput.setAttribute('aria-invalid', 'true');
      warning.textContent = '请输入完整的店内 token key（以 sk-agibar- 开头，共 53 个字符）。';
    }
    return;
  }
  keyInput.setAttribute('aria-invalid', 'false');
  if (discovery?.key === key || (!retry && (key === lastAttempt || (connected && key === apiKey)))) return;
  if (active || chat.busy()) {
    if (key !== apiKey || resume) {
      queuedKey = { key, retry };
      warning.textContent = '当前请求结束后，将自动检查店内 token key。';
    }
    return;
  }
  queuedKey = null;
  warning.textContent = '';
  maskKey();
  void discoverModels(key, { fromForm });
}

function onKeyInput(event) {
  stopKeyTimer();
  queuedKey = null;
  const key = personalKey(keyInput.value);
  if (discovery && discovery.key !== apiKey && discovery.key !== key) {
    cancelDiscovery();
    lastAttempt = connected ? apiKey : null;
    modelsStatus.textContent = connected ? catalogStatus() : apiKey ? '可刷新模型以重新连接。' : NEED_KEY;
    syncAccess();
  }
  keyInput.setAttribute('aria-invalid', 'false');
  warning.textContent = '';
  const alreadyConnected = connected && key === apiKey;
  if (alreadyConnected && !discovery) modelsStatus.textContent = catalogStatus();
  if (key && key === lastAttempt && !alreadyConnected && !discovery) {
    warning.textContent = '此 key 尚未通过验证。可用「刷新模型」重试。';
  }
  if (!event.isComposing && keyInput.value.trim() && !alreadyConnected && (!key || key !== lastAttempt)) {
    keyTimer = setTimeout(() => connectEnteredKey(), KEY_DELAY);
  }
  syncRefresh();
}

keyInput.value = apiKey;
keyInput.addEventListener('input', onKeyInput);
keyInput.addEventListener('compositionend', onKeyInput);
refresh.addEventListener('click', () => connectEnteredKey({ retry: true }));
$('#connection-form').addEventListener('submit', event => {
  event.preventDefault();
  connectEnteredKey({ fromForm: true });
});
$('#forget-key').addEventListener('click', () => {
  if (active || chat.busy()) {
    warning.textContent = '请等待或取消当前模型请求，再清除店内 token key。';
    return;
  }
  stopKeyTimer();
  queuedKey = null;
  lastAttempt = null;
  cancelDiscovery();
  apiKey = '';
  connected = false;
  hasCatalog = false;
  try { localStorage.removeItem(namespace + 'settings'); } catch {}
  keyInput.value = '';
  keyInput.setAttribute('aria-invalid', 'false');
  maskKey();
  modelsStatus.textContent = NEED_KEY;
  renderTabs([]);
  syncAccess();
  warning.textContent = '已清除店内 token key。';
});
showKey.addEventListener('click', () => {
  const show = keyInput.type === 'password';
  keyInput.type = show ? 'text' : 'password';
  showKey.textContent = show ? '隐藏' : '显示';
  showKey.setAttribute('aria-pressed', String(show));
});

renderTabs([]);
syncAccess();
if (apiKey) void discoverModels(apiKey);
window.addEventListener('pagehide', () => {
  stopKeyTimer(); queuedKey = null; active?.abort(); cancelDiscovery(); chat.abort();
});
window.addEventListener('pageshow', event => {
  if (!event.persisted) return;
  modelsStatus.textContent = connected ? catalogStatus() : apiKey ? '可刷新模型以重新连接。' : NEED_KEY;
  syncAccess();
  if (personalKey(keyInput.value)) connectEnteredKey({ retry: true, resume: true });
});
