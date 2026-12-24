# Security Policy

Swarm IT 是一个本地 DSH 插件：它不保存、读取或导出 API Key，浏览器路由依赖
DSH Web 的认证访问控制。但插件会读取任务内容、调用已配置的模型路由，并在
Host 侧保存内存状态，因此安全问题仍应私下报告。

## Supported versions

| Version | Supported |
| --- | --- |
| 1.4.x | ✅ Current release |
| < 1.4.0 | ❌ Upgrade recommended |

当前主要验证环境：DSH `0.3.0-rc.3` desktop profile。DSH `0.3.0-rc.2+` 在
`engines.dsh` 范围内，但更老的 DSH 版本或非 desktop profile 可能缺少本次
修复。

## Reporting a vulnerability

**请不要在公开 Issue 中发布漏洞细节、利用步骤、API Key、Cookie 或用户任务
原文。**

请使用 GitHub 的私密漏洞报告：

<https://github.com/christinezh00/swarm-it/security/advisories/new>

报告中尽量包含：

- 受影响的版本（插件版本 + DSH 版本 + 安装方式/profile）；
- 影响描述：数据泄露、权限绕过、XSS/注入、拒绝服务、资源耗尽等；
- 最小复现步骤或概念验证（不要附带真实密钥/用户数据）；
- 相关日志/截图，先脱敏 API Key、Cookie、任务文本和会话 ID；
- 你希望如何署名，以及是否计划公开披露。

如果 GitHub 私有报告不可用，请先开一个**不含敏感细节**的 Issue，请维护者
提供私下沟通渠道。

## What happens next

- 维护者会尽量在 7 天内确认收到并给出初步判断（这是社区项目的最佳努力，
  不构成商业 SLA）。
- 确认问题后会在私下沟通修复方案与披露时间，通常先发布修复版本，再公开
  致谢/公告。
- 请给修复和用户升级留出合理时间；不要提前公开未修复的利用细节。

## Scope

In scope:

- 插件 Host 代码（`index.js`、`lib/*`）、浏览器路由 `/swarm-it/*` 的认证、
  输入处理、状态序列化与渲染；
- 客户端 `client.js` 的 Markdown/流式渲染、摘要注入、XSS、CSRF/Origin 或
  权限绕过；
- 提示词边界、worker 结果隔离、预算/并发绕过、敏感信息写入调试日志或
  致命快照；
- 依赖或原生 API 使用方式导致的权限/沙箱削弱。

Out of scope:

- DeepSeek Harness 本体、模型提供商、操作系统/浏览器自身的漏洞；
- 需要用户主动在任务中输入并交给模型提供商的合法任务内容；
- 已被 DSH 官方修复的旧版本问题；
- 纯理论、无实际影响或需要已完全控制本机账户的攻击者才能触发的报告。

## Security design notes

- HTTP 路由声明 `auth: 'required'`，不提供匿名端点、不启用 CORS。
- worker 通过 `ctx.subagents.startActivation()` 启动，继承 DSH 的 preset、
  权限、沙箱与模型路由；插件不提供绕过原生容量的自定义 provider。
- 评估/预审/汇总是插件自有直连 LLM 调用，不冒充 worker，也不写入会话日志。
- 主对话运行条是只读 UI 状态，不写 DSH 会话记录，不会把任务或结果注入
  聊天历史。
- 最终汇总的 Markdown 以 React 节点安全渲染，不使用 `dangerouslySetInnerHTML`。
- 调试日志可能包含评估/预审模型输出与任务片段；生产环境请保持 `debug: false`，
  并在分享日志前自行脱敏。

## Hardening checklist for users

- 只从本仓库或你信任的来源安装插件；安装前审阅 `client.js` 与 Host 代码；
- 不要把不应交给模型提供商的数据交给 Swarm IT；
- 不要把 `~/.dsh`、会话日志、诊断快照或包含密钥的环境变量提交到 Issue；
- 出现安全更新时及时升级，并在升级后刷新 DSH 页面；
- 不需要时在 Plugins 中停用/卸载插件，避免继续暴露旧版本行为。

## Public disclosure

修复发布后，维护者会在 Release Notes / GitHub Security Advisory 中说明影响
范围、修复版本与必要的迁移步骤。感谢负责任的披露。
