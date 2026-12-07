import { spawn } from 'node:child_process';

export function validateM4(input) {
  if (typeof input?.apiKey !== 'string' || (!input.apiKey.startsWith('sk-agibar-') || input.apiKey.length !== 53 || /[\r\n\0]/.test(input.apiKey))) throw new Error('请输入有效的个人 AGIBar key。');
  if (typeof input.prompt !== 'string' || !input.prompt.trim() || input.prompt.length > 20000) throw new Error('提示词须为 1–20,000 字符。');
  return { apiKey: input.apiKey, prompt: input.prompt.trim() };
}

export async function chatM4(value, signal, endpoint = 'https://token.agi.bar/v1/chat/completions') {
  if (signal?.aborted) return { error: '请求已取消。' };
  const body = JSON.stringify({ model: 'MiniMax-M4', messages: [{ role: 'user', content: value.prompt }], max_tokens: 1024, stream: false });
  const args = ['--disable', '--silent', '--show-error', '--connect-timeout', '10', '--max-time', '120', '--max-filesize', '262144', '--proto', '=http,https', '--url', endpoint, '--header', '@-', '--header', 'Content-Type: application/json', '--data-raw', body, '--output', '-', '--write-out', '\n%{http_code}'];
  const result = await new Promise(resolve => {
    const child = spawn('curl', args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const chunks = []; let size = 0, overflow = false;
    const cancel = () => child.kill('SIGTERM');
    signal?.addEventListener('abort', cancel, { once: true });
    child.stdout.on('data', chunk => { size += chunk.length; if (size > 262148) { overflow = true; cancel(); } else chunks.push(chunk); });
    child.stderr.resume(); child.stdin.on('error', () => {});
    child.once('error', () => { signal?.removeEventListener('abort', cancel); resolve({ code: -1, raw: '' }); });
    child.once('close', code => { signal?.removeEventListener('abort', cancel); resolve({ code, raw: overflow ? '' : Buffer.concat(chunks).toString('utf8') }); });
    child.stdin.end(`Authorization: Bearer ${value.apiKey}\n`);
    if (signal?.aborted) cancel();
  });
  const match = result.raw.match(/\n(\d{3})$/); const status = match ? Number(match[1]) : 0;
  let data; try { data = JSON.parse(result.raw.slice(0, -4)); } catch {}
  if (result.code !== 0 || status < 200 || status >= 300 || data?.error) return { error: status ? `上游返回 HTTP ${status}，请检查个人 key、店内网络和服务状态。` : '连接失败、超时或响应过大。', status };
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim() || content.includes(value.apiKey)) return { error: '上游未返回可显示的回复。', status };
  return { content, status };
}
