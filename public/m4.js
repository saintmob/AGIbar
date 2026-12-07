const form = document.querySelector('#m4-form');
const status = document.querySelector('#m4-status');
const result = document.querySelector('#m4-result');
const send = document.querySelector('#m4-send');
const cancel = document.querySelector('#m4-cancel');
let controller;
form.addEventListener('submit', async event => {
  event.preventDefault();
  const apiKey = document.querySelector('#form').elements.apiKey.value.trim();
  const prompt = document.querySelector('#m4-prompt').value;
  if (!apiKey) { status.textContent = '请先输入个人 AGIBar key。'; return; }
  controller = new AbortController(); send.disabled = true; cancel.hidden = false; status.textContent = '正在等待 MiniMax-M4 回复…'; result.textContent = '';
  try {
    const response = await fetch('/api/m4/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ apiKey, prompt }), signal: controller.signal });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '请求失败。');
    result.textContent = data.content; status.textContent = '回复完成。';
  } catch (error) { status.textContent = error.name === 'AbortError' ? '已取消等待。' : error.message; }
  finally { controller = null; send.disabled = false; cancel.hidden = true; }
});
cancel.addEventListener('click', () => controller?.abort());
window.addEventListener('pagehide', () => controller?.abort());
