# Contributing to Swarm IT

感谢你愿意改进 Swarm IT！这是一个社区维护的 DeepSeek Harness（DSH）插件。
提交 Issue 或 Pull Request 即表示你同意遵守 [Code of Conduct](CODE_OF_CONDUCT.md)。

## 开始之前

- 先搜索已有 [Issues](https://github.com/christinezh00/swarm-it/issues)，避免重复。
- 安全问题不要公开提 Issue，请按 [SECURITY.md](SECURITY.md) 私下报告。
- 功能改动请先开 Issue 说明使用场景，尤其是会影响 DSH 原生子代理、Team 或
  `workflow` 行为的设计。

## 本地开发

环境要求：

- Node.js 22+（当前用 Node.js 24 验证；不需要安装依赖，测试是纯 Node 脚本）
- DSH `0.3.0-rc.2+`（当前在 `0.3.0-rc.3` 的 desktop profile 验证）

```bash
git clone https://github.com/christinezh00/swarm-it.git
cd swarm-it
```

在 DSH 中加载本地目录：

1. **Plugins → Add plugin**，输入仓库绝对路径；或由 Agent 调用
   `plugin_manager` 的 `install_bundle`，target 为绝对路径。
2. 让插件重新生效：`plugin_manager` 的 `set_plugin`，target 为 `include:swarm-it`。
3. Host 代码热重载后，**客户端改动需要刷新 DSH 页面**。当前版本没有构建步骤，
   `client.js` 就是发布的客户端模块。

## 测试

提交前请运行完整检查（在仓库根目录）：

```bash
node scripts/test-allocation.mjs

for mode in basic retry budget budget-late validator-fail actions circuit half-open emergency prepare stressTest background; do
  node scripts/test-host.mjs . "$mode"
done

node scripts/check-client.mjs .
node scripts/render-client.mjs .
node scripts/validate-package.mjs .
node scripts/import-check.mjs .
```

Windows PowerShell 可直接逐个运行 `node scripts/test-host.mjs . basic` 等；
CI 的 `.github/workflows/ci.yml` 列出了完全相同的一组模式。

测试全部使用 mock 的原生子代理/LLM，不会消耗真实模型 token。**不要**在普通
PR 验证中运行面板里的“真实 64 并发压测”或任何真实 LLM 端到端任务。

## 代码约定

- Host 代码是零依赖 ESM（`index.js` + `lib/*.js`），保持 Node 22+ 可运行；
  不要引入构建步骤。
- 客户端是单文件 `client.js`：`React.createElement`（`h(...)`）与一个 CSS
  字符串，不导入 DSH Client 包；只使用 DSH 的 `--dsw-*` 主题变量，不写死
  亮色/暗色或品牌色。
- 用户可见文案需要同时补 `zh` 与 `en`；`check-client.mjs` 会检查字面 key。
- 改动调度、预算、重试、容量或评分时，同步更新
  `scripts/test-allocation.mjs` / `scripts/test-host.mjs`。
- 改动 UI 时，同步更新 `scripts/render-client.mjs` 的 fixture/检查，并尽量
  附上静态预览或截图；新增组件应保留键盘可达性与 `aria-*` 标签。
- 不要在仓库、日志、Issue 或测试 fixture 中写入 API Key、Cookie、用户任务
  原文或真实会话内容。
- 插件不能绕过 DSH 的权限、沙箱、preset 或原生容量限制；评估/预审/汇总的
  直连 LLM 调用也不能伪装成 worker 或写入会话日志。
- 依赖原生 API 时，请先在已安装的 DSH 源码/README 中核对契约（例如
  `dsh-subagent`、`dsh-tool-subagent`、`dsh-client-ui-conversation`）。

## Commit 与 Pull Request

- 一个 PR 聚焦一个主题；行为改动与 UI 重排尽量拆开。
- 标题使用祈使句，例如 `fix: ...`、`feat: ...`、`docs: ...`。
- PR 描述中说明：改了什么、为什么、如何验证、是否影响原生协作/配置。
- 涉及 UI 时附截图或说明未能截图的原因；涉及兼容性时写明 DSH 版本。
- 不要提交生成物、`node_modules`、`.tmp`、诊断快照或 `.env`。

## 发布流程（维护者）

1. 更新 `package.json` 与 `lib/constants.js` 的 `PLUGIN_VERSION`；
2. 更新 `CHANGELOG.md`、README 的验证记录及需要时 `types.d.ts`；
3. 跑完上面的全部检查并等待 CI 通过；
4. 打 tag 并推送：`git tag vX.Y.Z && git push origin vX.Y.Z`；
5. 在 GitHub Releases 中从 `CHANGELOG.md` 整理发布说明。

## 许可证

提交贡献即同意以 [MIT License](LICENSE) 授权。Swarm IT 与 DeepSeek、
DeepSeek Harness 官方无隶属或背书关系。
