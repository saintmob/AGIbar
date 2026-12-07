import { TOKEN_BASE } from './protocol.js';
import { openCodeCommand, openCodeConfig } from './opencode.js';
import { bindTabKeyboard } from './tabs.js';

const chatHelp = model => `请查阅 https://token.agi.bar/llms.txt，帮我把模型 ${JSON.stringify(model)} 添加到本地工具。OpenAI Chat Completions Base URL=${TOKEN_BASE}；使用我的店内 token key 进行 Bearer 认证，从工具的本机密钥设置读取。保留现有默认模型。先检查目标工具支持的协议，使用目标工具支持的原生接入方式，并进行一次最小验证。`;
const videoHelp = '请帮我配置本机 MiniMax H3 视频生成，使用 https://token.agi.bar/llms.txt 的 H3 指南。使用我的店内 token key 进行 Bearer 认证；用 curl --http1.1 --fail-with-body 发送 multipart 请求，在本机保存并检查 MP4。实际生成前由我确认。';

export function mountLocalTools({ getVideoCommand, getKey }) {
  const $ = id => document.getElementById(id);
  const tablist = $('tool-tabs');
  const panel = $('tool-method');
  const preview = $('tool-preview');
  const help = $('tool-help');
  const desktopNote = $('tool-desktop-note');
  const status = $('tool-status');
  const copy = $('copy-tool');
  const methodsByCapability = {
    chat: [
      {
        name: '文字提示词',
        help: '复制后发给本机的 AI 工具，店内 token key 通过工具的本机密钥设置提供。',
        text: chatHelp,
      },
      {
        name: 'OpenCode CLI 命令',
        help: '适用于 macOS 或 Linux 终端中的 OpenCode 2 CLI。运行命令后在终端输入店内 token key。',
        text: openCodeCommand,
      },
      {
        name: 'OpenCode CLI 配置',
        help: '合并到 OpenCode 2 的 opencode.json(c)，并在启动 CLI 的环境中设置 AGIBAR_API_KEY。',
        text: model => JSON.stringify(openCodeConfig(model), null, 2),
      },
    ],
    'h3-video': [
      {
        name: '文字提示词',
        help: '复制后发给本机支持视频 API 的 AI 工具。',
        text: () => videoHelp,
      },
      {
        name: 'curl 命令',
        help: '在本机终端设置 H3_API_KEY 后运行。更改「快速测试」里的视频参数会同步更新预览。',
        text: getVideoCommand,
        live: true,
      },
    ],
  };
  const preferences = new Map();
  let model;
  let tabs = [];
  let current = 0;
  let text = '';

  function paint() {
    if (!tabs.length) return;
    const { method, button } = tabs[current];
    panel.setAttribute('aria-labelledby', button.id);
    help.textContent = method.help;
    for (const [index, tab] of tabs.entries()) {
      tab.button.setAttribute('aria-selected', String(current === index));
      tab.button.tabIndex = current === index ? 0 : -1;
    }
    try {
      text = method.text(model.id);
      const key = getKey();
      if (key && text.includes(key)) throw new Error('预览包含店内 token key，已阻止显示和复制。');
      preview.textContent = text;
      copy.disabled = !text;
    } catch (error) {
      text = '';
      preview.textContent = error.message;
      copy.disabled = true;
    }
    status.textContent = '';
  }

  function switchMethod(index) {
    current = index;
    preferences.set(model.capability, index);
    paint();
  }

  function select(next) {
    if (next?.id === model?.id && next?.capability === model?.capability) return;
    model = next;
    tabs = (methodsByCapability[model?.capability] || []).map((method, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.id = `tool-tab-${index}`;
      button.textContent = method.name;
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-controls', 'tool-method');
      button.addEventListener('click', () => switchMethod(index));
      return { method, button };
    });
    tablist.replaceChildren(...tabs.map(tab => tab.button));
    tablist.hidden = panel.hidden = !tabs.length;
    desktopNote.hidden = model?.capability !== 'chat';
    if (!tabs.length) {
      preview.textContent = status.textContent = text = '';
      copy.disabled = true;
      return;
    }
    current = preferences.get(model.capability) || 0;
    paint();
  }

  bindTabKeyboard(tablist, () => tabs.map(tab => tab.button), switchMethod);
  copy.addEventListener('click', async () => {
    if (!text) return;
    const value = text;
    try {
      await navigator.clipboard.writeText(value);
      if (value === text) status.textContent = '已复制。';
    } catch {
      if (value === text) status.textContent = '剪贴板不可用，可选中预览手动复制。';
    }
  });

  return { select, refresh: () => { if (tabs[current]?.method.live) paint(); } };
}
