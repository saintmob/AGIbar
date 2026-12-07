export const H3_ENDPOINT = 'https://token.agi.bar/minimax-h3/head/v1/videos/sync';
export const TOKEN_BASE = 'https://token.agi.bar/v1';
export const MODELS_ENDPOINT = `${TOKEN_BASE}/models`;
export const CHAT_ENDPOINT = `${TOKEN_BASE}/chat/completions`;

export function personalKey(value) {
  if (typeof value !== 'string') return '';
  const key = value.trim();
  return key.length === 53 && key.startsWith('sk-agibar-') && !/\s|\0/.test(key) ? key : '';
}

export const H3_MODEL = Object.freeze({
  id: 'minimax-h3',
  name: 'MiniMax H3',
  capability: 'h3-video',
  source: 'discovered',
});

// The guide documents only this video protocol. Catalog names identify H3,
// but cannot change the endpoint or grant a protocol to other video models.
const h3Names = new Set(['h3', 'minimax h3', 'minimax-h3', 'minimax-h3/head']);
const looksLikeH3 = id => /^(?:minimax[-_. /:]*)?h3(?:$|[-_. /:])/i.test(id);
const knownChatWithoutMode = new Set(['MiniMax-M4']);

export function modelCatalog(data, apiKey) {
  if (!Array.isArray(data?.data) || data.error) throw new Error('接口未返回有效的模型列表。');
  const models = new Map();
  for (const entry of data.data) {
    const id = entry?.id;
    if (typeof id !== 'string' || !id || id.length > 200 || /[\x00-\x1f\x7f]/.test(id) || id !== id.trim() || (apiKey && id.includes(apiKey))) continue;
    if (h3Names.has(id.toLowerCase())) {
      models.set(entry.id, { ...H3_MODEL, id: entry.id });
    } else if (!looksLikeH3(id) && (entry.mode === 'chat' || (entry.mode == null && knownChatWithoutMode.has(id)))) {
      models.set(id, { id, name: id, capability: 'chat', source: 'discovered' });
    }
  }
  return [...models.values()];
}

export function modelsRequest(apiKey, signal) {
  return { method: 'GET', headers: { Authorization: `Bearer ${apiKey}` }, cache: 'no-store', redirect: 'error', signal };
}
export function validateH3(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('请求必须是对象。');
  if (typeof input.prompt !== 'string' || !input.prompt.trim() || input.prompt.length > 20000) throw new Error('提示词须为 1–20,000 字符。');
  const value = { prompt: input.prompt.trim() };
  for (const [name, min, max, integer] of [['width',64,4096,true],['height',64,4096,true],['fps',1,120,true],['seed',-1,2147483647,true],['num_inference_steps',1,200,true],['flow_shift',0,100,false]]) {
    const n = input[name];
    if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) throw new Error(`${name} 参数无效。`);
    value[name] = n;
  }
  if (typeof input.aspect_ratio !== 'string' || !/^\d{1,3}:\d{1,3}$/.test(input.aspect_ratio) || input.aspect_ratio.split(':').some(n => !Number(n))) throw new Error('画面比例无效。');
  value.aspect_ratio = input.aspect_ratio;
  if (!input.extra_params || typeof input.extra_params !== 'object' || Array.isArray(input.extra_params) || JSON.stringify(input.extra_params).length > 12000) throw new Error('extra_params 必须为 JSON 对象，最多 12,000 字符。');
  const duration = input.extra_params.duration;
  if (typeof duration !== 'number' || !Number.isFinite(duration) || duration < 0.1 || duration > 60) throw new Error('duration 须在 0.1–60 秒之间。');
  value.extra_params = input.extra_params;
  return value;
}
export function h3Request(input, apiKey, signal) {
  const value = validateH3(input); const body = new FormData();
  for (const [name, value_] of Object.entries(value)) body.set(name, name === 'extra_params' ? JSON.stringify(value_) : String(value_));
  return { method:'POST', headers:{Authorization:`Bearer ${apiKey}`}, body, redirect:'error', signal };
}
const standardBudget = Object.freeze({ initial: 2048, max: 4096 });
const deepSeekFlashBudget = Object.freeze({ initial: 8192, max: 8192 });
const miniMaxM4Budget = Object.freeze({ initial: 8192, max: 16384 });

export function chatBudget(model) {
  if (model === 'deepseek-v4-flash') return deepSeekFlashBudget;
  if (model === 'MiniMax-M4') return miniMaxM4Budget;
  return standardBudget;
}

export function chatRequest(model, apiKey, signal, content, maxTokens) {
  if (typeof content !== 'string' || !content.trim() || content.length > 20000) throw new Error('提示词须为 1–20,000 字符。');
  const { max } = chatBudget(model);
  if (!Number.isInteger(maxTokens) || maxTokens < 1 || maxTokens > max) throw new Error(`输出上限须为 1–${max} Tokens。`);
  return { method:'POST', headers:{Authorization:`Bearer ${apiKey}`,'Content-Type':'application/json',Accept:'text/event-stream, application/json'}, body:JSON.stringify({model,messages:[{role:'user',content}],max_tokens:maxTokens,stream:true}),redirect:'error',signal };
}
export async function readLimited(response, limit = 48 * 1024 * 1024) {
  const reader = response.body?.getReader();if(!reader)return new Uint8Array();
  const chunks=[];let size=0;
  try {while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>limit){await reader.cancel();throw new Error('响应超过浏览器内存保护限制。');}chunks.push(value);}}
  finally{reader.releaseLock();}
  const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}return bytes;
}
export function isMp4(bytes) { return bytes.length >= 12 && new TextDecoder().decode(bytes.slice(4,8)) === 'ftyp'; }
export function containsSecret(bytes, apiKey) {
  const secret=new TextEncoder().encode(apiKey);if(!secret.length)return false;
  outer:for(let i=0;i<=bytes.length-secret.length;i++){for(let j=0;j<secret.length;j++)if(bytes[i+j]!==secret[j])continue outer;return true;}return false;
}

export async function readJson(response, apiKey, limit) {
  const bytes = await readLimited(response, limit);
  if (containsSecret(bytes, apiKey)) throw new Error('上游响应包含密钥，已阻止显示或保存。');
  try { return JSON.parse(new TextDecoder().decode(bytes)); }
  catch { throw new Error('接口未返回有效的 JSON。'); }
}

export function upstreamError(status) {
  if (status === 401 || status === 403) return `HTTP ${status}：请检查店内 token key 和服务权限。`;
  if (status === 429) return 'HTTP 429：请求过多或额度受限，请稍后重试。';
  return `上游返回 HTTP ${status}，请稍后重试。`;
}

export function requestError(error, signal) {
  if (signal.aborted) return '等待已取消或超时。';
  if (error instanceof TypeError) return '连接失败。请检查店内 WiFi；浏览器无法区分网络和上游 CORS 错误。';
  return error.message;
}
