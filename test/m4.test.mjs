import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { validateM4, chatM4 } from '../lib/m4.mjs';

test('M4 sends the selected model and handles replies and upstream errors', async t => {
  const key = 'sk-agibar-' + 'a'.repeat(43);
  assert.throws(() => validateM4({ apiKey: 'sk-agi_bar-static', prompt: 'hi' }));
  const value = validateM4({ apiKey: key, prompt: 'hello' });
  let received; let fail = false;
  const server = http.createServer(async (req, res) => {
    let body = ''; for await (const chunk of req) body += chunk;
    received = { authorization: req.headers.authorization, body: JSON.parse(body) };
    if (fail) { res.writeHead(401); res.end(JSON.stringify({ error: key })); }
    else res.end(JSON.stringify({ choices: [{ message: { content: 'Hello!' } }] }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const endpoint = `http://127.0.0.1:${server.address().port}/v1/chat/completions`;
  assert.equal((await chatM4(value, null, endpoint)).content, 'Hello!');
  assert.equal(received.authorization, `Bearer ${key}`);
  assert.equal(received.body.model, 'MiniMax-M4');
  assert.equal(received.body.messages[0].content, 'hello');
  fail = true;
  const error = await chatM4(value, null, endpoint);
  assert.equal(error.status, 401); assert.ok(!JSON.stringify(error).includes(key));
});
