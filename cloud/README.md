# Cloudflare 公共模型工作台

`cloud/public/` 是静态公共站点。连接 AGI Bar 店内 Wi‑Fi，从官网或小程序领取「店内 token key」。粘贴或输完完整的 key 后，页面自动验证并从 `GET /v1/models` 获取模型。第一步「店内 token key」始终显示，输入值默认遮蔽。通过验证后才保存 key；重新打开页面时会用已保存的 key 获取模型。顶部显示连接和目录状态，自动检查不发送对话或视频生成请求，目录收录也不代表模型已完成推理验证。运行模型请求时暂不可刷新目录，刷新期间不能发起新请求。

对话页签使用上游返回的准确模型 ID。目录有明确的 Chat 能力时自动识别，未提供类型的已知对话模型如 MiniMax-M4 也可使用。只有模型目录实际返回已识别的 H3 标识时才显示视频页签，使用官方指南提供的独立接口。其他能力须有明确的接口适配，页面不会从模型名推测其调用端点。

## 接入与数据边界

店内 token key 的领取方式见 [AGI Bar 接入指南](https://token.agi.bar/llms.txt)。旧共享 key 已失效，会从公共站点的本地配置清除。店内 token key 保存在浏览器的 localStorage，可在「店内 token key」区清除。浏览器直接请求 `https://token.agi.bar`，Cloudflare 仅托管静态资源。上游按店内网络与个人凭证控制访问。

主题、选中页签、最近 10 条 H3 任务和各对话模型的输入与最近成功回复也保存在当前浏览器。同浏览器同域名的标签页共享存储。刷新只重新查询模型目录，不会自动探测或提交生成请求。

## Playground 与本地接入

- 对话模型共用 `POST /v1/chat/completions`。Playground 以 `stream: true` 发送单轮对话，逐段显示上游推理与正文。DeepSeek Flash 和 MiniMax-M4 的新草稿默认 8,192 Tokens。DeepSeek Flash 的页面上限为 8,192，MiniMax-M4 的页面上限为 16,384，其余对话模型默认 2,048、最高 4,096。已确认店内接口接受这两个模型的对应上限，实际回复仍受模型与请求影响。已有草稿中的设置会保留。最多等待 120 秒。SSE 上限 4 MiB，兼容的普通 JSON 响应上限 256 KiB。推理和正文共用输出预算，若上游返回 `finish_reason: length`，页面会标明长度限制及本次请求上限。可调高时提供设置按钮，由你决定是否重新发送。取消或中断时可查看本次已收到的安全片段；只有最后一次完整正文会保存，推理片段只保留在当前页面。
- 模型目录检查成功后，H3 Playground 可向官方的同步视频接口发送 `fetch + FormData`。浏览器无法强制 HTTP/1.1，遇到链路故障可复制本地 `curl --http1.1` 命令。视频生成最长等待 20 分钟，响应上限 48 MiB，小于或等于 2 MiB 时尝试在当前浏览器缓存。
- 浏览器直连依赖上游为页面 Origin 允许 CORS。网络、CORS 和超时不一定能在页面里区分。取消只停止本页等待，上游可能继续处理或计费。

连接后在「选择模型」模块选择模型，再用下方页签切换「快速测试」与「AI工具接入」。接入方式可分开预览和复制，首项默认显示「文字提示词」。对话模型还提供 OpenCode 2 CLI 启动命令和配置 JSON，发现 H3 时可复制本地 curl 命令。预览和复制内容不包含当前的店内 token key。已经安装 OpenCode 2 CLI 的 macOS 或 Linux 用户可在本机终端粘贴运行。启动器复用 `AGIBAR_API_KEY` 或要求在终端隐藏输入，随后在临时工作区启动独立 OpenCode 会话。网站仅复制无密钥命令，启动命令只写入临时项目配置。OpenCode 仍按正常规则读取用户与托管配置。需要在当前项目接入 CLI 时可单独复制 provider JSON，按 [OpenCode 自定义 Provider 指南](https://opencode.ai/docs/providers/) 合并并在本机配置环境变量。网页不向 OpenCode 桌面版导入配置。桌面版可参照官方 Provider 指南手工配置；[现有桌面链接](https://github.com/anomalyco/opencode/blob/v2.4.4/packages/app/src/shell/deep-links/machine.ts#L96-L110)用于打开项目或会话，不接受 Provider 配置。H3 仍通过本地 curl 或视频工具接入。

## 本地检查与部署

无需构建或运行依赖。根目录的 `node server.mjs` 提供独立的 Node 和 curl 本地工作台。

```sh
node --test test/cloud-*.test.mjs
pnpm dlx wrangler dev
pnpm dlx wrangler deploy --dry-run
```

`wrangler.jsonc` 只发布 `cloud/public`，配置的自定义域名是 `agibar.lllllll.uk`。自动测试使用模拟响应，覆盖必填接入、能力分类、页签与对话状态、SSE 分片、取消及密钥反射保护和 H3 协议，并用模拟 OpenCode CLI 验证本地启动命令。真实跨域和店内上游行为需在对应网络中验证。
