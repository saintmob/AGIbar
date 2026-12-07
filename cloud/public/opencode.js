import { TOKEN_BASE } from './protocol.js';

export function openCodeConfig(model) {
  // OpenCode interpolates env and file references in JSON string values.
  // Allow ordinary model IDs only before writing any local configuration.
  if (typeof model !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/.test(model)) {
    throw new Error('此模型 ID 的格式不适用于 OpenCode 配置。');
  }
  return {
    $schema: 'https://opencode.ai/config.json',
    providers: {
      agibar: {
        name: 'AGI Bar',
        env: ['AGIBAR_API_KEY'],
        package: '@opencode/ai/providers/openai-compatible',
        settings: { baseURL: TOKEN_BASE },
        models: { [model]: { name: model } },
      },
    },
  };
}

const shellQuote = value => "'" + value.replaceAll("'", "'\"'\"'") + "'";

export function openCodeCommand(model) {
  const config = JSON.stringify({ ...openCodeConfig(model), model: `agibar/${model}` });
  const script = [
    'set -eu',
    'command -v opencode >/dev/null || { printf "%s\\n" "请先安装 OpenCode 2 CLI。" >&2; exit 1; }',
    'case "$(opencode --version)" in 2.*|v2.*|"opencode 2."*|"opencode v2."*) ;; *) printf "%s\\n" "此命令需要 OpenCode 2 CLI。" >&2; exit 1 ;; esac',
    'if [[ -z ${AGIBAR_API_KEY:-} ]]; then',
    '  if ! read -rsp "店内 token key: " AGIBAR_API_KEY </dev/tty; then exit 1; fi',
    '  printf "\\n" >&2',
    'fi',
    'if [[ "$AGIBAR_API_KEY" != sk-agibar-* || "${#AGIBAR_API_KEY}" -ne 53 ]]; then',
    '  printf "%s\\n" "请输入当前的店内 token key。" >&2; exit 1',
    'fi',
    'export AGIBAR_API_KEY',
    'umask 077',
    'workspace=$(mktemp -d "${TMPDIR:-/tmp}/agibar-opencode.XXXXXXXX")',
    'cleanup() { rm -f -- "$workspace/opencode.json"; rmdir -- "$workspace" 2>/dev/null || true; }',
    'trap cleanup EXIT',
    `printf "%s\\n" ${shellQuote(config)} > "$workspace/opencode.json"`,
    'cd "$workspace"',
    'opencode --standalone',
  ].join('\n');
  return `bash -c ${shellQuote(script)}`;
}
