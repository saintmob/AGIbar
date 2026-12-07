import { readLimited } from './protocol.js';

const STREAM_LIMIT = 4 * 1024 * 1024;
const JSON_LIMIT = 256 * 1024;

export class ReflectedKeyError extends Error {
  constructor() { super('上游响应包含密钥，已丢弃本次输出。'); }
}

// Withhold a suffix that could become the key in a later event.
function guardedText(key) {
  let text = '';
  let pending = '';
  return {
    append(fragment) {
      if (typeof fragment !== 'string' || !fragment) return;
      if (!key) { text += fragment; return; }
      const next = pending + fragment;
      if (next.includes(key)) throw new ReflectedKeyError();
      let size = Math.min(key.length - 1, next.length);
      while (size && !key.startsWith(next.slice(-size))) size--;
      text += size ? next.slice(0, -size) : next;
      pending = size ? next.slice(-size) : '';
    },
    value: complete => complete ? text + pending : text,
  };
}

function parsePayload(raw, key) {
  if (key && raw.includes(key)) throw new ReflectedKeyError();
  let data;
  try { data = JSON.parse(raw); }
  catch { throw new Error('上游返回了无效的对话数据。'); }
  if (data?.error || (data?.base_resp?.status_code && data.base_resp.status_code !== 0)) {
    throw new Error('上游返回对话错误。');
  }
  return data;
}

export async function readChatResponse(response, key, signal, onProgress) {
  const content = guardedText(key);
  const reasoning = guardedText(key);
  let finishReason = '';
  let receivedChoice = false;

  function update(data, streaming) {
    if (!Array.isArray(data?.choices)) return;
    const choice = data.choices.find(item => item?.index === 0 || (item && item.index == null));
    if (!choice) return;
    const message = streaming ? choice.delta : choice.message;
    if (message && typeof message === 'object') {
      receivedChoice = true;
      content.append(message.content);
      reasoning.append(message.reasoning_content);
    }
    if (typeof choice.finish_reason === 'string') finishReason = choice.finish_reason;
  }

  const snapshot = complete => ({
    content: content.value(complete),
    reasoning: reasoning.value(complete),
    finishReason,
  });

  const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (contentType !== 'text/event-stream') {
    const bytes = await readLimited(response, JSON_LIMIT);
    signal.throwIfAborted();
    update(parsePayload(new TextDecoder().decode(bytes), key), false);
    if (!receivedChoice) throw new Error('上游未返回有效的对话消息。');
    return snapshot(true);
  }

  const reader = response.body?.getReader();
  if (!reader) throw new Error('上游未返回响应流。');
  const decoder = new TextDecoder();
  let buffer = '';
  let fields = [];
  let eventType = '';
  let ended = false;
  let size = 0;

  function dispatch() {
    if (eventType === 'error') throw new Error('上游在响应流中报告错误。');
    const payload = fields.join('\n');
    fields = [];
    eventType = '';
    if (!payload.trim()) return;
    if (payload.trim() === '[DONE]') { ended = true; return; }
    update(parsePayload(payload, key), true);
    onProgress(snapshot(false));
  }

  function line(value) {
    if (!value) { dispatch(); return; }
    const separator = value.indexOf(':');
    if (separator < 0) return;
    const field = value.slice(0, separator);
    const content = value.slice(separator + 1).replace(/^ /, '');
    if (field === 'data') fields.push(content);
    else if (field === 'event') eventType = content;
  }

  function feed(text, final = false) {
    buffer += text;
    let start = 0;
    const newlines = /\r\n|\r|\n/g;
    for (const newline of buffer.matchAll(newlines)) {
      // A CR at the very end may be followed by LF in the next TCP chunk.
      if (!final && newline[0] === '\r' && newline.index === buffer.length - 1) break;
      line(buffer.slice(start, newline.index));
      start = newline.index + newline[0].length;
      if (ended) break;
    }
    buffer = buffer.slice(start);
    if (final && !ended) {
      if (buffer) line(buffer);
      dispatch();
    }
  }

  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    signal.throwIfAborted();
    while (!ended) {
      const chunk = await reader.read();
      signal.throwIfAborted();
      if (chunk.done) { feed(decoder.decode(), true); break; }
      size += chunk.value.byteLength;
      if (size > STREAM_LIMIT) throw new Error('流式响应超过浏览器内存保护限制。');
      feed(decoder.decode(chunk.value, { stream: true }));
    }
    if (!receivedChoice) throw new Error('上游未返回有效的对话消息。');
    if (!ended && !finishReason) throw new Error('响应流提前中断。');
    return snapshot(true);
  } finally {
    signal.removeEventListener('abort', cancel);
    cancel();
    reader.releaseLock();
  }
}
