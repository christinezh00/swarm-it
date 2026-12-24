# Swarm IT

Swarm IT 把适合并行的大中型任务交给 DSH **原生子代理**并行处理：用户选档位，插件评估并生成三套候选拆分、本地加权择优、按档位并发上限动态调度、展示过程，并在需要时为 XQC 加入可选预审层。它不降低任何 worker 的推理或结果标准。

## 核心功能

- **自动识别 + 确认弹窗**：主代理只在任务适合并行时输出固定确认标记；插件弹出五选项窗口：Eco / Balance / Turbo / XQC / 取消，并可同时调整 XQC 中间校验、汇总模式与可选预算。取消不启动任何子代理。
- **主对话手动唤起**：composer 左侧常驻 **Swarm IT** 按钮。主输入框里有任务草稿时，点击按钮直接唤起同一套档位确认；草稿不会发送给主代理，确认启动后自动清空。没有草稿时按钮打开面板，面板可用“用最近一条用户消息唤起”手动兜底。**侧边面板不再有独立任务输入框。**
- **主对话运行条**：Swarm 接管后，输入框上方的 `conversation.input.dock` 会出现常驻运行条，显示阶段、运行/预审/排队/完成计数、最新活动、进度、耗时和需关注数量；点击打开 Mission Control。完成后切为完成态，可直接看输出或关闭。运行条只读同一 SSE 快照，不写会话日志，所以不会污染聊天记录。
- **运行时 Mission Control**：参考 Antigravity 的 Overview / 注意力优先 / 时间流 / Artifacts 逻辑重排运行 tab：Hero 阶段概览 → 需要关注置顶 → 可折叠运行控制 → 正在运行的 Agent 卡片 → 活动流 → Plan/Walkthrough 交付物 → 带筛选的 Agent 任务板 → 系统健康。最终汇总移到独立的“输出（Output）”tab，以 Walkthrough 形式展示，并列出已完成 Agent 结果。
- **档位**：Eco 上限 8、Balance 上限 16（默认推荐）、Turbo 上限 24、XQC 上限 64。档位起始下限为 4 / 8 / 12 / 16；运行时以档位上限为硬上限动态浮动。
- **三候选拆分**：保守粗拆分、均衡拆分、偏细拆分。插件本地评分，权重默认成本 0.30 / 并行 0.40 / 风险 0.30；XQC 为 0.15 / 0.45 / 0.40。并行收益按候选集中的最大方案规模归一。面板展示分数、选中理由，支持切换候选与手动增删改子任务。
- **动态伸缩**：初始目标按档位下限、方案 DAG 宽度和模型建议取较大值（XQC 首轮上限 32，之后快速爬到 64）；健康且待处理任务多于目标时按剩余空间约 25% 放大；轻度压力维持；告警冻结并收缩；恢复后按约 12.5% 回升。内存/事件循环阈值必须连续采样命中，单次尖峰不触发；只有零星错误、没有内存/事件循环压力时不收缩目标。
- **队列、休眠与重试**：排队可远高于并发上限；DSH 原生 `llm-retry` 先在 worker 步内按 provider 策略重试（默认最多 5 次），插件只做最多 1 次整 worker 的 429/超时兜底重试；无效/空结果最多 1 次；认证/权限错误不重试。休眠不占 slot。
- **全局熔断**：滑动窗口错误率过高时冻结新派发和自动重试；冷却后半开，仅派发 1 个探测任务，成功即恢复，失败加倍冷却。
- **预算闸**：可设置单次 token 上限，可在确认弹窗启动前设置，也可在运行中/完成后内联修改。触达后停止派发、取消等待项并阻止新的预审调用，在途 worker 完成后汇总并告警；提高/清空预算可解除仍活跃的闸门。XQC 不强制限制预算。
- **XQC 中间校验 Agent**：仅 XQC 可选，默认开。只做跑题、疑似幻觉、格式、冲突预审标注，**不改写 worker 原文**；调用异常自动关闭中间层并继续。关闭时结果直接进入汇总，不增加额外 LLM 调用。
- **流式展示**：Eco/Balance 只显示标题/状态；Turbo 节流流式（默认最小间隔 800ms）；XQC 全量流式（默认 150ms）并显示预审标注与独立最终汇总区域。
- **进度查询**：主代理用只读 `swarm_it_status` 工具读取实时状态和已完成子任务结果；同一查询 2 秒内防抖；不占 worker slot、不触发重新调度。自然语言不能修改方案、并发、预算或预审开关，修改只能走确认弹窗/侧边面板。
- **会话独立 + 后台续跑**：每个对话的 Swarm 状态、待确认项与历史独立保存在 Host 侧该对话记录中。切换/新建对话只会让客户端关闭旧 SSE、订阅新对话，不会终止原对话的 Swarm 或清空历史；原对话在后台继续运行，切回时由新连接恢复实时进度与历史。真正终止的时机：紧急停止、该对话 root Agent 被销毁（会取消活跃运行但保留历史）、插件卸载或 Host 进程结束。Swarm 状态与历史仅保存在 Host 进程内存中，不随 DSH 会话日志持久化。
- **导航与运行**：打开 Plugins/Settings 等其他主面板不会终止当前 Swarm；客户端通过 `layout` 服务识别到只是隐藏对话，会保留会话、SSE 与运行。切换/新建对话时按“会话独立 + 后台续跑”处理。
- **稳定性**：堆内存双阈值、事件循环延迟、流式暂停、虚拟列表、结果/流式缓存上限、worker 引用清理、核心逻辑 try/catch 自动退化为静态保守并发、致命错误状态快照。

## 使用流程

1. 正常对话。若主代理判断任务适合并行，会输出固定确认标记；插件弹出档位窗口并显示预估 token 参考和 XQC 高成本警示。
2. 选择档位（或取消）。也可以在主输入框保留任务草稿后点击 **Swarm IT**，直接从主对话唤起确认；或者空草稿打开面板，用“用最近一条用户消息唤起”。
3. 插件评估任务并给出 3 套候选拆分；本地评分选出方案。评估失败会直接降级为单个原始任务方案（初始并发受实际任务数约束），不会终止。
4. 运行时主对话输入框上方会显示实时运行条；也可以点开 Mission Control 看正在运行的 Agent、活动流和失败/重试提示，或在对话里问进度（主代理通过只读工具读取结构化状态）。
5. 结束后在“输出”tab 查看 Walkthrough 总结与 Agent 结果；运行 tab 仍可复盘活动流、任务列表和详情，历史记录保留在本会话内（Host 进程存活期间），切换对话后仍在，切回可继续查看。
6. 需要验证真实并发上限时，可在“运行”空态或“偏好”tab 点击 **真实 64 并发压力测试**：跳过评估直接载入 72 个独立微任务、初始并发 64，使用真实原生子代理；默认关闭 XQC 中间校验；启动前会确认 token 消耗。完整步骤、费用和排障见 README §5.5。

## 档位与原生容量

档位上限是插件调度层的硬上限。实际并发还受 DSH 原生子代理容量约束：`实际上限 = min(档位上限, DSH Subagent parallelism limit)`。若原生上限低于档位上限，面板和确认窗口会提示。要达到 16 / 24 / 64，请在 **Plugins → Subagent → Subagent parallelism limit** 调高该值（XQC 需 64）。

bundle patch 会尝试将原生 `maxActiveSubagents` 设为 64 并保留 `maxDepth: 1`，但 profile 中针对 `subagent` 行的任何覆盖会整行替换它。若修改过 Subagent 设置，请同时保留 `maxDepth` 与 `maxActiveSubagents`。

插件把 `subagent` 并发上限提高到 64 是为了让 XQC 可达，但该上限是全树共享的：原生 `subagent`/`subagent_fork`、Agent Teams 的成员和 Swarm IT worker 共用同一名额池。Swarm IT 调度时会通过 `capacityOf(root)` 扣除其他成员已占用的 slot；如果其他原生子代理占满容量，Swarm 会自动等待或收紧并发，而不是绕过上限。`provider` 只支持独立启动的 in-process spawn 型后端；`fork` 会继承主对话，与独立 worker 提示词及 token 记账不兼容，创建运行时会被拒绝。

## 安全与边界

- Worker 是真正的 DSH 原生子代理，受 DSH preset、权限、沙箱、模型继承与深度限制约束；插件不绕过安全配置。
- 评估、XQC 预审、最终汇总是插件自有的直连模型阶段，不占原生子代理 activation 名额；worker 原始结果不被预审改写。
- 插件不保存、不读取、不导出 API Key；浏览器路由依赖 DSH Web 的认证访问控制。
- 结果与流式详情有缓存上限；超出时显示截断提示，完整原始 worker 结果仍在 DSH 子代理会话日志中。
- 最终汇总显示在“输出”tab 的独立区域；主对话只显示输入框上方的运行摘要条，不会把汇总或过程自动作为新消息写入聊天记录。主代理可按需通过 `swarm_it_status` 读取。

## 安装

### DSH Web UI

1. 打开 **Plugins**。
2. 点击 **Add plugin**（或 **Install a third-party plugin**）。
3. 输入插件本机目录的绝对路径并提交安装，例如克隆到 `D:\src\swarm-it` 后填写该路径。
4. 确认 **Swarm IT** 条目出现并启用，然后新开会话或刷新页面。
5. 聊天输入框左侧出现 **Swarm IT** 按钮。有任务草稿时点击直接唤起确认；空草稿时打开侧边面板。

### 自动化

在 DSH Agent 中使用 `plugin_manager` 的 `install_bundle`，target 为该目录绝对路径。返回 `application: "applied"` 表示 Host 已装载。客户端模块注册在下次页面加载/重连后生效。

## 配置

插件无需 Config schema，可在 profile 的 `cordis.patch.yml` 中覆盖 `swarm-it` 行（整行 replacement，未写字段使用默认值）：

```yaml
- id: swarm-it
  name: '@local/swarm-it'
  config:
    autoSuggest: true
    defaultTier: balance
    defaultXqcValidator: true
    defaultSummaryMode: strict
    provider: spawn
    debug: false
    workerTimeoutMs: 300000
    globalTimeoutMs: 1800000
```

常用字段：

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `autoSuggest` | `true` | 自动识别并询问；面板偏好里可即时关闭 |
| `defaultTier` | `balance` | 弹窗默认档位 |
| `defaultXqcValidator` | `true` | XQC 中间校验默认开关 |
| `defaultSummaryMode` | `strict` | `strict` 或 `compensating` |
| `provider` | `spawn` | 独立 in-process spawn 型原生子代理 provider；不支持 `fork` 或外部后端 |
| `debug` | `false` | 详细调试日志与面板调试日志 |
| `maxSubtasks` | `128` | 单方案最大子任务数 |
| `maxResultChars` | `30000` | 单任务结果缓存上限 |
| `streamDetailMaxChars` | `8000` | 单 worker 流式详情总字符上限 |
| `workerTimeoutMs` / `globalTimeoutMs` | `300000` / `1800000` | 单 worker / 整体超时 |
| `retry.*` | `rateMaxRetries: 1`, `invalidMaxRetries: 1`, `baseCooldownMs: 2000`, `maxCooldownMs: 60000` | 整 worker 兜底重试策略；原生 `llm-retry` 步内重试另计 |
| `circuitBreaker.*` | `minAttempts: 8`, `errorRate: 0.5`, `cooldownMs: 30000`, `maxCooldownMs: 300000` | 熔断阈值 |
| `memoryWarnRatio` / `memoryCriticalRatio` | `0.78` / `0.90` | 堆内存告警/紧急阈值 |
| `eventLoopWarnMs` / `eventLoopCriticalMs` | `80` / `250` | 事件循环阈值 |
| `diagnosticsDir` | `$DSH_HOME/swarm-it-diagnostics` | 致命错误快照目录 |

完整字段表、模块结构和测试方式见包内 `README.md`。

## 调试

- **面板**：Swarm IT → 偏好 → 调试日志。开关即时同步到 Host，日志在面板内可查看和复制（并发决策理由、内存/事件循环采样、错误窗口/熔断、评估返回、预审输出、重试细节）。
- **配置文件**：在 profile patch 的 `swarm-it` 行写 `debug: true`；适合无浏览器连接时也需要日志的场景。
- **致命错误快照**：默认写入 `%DSH_HOME%\swarm-it-diagnostics\fatal-*.json`。只包含状态摘要、告警、任务元数据、截断任务预览和调试日志的级别/消息，不写入评估/预审原始输出、API Key、认证头或完整 worker 文本。
- **自测**：`scripts/test-allocation.mjs` 覆盖初始目标、并发爬坡、评分归一化与重试默认值；`scripts/test-host.mjs` 可在 mock 的 DSH 服务上验证基础运行、重试、预算（含预算触发后禁止新预审）、预审异常、方案/任务/档位操作、熔断（含半开时仍有队列）、紧急停止、主对话 `prepare` 唤起与 `stressTest`（72 任务初始 64 并发、峰值 64）；`scripts/check-client.mjs`、`scripts/render-client.mjs`、`scripts/validate-package.mjs` 检查客户端注册/locale 键、组件单遍渲染与包完整性。

## 故障排查

### 429 限流

任务会休眠并梯度重试；错误率高时触发全局熔断。等待冷却和半开探测，降低档位或关闭 XQC 预审以减少额外调用；不要连续手动重试。检查模型提供商配额。重试与熔断参数可在 config 调整。

### 内存 OOM

面板显示堆内存比例。warning 时停止扩张，emergency 时冻结派发并收缩目标、暂停流式详情。降低档位、减少子任务、调低 `maxResultChars`/`streamDetailMaxChars`，关闭 debug。若进程仍崩溃，需要减少任务量；插件不能提供进程级 OOM 保证。

### UI 卡顿

流式推送已按最小间隔合并并在事件循环告警时暂停；任务列表为虚拟列表。仍卡顿时降低到 Eco/Balance（无流式详情）、关闭 XQC 预审、关闭 debug，并避免多个标签页同时连接同一会话。

### 调度卡死/队列不前进

依次检查：DSH 原生并行上限是否低于档位并已被其他子代理占满；熔断器是否 open；指标是否冻结并发；预算闸是否触发；任务是否在等待依赖或休眠冷却。面板会显示对应告警/状态。可在“方案”tab 调整依赖，在任务详情里唤醒/取消/重跑，或紧急停止后新建。

### 评估失效

评估超时、报错、无模型路由、返回非 3 套合法 JSON 时会降级为单个原始任务方案，初始并发受实际任务数约束，不终止。开启 debug 查看“评估返回内容”；之后重新启动或手动编辑降级方案。

### 拆分方案不合理

在“方案”tab 查看三套候选和分项得分、切换候选，或在选中方案里增删改子任务与依赖。修改会触发本地重新评分。运行中、预审中、已完成子任务受保护；切换候选会取消在途 worker 并按新方案重建任务。

### XQC 中间校验层异常

预审调用超时、报错或返回无效 JSON 时会自动关闭中间层，记录告警，所有在途预审任务无标注完成，流程继续。可在状态卡/偏好中重新开启。关闭时不会增加预审 LLM 调用，worker 原始结果不受影响。

### 其它

- 按钮未出现：刷新页面或新开会话，确认插件启用。
- 不弹确认窗口：自动识别可能已关闭，或主代理判断任务不适合；在主输入框写任务草稿后点击 **Swarm IT**，或在面板点“用最近一条用户消息唤起”。
- 找不到面板收起按钮：顶部右侧有带文字的 **收起** 按钮；Esc（无确认弹窗时）也可关闭；旧页面刷新一次加载新版客户端。
- 并发达不到 64：调高 **Plugins → Subagent → Subagent parallelism limit**。
- 历史看不到：切换对话不会清除历史，切回原对话即可；若 DSH Host 重启过或插件重载/卸载过，内存中的 Swarm 运行状态与历史会丢失（DSH 子代理会话日志仍可查）。
