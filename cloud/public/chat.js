import { CHAT_ENDPOINT, chatBudget, chatRequest, requestError, upstreamError } from './protocol.js';
import { readChatResponse, ReflectedKeyError } from './chat-stream.js';

const NO_RESULT = '尚无对话结果。';

function resultStatus(reply, httpStatus, maxTokens, canIncrease) {
  const hasAnswer = Boolean(reply.content.trim());
  switch (reply.finishReason) {
    case 'length': {
      const outcome = hasAnswer ? '正文可能不完整' : '未收到正文';
      const nextStep = canIncrease ? '可提高输出上限后再发送。' : '可缩短请求或换一个模型再试。';
      return `上游达到长度限制，${outcome}。本次设置 ${maxTokens.toLocaleString('zh-CN')} Tokens。${nextStep}`;
    }
    case 'content_filter': return '上游内容过滤中止了回复。';
    case 'tool_calls':
    case 'function_call': return '模型返回了工具调用，当前 Playground 仅显示文本。';
    case 'error': return '上游中止了回复。';
    default:
      if (hasAnswer) return `回复完成 · HTTP ${httpStatus}`;
      return reply.reasoning.trim() ? '收到推理片段，但上游未返回正文。' : '上游未返回文本。';
  }
}

function displayText(output, text, resetScroll) {
  if (output.textContent === text && !resetScroll) return;
  const top = output.scrollTop;
  const following = resetScroll || output.scrollHeight - top - output.clientHeight <= 12;
  output.textContent = text;
  output.scrollTop = following ? output.scrollHeight : top;
}

export function mountChat({ getKey, load, save, onBusy }) {
  const $ = id => document.getElementById(id);
  const form = $('chat-form');
  const prompt = $('chat-prompt');
  const tokens = $('chat-tokens');
  const raiseBudget = $('raise-chat-budget');
  const result = $('chat-result');
  const reasoning = $('chat-reasoning');
  const reasoningPanel = $('chat-reasoning-panel');
  const send = $('send-chat');
  const cancel = $('cancel-chat');
  const states = new Map();
  let selected;

  function select(model) {
    selected = model;
    if (!model) return;
    $('chat-title').textContent = `${model} · 对话`;
    if (!states.has(model)) {
      const saved = load(`chat.${model}`, {});
      states.set(model, {
        prompt: typeof saved?.prompt === 'string' ? saved.prompt : '请用一句话介绍你自己。',
        tokens: Number.isInteger(saved?.tokens) ? saved.tokens : chatBudget(model).initial,
        result: typeof saved?.result === 'string' ? saved.result : '',
        status: '准备就绪。',
      });
    }
    const state = states.get(model);
    prompt.value = state.prompt;
    tokens.max = chatBudget(model).max;
    tokens.value = state.tokens;
    observe(model, state, true);
  }

  function observe(model, state, resetScroll = false) {
    if (model !== selected) return;
    const content = state.live
      ? state.live.content || (state.chat ? '等待正文…' : '未收到正文。')
      : state.result || NO_RESULT;
    const thinking = state.live?.reasoning || '';
    reasoningPanel.hidden = !thinking;
    displayText(result, content, resetScroll);
    displayText(reasoning, thinking, resetScroll);
    $('chat-status').textContent = state.status;
    send.disabled = Boolean(state.chat) || !getKey();
    $('clear-chat').disabled = Boolean(state.chat);
    cancel.hidden = !state.chat;
    raiseBudget.hidden = Boolean(state.chat) || !state.suggestedBudget || state.tokens >= state.suggestedBudget;
    if (!raiseBudget.hidden) raiseBudget.textContent = `将输出上限设为 ${state.suggestedBudget.toLocaleString('zh-CN')}`;
  }

  function persist(model, state) {
    save(`chat.${model}`, { prompt: state.prompt, tokens: state.tokens, result: state.result });
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const model = selected;
    const state = states.get(model);
    const key = getKey();
    if (!state || state.chat || !key) return;
    const controller = new AbortController();
    const requestedTokens = Number(tokens.value);
    let request;
    try {
      request = chatRequest(model, key, controller.signal, prompt.value, requestedTokens);
    } catch (error) {
      state.status = error.message;
      observe(model, state);
      return;
    }
    state.prompt = prompt.value;
    state.tokens = requestedTokens;
    state.suggestedBudget = null;
    state.chat = controller;
    onBusy();
    state.live = { content: '', reasoning: '' };
    reasoningPanel.open = true;
    state.status = `已发送 · 等待 ${model} 回复…`;
    observe(model, state, true);
    const timeout = setTimeout(() => controller.abort('timeout'), 120000);
    try {
      const response = await fetch(CHAT_ENDPOINT, request);
      if (!response.ok) { await response.body?.cancel(); throw new Error(upstreamError(response.status)); }
      const reply = await readChatResponse(response, key, controller.signal, partial => {
        state.live = partial;
        state.status = partial.content ? '正在接收正文…' : partial.reasoning ? '正在接收推理片段…' : '已连接 · 等待模型输出…';
        observe(model, state);
      });
      controller.signal.throwIfAborted();
      state.live = reply;
      const budget = chatBudget(model);
      state.suggestedBudget = reply.finishReason === 'length' && requestedTokens < budget.max
        ? Math.min(budget.max, Math.max(budget.initial, requestedTokens * 2)) : null;
      state.status = resultStatus(reply, response.status, requestedTokens, Boolean(state.suggestedBudget));
      if (reply.content.trim() && (!reply.finishReason || reply.finishReason === 'stop')) {
        state.result = reply.content;
        persist(model, state);
      }
    } catch (error) {
      if (error instanceof ReflectedKeyError || (!state.live?.content && !state.live?.reasoning)) state.live = null;
      if (controller.signal.aborted) {
        state.status = controller.signal.reason === 'timeout' ? '等待超时。' : '已取消等待。';
        state.status += '上游可能仍在处理或计费。';
      } else state.status = requestError(error, controller.signal);
    } finally {
      clearTimeout(timeout);
      state.chat = null;
      onBusy();
      observe(model, state);
    }
  });
  cancel.addEventListener('click', () => states.get(selected)?.chat?.abort('cancelled'));
  for (const input of [prompt, tokens]) input.addEventListener('input', () => {
    const state = states.get(selected);
    if (!state) return;
    state.prompt = prompt.value;
    state.tokens = Number(tokens.value);
    persist(selected, state);
    observe(selected, state);
  });
  raiseBudget.addEventListener('click', () => {
    const state = states.get(selected);
    if (!state || state.chat || !state.suggestedBudget) return;
    state.tokens = state.suggestedBudget;
    state.suggestedBudget = null;
    tokens.value = state.tokens;
    persist(selected, state);
    observe(selected, state);
    tokens.focus();
  });
  $('clear-chat').addEventListener('click', () => {
    const state = states.get(selected);
    if (!state) return;
    if (state.chat) return;
    state.result = '';
    state.live = null;
    state.suggestedBudget = null;
    persist(selected, state);
    observe(selected, state);
  });

  return {
    select,
    sync: () => { if (selected) observe(selected, states.get(selected)); },
    busy: () => [...states.values()].some(state => state.chat),
    abort: () => {
      for (const state of states.values()) state.chat?.abort();
    },
  };
}
