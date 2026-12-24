# Swarm IT

[![CI](https://github.com/christinezh00/swarm-it/actions/workflows/ci.yml/badge.svg)](https://github.com/christinezh00/swarm-it/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![GitHub release](https://img.shields.io/github/v/release/christinezh00/swarm-it)](https://github.com/christinezh00/swarm-it/releases)

简体中文 | [English](README.en.md)

Swarm IT 是 DeepSeek Harness（DSH）的一个本地 Cordis 插件，也是一套 **原生子代理调度层**：它不替换 DSH 的 Agent、LLM、工具、权限或沙箱，只负责为适合并行的大中型任务选择拆分方案、按档位调度原生 subagent worker、展示过程、做可选预审，并把最终汇总放进独立面板区域。

> 当前包面向 DSH `0.3.0-rc.2+`（`engines.dsh: ^0.3.0-rc.2`），并已在 `0.3.0-rc.3` 的 desktop profile 上验证。完整用户指南在 [`docs/DETAIL.md`](docs/DETAIL.md)。
>
> 仓库：[github.com/christinezh00/swarm-it](https://github.com/christinezh00/swarm-it)

## 1. 功能总览

| 能力 | 行为 |
| --- | --- |
| 自动识别确认 | 主代理评估当前任务是否适合拆分；适合时在回复末尾输出固定确认标记，插件捕获后弹出档位窗口。简短问答、简单解释、单步任务不触发。 |
| 主对话唤起 / 手动启动 | 聊天输入框左侧常驻 **Swarm IT** 按钮。主输入框里有任务草稿时，点击按钮直接唤起同一套档位确认；没有草稿时打开侧边面板，可用“用最近一条用户消息唤起”按钮手动触发。**侧边面板不再有独立任务输入框**。 |
| 四档位 | Eco 上限 8；Balance 上限 16（默认推荐）；Turbo 上限 24；XQC 上限 64。档位不改变任一 worker 的提示词、推理或结果标准。 |
| 三候选拆分 | 评估器输出保守粗拆分、均衡拆分、偏细拆分；本地按成本 0.30 / 并行收益 0.40 / 风险 0.30 加权打分；XQC 使用 0.15 / 0.45 / 0.40，弱化成本压力。并行收益以候选集中的最大方案规模归一，不再被很高的档位上限稀释。 |
| 动态并发 | 以档位上限为硬上限，但初始目标不再固定在 2/4/6/8：按档位下限（Eco 4 / Balance 8 / Turbo 12 / XQC 16）、方案 DAG 宽度与模型建议取较大值，一次给足当前自然并行度（XQC 首轮上限 32）。健康时若未完成任务多于目标，按剩余空间约 25% 放大；指标异常时冻结、收缩，恢复后按约 12.5% 回升。 |
| 队列与依赖 | 支持远超并发上限的排队任务；子任务可声明依赖；失败或取消的依赖会让下游任务标记为不可用。 |
| 休眠重试 | DSH 原生 `llm-retry` 会先在每个 worker 步内按 provider 策略重试（默认最多 5 次）；插件只在整次 worker 失败后做最多 1 次 429/超时兜底重试，空/格式/语义无效最多 1 次，认证/权限错误不重试；休眠不占用 worker slot。 |
| 全局熔断 | 滑动窗口错误率达到阈值后冻结新派发和自动重试，在途任务可完成；冷却后半开，只派发 1 个探测任务，成功即关闭，失败则加倍冷却再试。 |
| 预算闸 | 可选单次预算上限，可在确认弹窗启动前设置，也可在运行中/完成后内联修改或清空。触达后停止派发、取消排队/休眠任务并阻止新的预审调用，在途 worker 完成后汇总；提高/清空预算可解除尚未完成的运行中的闸门；XQC 不设默认预算。 |
| XQC 中间校验 | 仅 XQC 可用，默认开启；可在确认弹窗或面板切换。只做跑题、幻觉风险、格式、冲突预审标注，不改写 worker 原文；调用异常自动关闭中间层并继续。 |
| 输出展示 | Eco/Balance 只显示任务标题/状态；Turbo 节流流式详情（默认最小间隔 800ms）；XQC 全量流式（默认 150ms），并显示预审标注与独立最终汇总。 |
| 进度查询 | 主代理通过只读 `swarm_it_status` 工具读取实时状态、当前/峰值并发和已完成子任务简要结果；同查询 2 秒内防抖；不占用 worker slot、不触发重调度。 |
| 主对话运行条 | 在 `conversation.input.dock`（输入框上方）显示常驻 Swarm 运行条：阶段、运行/预审/排队/完成计数、最新一条活动、进度条、耗时与需关注数量；点击进入指挥中心。完成后切换为完成态，可直接看输出或关闭；不写入会话日志。 |
| 状态面板 | 常驻侧边抽屉，约 560px 宽；运行 tab 是 Mission Control：阶段 Hero、需关注置顶、运行控制、正在运行的 Agent 卡片、活动流、Plan/Walkthrough 交付物、筛选后的 Agent 任务板与可展开的系统健康。另含方案、输出、历史、偏好和调试日志；面板通过 body portal 渲染，并提供“收起”按钮与 Esc 关闭。 |
| 真实并发压测 | 侧边栏（运行空态或偏好 tab）提供真实 64 并发压力测试入口：跳过评估直接载入 72 个独立微任务、初始并发 64，用真实原生子代理运行；默认关闭 XQC 预审；启动前有 token 费用确认。要求原生并行上限与空闲容量都 ≥64。 |
| 会话独立与后台续跑 | 每个对话的 Swarm 状态、待确认项与历史独立保存在 Host 侧该对话记录中；切换/新建对话不会终止运行或清空历史，旧对话的 Swarm 在后台继续跑，切回时通过新的 SSE 连接恢复实时进度与历史。不同会话互不串联。 |
| 稳定性 | 堆内存双阈值（连续采样命中）、事件循环延迟、错误窗口；虚拟列表；流式缓存上限；worker 结果截断；致命错误状态快照。 |

## 2. 工作原理

### 2.1 入口与识别

- Host 插件入口 `index.js` 注入 `agents`、`subagents`、`llm`、`tools`、`systemPrompt`、`webServer`。
- 仅对 **根对话 Agent** 注入系统提示词段落并监听其模型流；worker 子代理会话（`origin: subagent`）不参与自动识别。
- 检测只发生在流式文本增量上，不扫描推理块或工具输出。固定标记由 `lib/constants.js` 的 `SWARM_MARKER` 定义。
- 自动识别总开关关闭后不再注入识别指令，并清除所有待确认弹窗；手动按钮仍可用。
- 手动按钮不依赖第二个任务输入框：它通过 `conversation.input.left` 的 session 标准属性读取主输入框草稿（`useInput`），调用 Host 的 `prepare` action 创建待确认任务；草稿不会发送给主代理，确认启动后会通过 `inputActions.setDraft('')` 清空。主输入框为空时按钮打开面板，面板内可用“用最近一条用户消息唤起”（由 Host 读取最近人类消息）手动兜底。

### 2.2 Worker 是 DSH 原生子代理

每个 worker 通过 `ctx.subagents.startActivation()` 以 `delivery: 'caller'` 启动，使用 root Agent 作为 parent，受 DSH 的模型继承、preset、权限、sandbox、原生并发容量和深度限制约束。插件不会直接调用模型来模拟 worker。

评估、XQC 预审和最终汇总是插件自有的三个模型阶段（直连 `ctx.llm`），它们不是受调度子代理，也不占用 worker slot 或原生子代理 activation 名额。worker 原始结果在插件自有字段中原样保留（仅受缓存长度限制）。

> 子代理使用 root Agent 当前的 provider/model/reasoning effort 继承规则。插件的评估/预审/汇总调用读取 root Agent 当前路由；若当前对话没有可用路由，评估会降级、预审会关闭、汇总会回退本地汇总。

系统提示词把 Swarm IT 定位为**可选的、按档位选择的并行调度层**，而不是替代 DSH 原生协作入口：一两个聚焦委托优先用 `subagent`/`subagent_fork`；需要共享任务板时用 Agent Teams；用户明确要求自定义工作流或大规模脚本编排时用 `workflow`。主代理不应在同一个任务上同时发起 Swarm IT 和原生委派；只有判断 Swarm IT 更适合多路扇出时，才在正常回答末尾输出确认标记。

### 2.3 硬上限与原生容量

- 档位 `cap` (8/16/24/64) 是调度器所有路径都必须遵守的瞬时活跃 worker 上限；`targetConcurrency`、评估推荐值、伸缩逻辑、抢占都受它约束。
- 实际生效上限还受 DSH 原生 `maxActiveSubagents` 限制：`effectiveCap = min(tier.cap, nativeLimit)`。运行中如果原生容量变化，调度器会实时收紧。
- 原生并发检查为“先同步预留 slot、再异步启动”；每次派发前检查 `capacityOf(root)`，容量不足时任务回队列并短延时重试，不造成 slot 负值或重复发放。
- **为了达到 16/24/64**，当前 DSH 的 Subagent 并行上限必须至少为对应值。可在 **Plugins → Subagent → Subagent parallelism limit** 设置（本插件的 bundle patch 已尝试将 `maxActiveSubagents` 设为 64 并保留 `maxDepth: 1`，但用户/更高优先级 profile patch 会整体覆盖该行 config；以实际值为准）。
- 插件不会通过自定义 provider 或绕过容量来突破原生上限。
- 这个 64 上限属于**整棵子代理树**，原生 `subagent`、Agent Teams 成员与 Swarm worker 共用。调度器每轮用 `capacityOf(root)` 读取已被其他成员占用的 slot，因此其他原生子代理会真实挤占 Swarm 的并发，而不是被忽略；如果它们释放较慢，Swarm 会等待并在下一轮补发。

### 2.4 评估、评分和方案编辑

评估输出严格校验为恰好 3 个候选方案：

- `conservative`（保守粗拆分）
- `balanced`（均衡拆分）
- `fine`（偏细拆分）

每个候选必须包含非空任务列表；预估 token、依赖说明、建议初始并发、边界清晰度与汇总风险值缺失时使用本地默认值。子任务依赖以下标表示并被转成稳定 ID；任何环、未知/越界/自身依赖下标、空方案、超量方案、错误 JSON 都会使评估降级。

评分在本地完成，不信任模型自评分：

- **成本分**：基于本地估算的重复 worker 提示词/上下文开销，最省成本的候选得 100 分，其他候选按 `minCost / cost` 归一。
- **并行收益分**：由 DAG 的最大同时可运行宽度、候选集中的最大方案规模（不超过生效档位上限）和独立任务比例计算。分母不再直接使用档位上限：当任务只有 12 个自然工作单元而 XQC 上限为 64 时，12 任务的方案仍能得到满并行分，不会因为“没填满 64”而被成本分压成保守方案。
- **风险分**：由 `boundaryClarity`、`mergeRisk` 和依赖边密度计算。
- 默认权重：成本 0.30、并行收益 0.40、风险 0.30；XQC：0.15 / 0.45 / 0.40。风险仍然可以否决明显碎片化的方案。
- 并列时偏好 `balanced`；XQC 不再额外强推偏细方案。

评估失败/超时/报错时：

- 不终止运行；
- 使用单个“原始任务直接执行”的降级方案；
- 初始并发按单个原始任务计算（实际为 1，不再虚报为档位上限）；
- 面板显示 `eval-degraded` 告警，禁用候选切换，但继续允许手动编辑子任务。

选择方案后，初始并发的计算口径是：`min(生效上限, 实际任务数, 档位首轮上限, max(档位起始下限, 方案 DAG 宽度, 模型建议))`；档位首轮上限目前为 Eco 8 / Balance 16 / Turbo 24 / XQC 32。模型建议偏低不会再把宽方案压在 2～4 个 worker；模型建议偏高也受实际任务数、首轮上限与生效上限约束。该值只是起点，运行时调度器仍持续动态调整。

### 2.5 动态并发与伸缩

每档有不同的指标采样节奏（Eco 1500ms、Balance 1000ms、Turbo 750ms、XQC 250ms）。档位起始下限为 Eco 4 / Balance 8 / Turbo 12 / XQC 16；如果方案本身更宽（例如 24 个可同时开始的子任务），初始目标会直接取 24（不超过生效上限）。XQC 另有首轮上限 32：64 任务的 fine 方案会先起 32 个 worker，再随健康采样快速爬到 64，避免首个 tick 同时冷启动 64 路模型调用带来的限流/内存尖峰。所有档位都有相同安全底线阈值：

| 指标 | soft（停止扩张） | warning（告警/冻结） | critical（紧急） |
| --- | --- | --- | --- |
| 堆内存 / V8 heap limit | 0.68 | 0.78 | 0.90 |
| 事件循环 P99 | 40ms | 80ms | 250ms |

内存与事件循环阈值必须 **连续 2 次采样**命中才从告警升级为告警/紧急；单次尖峰最多触发 caution。

策略优先级：

1. 健康、未完成任务数（活跃 + 排队）大于当前目标且目标未触顶：按剩余空间约 25% 放大（`max(1, ceil((cap - target) * 0.25))`），并夹取到当前未完成任务数，直到生效上限。例如 Balance 8→10→12→13→14→15→16（约 6 秒），XQC 32→40→46→51→55→58→60→61→62→63→64（约 2.5 秒）。只有当前自然并发不足时才需要这段爬坡，宽方案会在首轮直接接近或达到上限；
2. 轻度压力或错误窗口有零星错误：不扩张；目标保持当前活跃值；
3. 告警/持续 429：冻结新派发，目标 -1；紧急时 -2，并暂停流式详情；
4. 连续健康采样（普通档 2 次、XQC 1 次）后解除冻结，目标按剩余空间约 12.5% 回升（至少 +1，且不低于当前活跃 +1），不会像旧版那样每轮固定 +1。

正常、健康状态下，只要有排队任务且目标为 0，调度器会把目标抬到至少 1；但熔断 open、预算闸触发、内存/事件循环告警/紧急、或所有任务在等未完成依赖时，会按安全策略停止新派发。

### 2.6 任务异常、重试与休眠

- 请求超时：每个 worker 有启动超时和整体执行超时，swarm 有整体全局超时；超时 worker 的 signal 被 abort，activation 被 dispose。
- 429 / 连接超时：DSH 原生 `llm-retry` 已在每个 worker 的模型步内按 provider 策略重试（DeepSeek 默认最多 5 次，带退避）；插件只在整次 worker 仍失败后做最多 **1** 次整 worker 兜底重试（梯度冷却初始 2s、抖动 ±20%、封顶 60s），避免“原生 5 次 × 插件 4 次 = 24 次”的重复放大。把 `retry.rateMaxRetries` 调高会重新叠加这层整任务重试，应按 provider 的实际重试策略谨慎设置。
- 空结果、格式/语义无效、截断、拒绝或普通错误：最多重试 1 次。
- 401/403/认证/权限错误：立即失败。
- 用户取消、全局超时、熔断探测/关闭过程：不重试。
- 休眠冷却中的任务不占用 slot；队列、休眠、运行、预审分开统计。
- 侧边面板可以单独唤醒休眠任务、取消排队/休眠/运行/预审任务、重跑失败任务，不需要重启整个 Swarm（运行中或已完成状态下安全重跑；已完成状态重跑会重新生成汇总）。
- 重试耗尽进入 failed；预算闸触发后不再对失败任务重试。
- 任务失败/取消后，依赖它的未开始任务会被标为失败或取消（无法获得有效前置结果），不会盲目执行。

### 2.7 全局熔断

- 滑动窗口默认 60s，窗口内至少 8 次 worker 结果且错误率 ≥ 50% 时打开熔断。
- 打开后：不派发新任务，不再执行自动重试；在途 worker 可完成并计入结果。休眠池中的重试被摘除定时器，标记“熔断等待恢复”。
- 打开持续 30s 后进入 half-open；之后只允许 1 个探测任务。探测成功关闭熔断并清空错误窗口；探测失败按 2 倍冷却时间重新打开（最大 300s）。
- open 期间普通任务完成不会错误关闭熔断；只有 half-open 探测成功才关闭。
- 熔断与预算闸互相独立：两者任一阻断都会停止新派发；只有预算闸触发后会直接取消等待项并在在途任务结束后汇总，熔断则等待半开探测恢复。

### 2.8 XQC 中间校验 Agent

- 仅当 `mode === 'xqc'` 且用户开关开启且未因异常关闭时启用。其它档位永远不调用预审。
- 每个 worker 成功完成后，worker slot 立即释放；任务进入 `validating`，由预审层调用返回标注后再完成。
- 预审提示词只接收截断的 worker 结果、当前子任务、总体任务和其他已完成结果的简要摘要；模型返回 JSON 被严格校验（`offTopic`、`hallucinationRisk`、`formatOk` 等）。
- 预审结果只作为 `validation` 附加字段；`result` 永不改写、裁剪或替换。
- 用户可在确认弹窗启动前切换开关（会被记住），也可在运行中的 XQC 状态卡打开/关闭。关闭时在途预审被中止、对应任务按无标注完成；重新打开时对当前已完成的未预审任务补做预审。预算闸触发后不会再发起新的预审；在途预审允许完成。
- 预审调用超时、错误或返回无效 JSON：自动关闭中间层，记录告警，所有在途预审任务无标注完成，运行继续。用户可手动重新开启。
- 预审并发有独立限制（默认 8），不占 worker slot，但 token 计入 `validator` 分项。
- XQC 合并关闭预审时不会调用预审 LLM；worker 结果直接参与汇总。

### 2.9 预算、超时与 Token

Token 分项：`eval`、`worker`、`validator`、`summary`、`total`。worker token 通过对原生子会话的 `llm/stream` 观测获取，包含失败重试和部分输出；直接 LLM 阶段在流消费时记账。

- **预算闸**：在评估/worker/预审阶段只要总消耗触达上限，就停止派发并取消所有排队/休眠任务，同时阻止新的预审启动；在途 worker 与已开始的预审允许完成，随后汇总。汇总本身不被预算闸中断，因此最终总消耗可能略超上限。
- 预算可在确认弹窗中启动前设置，也可在运行中/完成后通过状态卡内联修改或清空。运行中提高/清空预算（使当前总消耗低于新上限）会解除预算闸，之后可重跑被预算闸停止的任务；已进入汇总或已完成后提高预算，则需在完成态重跑失败任务时触发解除。
- 预算闸触发时仍可取消运行中/预审中的子任务（取消不会新增派发）；取消预审会保留已完成 worker 的原始结果并标记为失败。
- 超时与输出预算默认值：评估 120s / 16,000 tokens（XQC 三套方案最多 16+32+64=112 个子任务，旧版 6,000 tokens 会在 JSON 中途截断并静默降级为单任务）、启动 60s、单个 worker 300s、预审 45s、汇总 120s、整体 1800s。任何单任务超时都不会挂住 slot；全局超时把剩余任务标为失败并生成确定性本地汇总，不再调用模型。
- 预估 token 是本地启发式参考值（Cordis 弹窗、XQC 卡片），并由面板展示方案预估 vs 实际消耗；实际以 provider 上报为准。

### 2.10 会话独立、后台续跑、停止与降级

- 切换对话/新建对话：客户端只是关闭旧会话的 SSE、打开新会话的 SSE；不再发送任何清空指令。原对话的 Swarm 在 Host 侧继续运行——没有订阅者时 `notify()` 不再调度序列化、`emitStream()` 直接丢弃流事件，调度器、评估、预审、重试与汇总照常推进。该对话的当前运行、待确认项与历史都留在自己的 `sessions` 记录中，切回时由新 SSE 的初始快照整体恢复。
- 兼容旧客户端：`leave` action 仍会被接受，但已改为无副作用的「观察者离开」确认（返回 `{ cleared: false, background: true }`），不会终止或清理任何状态。
- 打开其他主面板（Plugins / Settings 等）依旧不会终止当前运行：仅隐藏面板并保留会话、SSE 与运行。
- 真正的终止时机：紧急停止；该对话的 root Agent 被 dispose（例如会话归档、宿主关闭）时，若还有活跃运行会被取消并归档历史，历史与最后一次状态仍保留在内存记录中；插件卸载或 Host 进程结束会终止所有运行并清空内存状态。Swarm 状态、历史与 `pending` 都只存在 Host 进程内存里，不随 DSH 会话日志持久化。
- 紧急停止按钮：确认后立即终止活跃 worker、取消激活、清空队列/休眠池、释放 slot，不生成最终汇总，状态为 cancelled。
- 调度、伸缩、状态更新、评估、预审、汇总的每块核心逻辑都有 try/catch；调度周期内部异常会回退为静态保守并发（默认 4），继续派发队列，同时记录告警。
- 致命错误使用 `manager.reportFatal` 保存简易状态快照到诊断目录：只含状态、告警、任务元数据、截断的 300 字符任务预览与调试日志的级别/消息（不含调试 detail、评估/预审原始输出、凭据、请求头或完整 worker 文本）。调试日志本身仍可能包含评估/预审模型输出，请自行控制 `debug` 开关。

### 2.11 进度查询

`swarm_it_status` 是插件唯一向模型暴露的工具，只读：

- `action: "progress"`：返回状态、计数、Swarm 自身口径的当前/目标/生效上限、token 分项、预算、告警（含熔断告警文本）、已完成子任务简要结果、最终汇总（如存在）、预审状态。它不返回完整熔断器快照，也不包含兄弟原生子代理/Team 成员占用；原生整树占用请用 `list_agents` 或原生界面查看。
- `action: "task_result", taskId`：返回指定子任务的详细结果与预审摘要。
- 同一会话、同一 action/taskId 在 2 秒内返回缓存并标记 `debounced`；不重新读取调度状态，更不会改变调度、队列或开关。
- 主代理的系统提示词要求：用户询问进度/结果时调用该工具；不要用自然语言修改拆分方案、并发策略、预算或 XQC 中间层；这些只能通过用户界面操作（确认弹窗中的启动选项或侧边面板）。
- 若当前会话没有 Swarm 记录，返回 `active:false, status:"idle"`，主代理可按普通对话回答。

## 3. UI 侧边面板

客户端是单文件 `client.js`，不使用 JSX、不导入任何 DSH Client 包，只用 `react` 和 Host 的 `--dsw-alias-*` 主题变量。运行时信息架构参考 Antigravity 的 Overview / “需要你处理的置顶” / 按时间顺序的 Agent 验证流 / Artifacts 逻辑，但不复制其品牌、配色或素材；亮色与暗色都跟随 DSH 主题。

### 3.1 常驻入口与弹窗

- **conversation.input.left** slot 注册 `id: swarm-it`, `order: 25` 的常驻按钮。行为按当前状态区分：
  - 有主输入框草稿且当前空闲：打开面板并直接弹出档位确认，草稿不会发给主代理；
  - 当前有活跃运行或待确认：打开/收起面板；
  - 无草稿且空闲：打开/收起面板；面板空态提供“用最近一条用户消息唤起”。
- **conversation.input.dock** slot 注册 `id: swarm-it.live`, `order: 12` 的主对话运行条（在 todo/goal 之后、queue 之前）。仅在当前会话有 Swarm 运行记录且未处于待确认时显示；后台续跑期间也持续更新。点击主体或“打开指挥中心”进入运行 tab；“查看输出”进入输出 tab；完成/失败/取消后的完成态可点 × 关闭，下一次运行或同一运行重跑会自动恢复。
- **shell.overlay** slot 注册 `id: swarm-it.overlay`, `order: 40` 的浮层，承载：
  - 档位确认窗口（Eco/Balance/Turbo/XQC 四个档位卡 + 取消按钮，附 XQC 校验开关、汇总模式和可选预算）；
  - 侧边抽屉；
  - 全局错误 toast。
- 抽屉/弹窗通过 `useDocumentPortal` 挂到 `document.body`，并遵循 DSH 的 `--dsh-frame-overlay-top` / `--dsh-frame-chrome-top` 安全边距，避免被窗口顶栏或窄屏侧栏遮挡；fallback 为 overlay slot 内渲染。
- 客户端注入 `layout` 服务并订阅 `panelInfo`：进入 Plugins/Settings 等非对话主面板时只关闭面板、保留运行与 SSE；切换/新建对话时仅切换所订阅的会话（关闭旧 SSE、打开新 SSE），原对话的 Swarm 在后台继续运行，历史保留。收起面板本身不会终止运行。
- 抽屉顶部有带文字的 **收起** 按钮；Esc 在无确认弹窗时也可收起；桌面端面板不会被标题栏遮挡。弹窗打开时优先聚焦上次档位（无偏好时为 Balance 推荐档位）。
- 弹窗显示任务摘要、各档位上限与说明、粗略 token 预估、XQC 高成本警示、XQC 中间校验开关、汇总模式和可选预算；默认焦点落在上次档位。支持 Escape 取消、Tab 焦点循环、关闭后恢复焦点；提交中会禁用档位卡与取消按钮，防止重复发送。
- 选择档位后立即通过 SSE 进入面板；取消后不启动任何子代理。提交成功后客户端会立即清理本地 pending 并显示面板（SSE 仍作为对账来源）。

### 3.2 侧边抽屉 tabs

1. **运行（Mission Control）**：按“现在需要看什么”排序——顶部 Hero 显示阶段、档位/预审/总结模式、任务摘要、活跃/目标、已完成、tokens、已运行时长以及进度/紧急停止；“需要关注”置顶列出运行告警与失败任务（可直接查看/重跑）；随后是可展开的运行控制（档位、预审、总结模式、预算、并发/峰值/熔断），折叠状态只显示一行摘要；“正在运行”用 2 列 Agent 卡片显示运行/预审/休眠重试任务、耗时、当前 stream 摘要与 tokens，点击聚焦；“活动流”按最新在上展示评估、方案选定、Agent 启停/重试/完成/失败、预审、告警、汇总与运行结束，可展开全部并可点击事件跳到任务；“交付物”卡一键打开 Plan 或 Output；下面是带 `全部/进行中/等待/已完成/异常` 筛选的虚拟化 Agent 任务板、任务详情，以及可折叠的系统健康。预算闸/熔断/预审异常会自动展开相关控制；无运行时显示唤起引导与真实 64 并发压测入口。
2. **方案**：3 套候选方案及各自成本/并行收益/风险/总分条、预估 token、任务数、建议初始并发、依赖说明；选中理由；切换候选（运行中需确认，切换会取消当前 worker 并以新候选重建任务）；选中方案的任务列表；新增/编辑/删除子任务（运行中/预审中/已完成任务禁用编辑）；编辑后本地重算分数。对应 Antigravity 的 Implementation Plan。
3. **输出（Output）**：对应 Antigravity 的 Walkthrough / 交付物视图。最终汇总以轻量 Markdown 渲染（安全生成 React 节点，不注入 HTML）并保留复制；下方是已完成 Agent 结果列表与完整结果/预审详情；运行中会显示“总结尚未生成”并先展示已完成结果。无汇总时明确说明原因。
4. **历史**：本会话已结束 Swarm 的档位、最终状态、最高瞬时并发、总 token、失败子任务、XQC 中间层是否启用、结束时间、上次汇总摘要。
5. **偏好**：自动识别询问总开关、弹窗默认档位、XQC 中间校验默认值、默认汇总模式、调试日志开关、DSH 原生子代理上限读取值、真实 64 并发压测入口、调试日志查看/复制；并说明偏好/开关的保存位置与 Host 同步范围。

### 3.3 任务列表、虚拟化与详情

- 任务列表使用自实现固定行高虚拟列表：只渲染可视区和少量 overscan 行，XQC 大量任务时 DOM 数量不随任务总数线性增长。
- 任务板上方有 `全部 / 进行中 / 等待 / 已完成 / 异常` 筛选；运行 tab 的“正在运行”卡片只展示前 4 个活跃 Agent（当前聚焦的 Agent 即使排在后面也会保留），超出时“查看全部”会切到进行中筛选并滚动到任务板。活动流默认显示最新 6 条，可展开全部；点击带任务的流事件会聚焦该 Agent。
- 主对话运行条与抽屉共享同一 SSE 状态，不额外轮询 Host；运行条本身只显示摘要，详细 stream 仍在 Agent 卡片/详情中节流展示。它不修改 DSH 会话日志，因此不会在聊天记录里留下重复消息。
- 列表可通过 Tab 聚焦，用 ↑/↓、Home/End、PageUp/PageDown 在虚拟化任务间移动并自动滚动；行内重跑按钮不会触发行选择键处理。
- 每行标准化显示排队中/运行中/预审中/休眠冷却（倒计时 + 原因 + 熔断 paused）/已完成/失败（原因 + 重跑）。
- 点击任务打开详情；详情面板本身可折叠（关闭按钮/再次点击已选任务）：
  - 运行中：仅 Turbo/XQC 显示节流后的思考过程和输出流，Eco/Balance 明确提示不推送中间推理；事件循环压力暂停流式时显示提示；超缓存上限截断并提示。
  - 完成/预审中：加载 worker 完整结果（受 `maxResultChars` 上限），超限提示完整内容保留在 DSH 子代理会话日志。
  - XQC：显示中间校验标注卡片（跑题、幻觉风险、格式、冲突提示、说明、置信度），标注只读，不改动原始结果。
- 流式推送在 Host 端按档位最小间隔合并，并在事件循环告警时暂停；客户端再做 60ms 批量合并，避免回调风暴。

### 3.4 防炸与偏好

- 每个 worker 的流式缓存上限 `streamDetailMaxChars`（默认 8000 字符）。
- 单个结果保存上限 `maxResultChars`（默认 30000 字符）。
- 所有 SSE 状态更新由 Host 60ms 去抖、指标广播 1s 节流；客户端快照/流事件分别 60ms 合并。
- 偏好（档位、XQC 默认、汇总模式、debug 开关、自动识别开关）保存在浏览器 `localStorage` 键 `swarmIt.prefs.v1`。其中自动识别与 debug 开关会同步到 Host 运行时（debug 也可在插件 config 中设置，使其在无浏览器连接时也生效）。
- 状态帧水合后自动识别与 debug 只会同步一次；同步失败会在下一次状态帧重试，避免覆盖用户刚改的选择。

## 4. 安装：本地目录加载

从 GitHub 获取代码：

```bash
git clone https://github.com/christinezh00/swarm-it.git
```

### 4.1 通过 DSH Web UI 安装（推荐）

1. 确认插件目录在本机，例如克隆到 `D:\src\swarm-it`，且其中包含 `package.json`、`cordis.patch.yml`、`index.js`、`client.js`。其他操作系统同理，使用本机绝对路径。
2. 打开 DSH Desktop / Web GUI，在左侧进入 **Plugins**。
3. 点击 **Add plugin**（或下拉箭头里的 **Install a third-party plugin**）。
4. 在包名字段中输入本地目录的绝对路径，例如 `D:\src\swarm-it`，提交安装。无需 npm 发布，无需联网下载额外依赖。
5. 安装完成后确认 **Swarm IT** 条目出现并启用；插件列表中的行 id 应为 `swarm-it`，Host 为 active，Client 槽位已注册。
6. 建议新开一个会话（或刷新当前 Web 页面），使 Host 系统提示词、工具与客户端模块重新组合。刷新后聊天输入框左侧应看到 **Swarm IT** 按钮。
7. 打开一次面板；若当前档位选中框没有显示在旧页面，请刷新页面或新开会话。

### 4.2 通过 plugin_manager 安装（Agent / 自动化）

在 DSH Agent 会话中调用：

```json
{ "action": "install_bundle", "target": "D:\\path\\to\\swarm-it" }
```

返回 `application: "applied"` 表示 Host 已应用。随后确认 `/swarm-it/stream` 与 `/swarm-it/action` 注册成功、`swarm_it_status` 工具出现、composer 与 overlay 槽位多出 `swarm-it` / `swarm-it.overlay`。

本项目在 DSH `0.3.0-rc.3` 的 desktop profile 中完成过本地安装与 Host/工具/槽位验证；其他环境请按上述步骤安装。

### 4.3 原生并行上限的重要说明

插件 bundle patch 会尝试设置：

```yaml
- id: subagent
  name: '@deepseek-ai/dsh-subagent'
  config:
    maxDepth: 1
    maxActiveSubagents: 64
```

但 DSH 的 patch 语义是 **整行 config 替换**：如果 profile 的 `cordis.patch.yml` 或更高优先级层也对 `subagent` 行写了 config（例如只写了 `maxDepth: 1`），它会完全覆盖本插件的设置。此时 `maxActiveSubagents` 回到该层/默认值（默认 8），插件会遵守它并把 Balance/Turbo/XQC 的实际并发收紧到该值。

当前 desktop profile 的用户 patch 没有覆盖 `subagent` 行，因此由本插件 bundle patch 提供 `maxDepth: 1` 与 `maxActiveSubagents: 64`（以 DSH 实际加载为准），四档标称上限均可达到；后续如果在 Settings 中改动，请确认这两个字段仍同时存在。worker 启动时还会显式传 `maxDepth: 1`，保证扁平 fan-out。

达到标称上限所需的 DSH 设置：

| 档位 | 标称上限 | 所需 `maxActiveSubagents` 至少 |
| --- | ---: | ---: |
| Eco | 8 | 8 |
| Balance | 16 | 16 |
| Turbo | 24 | 24 |
| XQC | 64 | 64 |

调整方法：**Plugins → Subagent → Subagent parallelism limit**，设为 64 并保存。若你通过 profile patch 管理 `subagent` 行，请同时保留 `maxDepth` 原值（例如 `maxDepth: 1` 与 `maxActiveSubagents: 64` 一起写），因为整行替换不会自动合并。插件面板和弹窗都会显示当前读取到的原生上限与收紧告警。

### 4.4 卸载

在 **Plugins** 中移除 **Swarm IT**，或在 Agent 中调用 `plugin_manager` 的 `remove_bundle`，目标为 `@local/swarm-it`。移除后 bundle patch 的 `subagent` 覆盖也随之撤销，是否保留 `maxActiveSubagents` 取决于你的 profile patch 或设置。插件不会保留或导出 API Key。

## 5. 使用说明

### 5.1 自动弹窗路径

1. **Swarm IT 默认自动识别开启**。主代理判断当前用户任务是大中型、并行收益明显的任务时，在回复末尾输出固定确认标记。
2. 插件捕获标记，弹出档位窗口，显示预估 token、档位上限、XQC 校验开关、汇总模式、可选预算和 XQC 高成本警示。
3. 选择档位后，swarm 进入评估阶段；面板打开并展示进度。
4. 选择“取消”后弹窗关闭，不创建任何子代理；继续普通单代理回答。
5. 关闭自动识别总开关（面板偏好或 config）后，主代理不再收到输出标记的指令；只能通过按钮手动启动。

自动识别依赖主代理遵循系统提示词。若模型判断任务不适合，不应输出标记；插件不会在普通聊天中自动启动 swarm。

### 5.2 从主对话手动唤起

1. 在主聊天输入框输入任务文本（**先不要发送**）。这段草稿是唯一任务来源；侧边面板没有第二份任务输入框。
2. 点击输入框左侧的 **Swarm IT** 按钮。插件会读取主输入框草稿、打开侧边面板并弹出档位确认；草稿不会发送给主代理。
3. 选择 Eco / Balance / Turbo / XQC；可在弹窗中调整 XQC 中间校验、汇总模式与可选预算。
4. 选择档位后进入评估与调度，草稿自动清空；取消则保留草稿且不启动子代理。
5. 如果主输入框为空，点按钮只会打开面板：可点击面板空态的 **用最近一条用户消息唤起**，由 Host 读取当前对话最近一条人类消息并弹出确认；或回到输入框写草稿后再点按钮。
6. 主代理已经输出固定确认标记时，走 5.1 的自动弹窗路径；两条路径共用同一套档位确认和运行控制。

> 主对话自动识别依赖主代理遵循系统提示词；如果它漏判，使用上述主输入框草稿 + Swarm IT 按钮即可强制触发，不需要另写一份任务。

### 5.3 运行中查看与修改

- 运行中在对话里直接问“进度怎么样”“第 3 个任务结果是什么”等，主代理可调用 `swarm_it_status` 返回结构化摘要/单个子任务结果，不会中断调度。
- 修改方案、切换候选、增删子任务、切换档位/并发上限、切换 XQC 预审、切换汇总模式、改预算等，必须通过面板（自然语言对话不会修改 Swarm）。启动前这些选项可在确认弹窗设置；运行中在“运行控制”折叠区/方案 tab 修改。
- 侧边面板中的“运行”tab 可查看当前活跃并发、目标/生效上限、排队/休眠/失败、token 分项、预算、指标与熔断器；“系统健康”折叠区显示内存/事件循环/错误窗口，预算闸/熔断/预审异常会自动展开运行控制。
- XQC 模式预审只做标注；关闭后不再新增预审调用，worker 结果直接进入汇总。

### 5.4 运行结束

- 所有任务终结后进入汇总；严格模式不补写失败项，补偿模式只能以明确标注的补偿推断补齐。
- 最终汇总显示在面板的“最终汇总”独立区域；worker 流式碎片不会混入该区域。
- 主代理聊天中不会自动插入最终汇总消息（避免额外主代理 token 消耗与隐藏副作用）；用户可继续在对话中让主代理通过只读工具查看结果。若你希望在聊天中看到主代理的最终答复，可在完成后向主代理提问，主代理会调用 `swarm_it_status` 获取汇总。
- 已完成的运行会写入本会话历史；新开 Swarm 会替换面板中的当前运行，历史在本会话内一直保留（Host 进程存活期间）。
- 切换/新建对话不会终止当前 Swarm，也不会清空历史：它留在原对话后台继续运行，切回该对话即可看到实时进度和结果。收起面板本身不会终止运行。

### 5.5 真实 64 并发压力测试（会消耗 token）

这是内置的**真实原生子代理压测**，不是 mock 自测。它用来验证当前 DSH 配置下，XQC 档位确实能同时跑满 64 个原生子代理，并让整个过程直接显示在侧边栏里。默认不经过评估模型，也不做 XQC 中间预审，因此运行路径确定、模型调用量有明确上界（仍会真实调用模型）。

**前置条件**

- DSH 原生子代理并行上限至少为 64。开发机 desktop profile 由插件 bundle patch 提供 `maxDepth: 1`、`maxActiveSubagents: 64`。
- 启动前有足够的空闲原生子代理名额（压测入口会检查 `limit` 和 `running`；不足时会拒绝并提示）。
- 没有正在运行或待确认的 Swarm。

**启动步骤**

1. 刷新 DSH Web 页面，打开 Swarm IT 侧边面板。
2. 在 **运行** tab 的空态，或任意状态下的 **偏好** tab，找到“真实 64 并发压力测试”卡片。
3. 点击“启动真实 64 并发压测（72 任务）”，在浏览器确认框中确认。确认框会明确说明：将启动 72 个真实原生子代理，初始 64 并发，每个都会调用真实模型并消耗 token；XQC 中间校验默认关闭。
4. 确认后侧边栏自动切到 **运行** tab。运行期间应能看到：
   - 当前活跃并发 `64` / 目标 `64` / 实际上限 `64`；
   - “真实压测”标记与“真实 64 并发压力测试”告警；
   - 任务列表共 72 个 `STRESS-01` … `STRESS-72` 微任务，其中 64 个并发运行、8 个排队；
   - “最高瞬时并发”达到 `64`；结束后 **历史** tab 同样记录峰值 `64`。

**行为说明**

- 压测计划是合成的：跳过拆分评估，直接生成 72 个彼此独立的“只回复一行确认”微任务，使用 XQC 档位（硬上限 64），初始并发固定为 64。Worker 仍通过正常的 `ctx.subagents.startActivation()` 启动，是真正的原生子代理；调度、重试、预算、熔断、汇总等逻辑也与普通运行一致。
- 选 72 个任务而不是 64 个，是为了同时验证“上限 64”与“排队 8 个”：如果全部 64 个任务同时跑完而没有排队，就无法发现调度器越过 64 上限的问题。
- 默认关闭 XQC 中间校验，避免额外 72 次预审模型调用；运行中可在状态卡手动打开。最终仍会执行 1 次汇总模型调用。
- 真实模型可能遇到 429/超时；届时任务会进入休眠/重试，属于提供商限流，不代表调度器没有尝试 64 并发。可等待重试、降低并发或稍后再压测。
- 这是压测专用路径，绕过评估器；普通任务仍按 3 套候选方案和评分结果决定初始并发，并动态升降，不保证每次普通任务都从 64 开始。

## 6. 配置

### 6.1 插件行 config

本插件不导出 Config schema（为了保持零外部依赖可直接本地加载），`apply` 启动时用 `lib/config.js` 对所有字段做边界校验与默认填充。可在 profile 的 `cordis.patch.yml` 中覆盖 `swarm-it` 行：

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

DSH 的 config 替换也是整行覆盖：你只需写想改的字段，未写字段使用插件默认值。`subagent` 的配置是另一行，见 4.3。

### 6.2 配置项

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `autoSuggest` | `true` | 自动识别并向用户询问；关闭后仅手动按钮可触发。面板开关会同步到 Host 运行时。 |
| `defaultTier` | `balance` | 没有用户偏好时弹窗预选的档位。 |
| `defaultXqcValidator` | `true` | XQC 中间校验 Agent 的默认开关（仅在 XQC 生效）；确认弹窗与面板可改。 |
| `defaultSummaryMode` | `strict` | 确认弹窗未指定时使用的汇总模式：`strict` 或 `compensating`。 |
| `provider` | `spawn` | 使用的 DSH 原生子代理 provider 名；仅支持独立启动、可指定本地 `childId` 的 in-process spawn 型 provider。`fork` 会继承主对话，与独立 worker 提示词及 token 记账不兼容，启动时会被拒绝；ACP/Codex 等外部后端不支持本插件的流式观测。 |
| `debug` | `false` | 详细日志与面板调试日志开关；面板开关即时同步。 |
| `maxTaskChars` | `100000` | 单次任务最大字符数；worker 与拆分评估都按此上限读取任务。汇总阶段为保护上下文会将任务文本截到 12,000 字符。 |
| `maxSubtasks` | `128` | 单个候选方案最大子任务数（评估结果超过则降级）。 |
| `historyLimit` | `20` | 会话内历史记录保留条数。 |
| `maxResultChars` | `30000` | 单个子任务 UI 结果缓存上限；完整原结果仍在 DSH 子会话日志。 |
| `maxSubtaskChars` | `4000` | 子任务说明最大字符数。 |
| `streamDetailMaxChars` | `8000` | 单个 worker 流式详情转发总字符上限。 |
| `maxSummaryInputChars` | `60000` | 汇总提示词输入预算参考（按结果数分配截断，含 700 字符/结果下限）；它是软预算而非严格硬上限，任务很多时实际提示词可能超出该值。 |
| `maxValidationResultChars` | `12000` | 预审输入中 worker 结果最大字符数。 |
| `maxValidationDigestChars` | `6000` | 预审中其他已完成结果摘要总字符预算。 |
| `debugLogLimit` | `160` | 内存调试日志环形缓冲上限。 |
| `workerTimeoutMs` | `300000` | 单个 worker 执行超时。 |
| `startupTimeoutMs` | `60000` | 单个 worker 启动/发布超时。 |
| `evalTimeoutMs` | `120000` | 拆分评估超时（超时即降级）。 |
| `validatorTimeoutMs` | `45000` | 单次 XQC 预审调用超时（异常会自动关闭中间层）。 |
| `summaryTimeoutMs` | `120000` | 汇总调用超时。 |
| `globalTimeoutMs` | `1800000` | 整个 Swarm 全局超时。 |
| `evalMaxTokens` / `validatorMaxTokens` / `summaryMaxTokens` | `16000` / `2000` / `6000` | 三个插件自有模型阶段的输出上限；评估需要容纳 XQC 三套方案最多 112 个子任务的 JSON。 |
| `memorySoftRatio` / `memoryWarnRatio` / `memoryCriticalRatio` | `0.68` / `0.78` / `0.90` | 堆内存 soft / warning / critical 阈值（相对 V8 heap limit）。 |
| `eventLoopSoftMs` / `eventLoopWarnMs` / `eventLoopCriticalMs` | `40` / `80` / `250` | 事件循环 P99 阈值。 |
| `autoScaleMinAttempts` / `autoScaleAlertErrorRate` | `6` / `0.25` | 伸缩错误窗口触发告警的最小样本数与错误率。 |
| `normalRecoveryHealthySamples` / `xqcRecoveryHealthySamples` | `2` / `1` | 冻结后解除所需的连续健康采样数。 |
| `staticFallbackConcurrency` | `4` | 内部异常退化时的静态最大并发（不超过生效上限）。 |
| `errorWindowMs` | `60000` | 错误/熔断窗口长度。 |
| `circuitBreaker.minAttempts` / `errorRate` / `cooldownMs` / `maxCooldownMs` | `8` / `0.5` / `30000` / `300000` | 熔断阈值、初始冷却、最大冷却。 |
| `retry.rateMaxRetries` / `invalidMaxRetries` | `1` / `1` | 整次 worker 失败后的 429/超时兜底重试次数；无效结果重试次数。原生 `llm-retry` 在 worker 步内的重试不占用这个计数。 |
| `retry.baseCooldownMs` / `maxCooldownMs` / `jitter` / `invalidCooldownMs` | `2000` / `60000` / `0.2` / `1000` | 重试梯度参数。 |
| `maxValidatorConcurrency` | `8` | XQC 预审调用的独立并发限制。 |
| `diagnosticsDir` | 空（`$DSH_HOME/swarm-it-diagnostics`） | 致命错误状态快照目录。 |

## 7. 调试开启方法

### 7.1 面板开关（无需重启）

1. 打开 Swarm IT 面板 → **偏好**。
2. 打开 **调试日志**。
3. 开关会立即同步到 Host，并在当前浏览器记住偏好。日志实时显示在同一个 tab，可复制。

调试日志包含：并发变更理由与前后目标、内存/事件循环采样、错误窗口与熔断状态、评估返回原文（截断）、XQC 预审输出（截断）、worker 失败/重试细节及错误栈摘要。调试关闭时 Host 只保留精简的警告/错误日志；面板不返回调试环形缓冲。

### 7.2 配置文件（无浏览器连接时也生效）

在 profile `cordis.patch.yml` 中覆盖：

```yaml
- id: swarm-it
  name: '@local/swarm-it'
  config:
    debug: true
```

重启或重载该行后生效。因为整行 config 替换，请按需同时保留其它想改的字段。修改后可在 DSH 日志输出中筛选 `[Swarm IT]`。

### 7.3 致命错误状态快照

未捕获的致命错误会写入：

```
%DSH_HOME%\swarm-it-diagnostics\fatal-<timestamp>-<session>.json
```

（默认 `DSH_HOME` 为 `%USERPROFILE%\.dsh`，可用 `diagnosticsDir` 修改）。文件包含错误信息/栈、任务状态摘要、token 分项、指标、熔断器、告警、选中方案，以及最近调试日志的级别和消息（不含 detail 字段、评估/预审原始输出）；包含截断到 300 字符的任务预览。不包含 API Key、请求头、完整 worker 结果或认证令牌；文件名中的会话片段会经过安全字符替换。

### 7.4 自测脚本

插件不依赖外部测试库。以下命令在仓库根目录执行，使用 Node.js 22+（已用 Node.js 24 验证），不需要 DSH 在运行：

```bash
# 分配策略与评分纯函数回归（不启动 DSH、不调用模型）
node scripts/test-allocation.mjs

# Host 入口/路由/标记钩子/调度/校验/重试/熔断/预算/面板动作的集成测试
node scripts/test-host.mjs . basic
node scripts/test-host.mjs . retry
node scripts/test-host.mjs . budget
node scripts/test-host.mjs . validator-fail
node scripts/test-host.mjs . actions
node scripts/test-host.mjs . circuit
node scripts/test-host.mjs . emergency
node scripts/test-host.mjs . prepare
node scripts/test-host.mjs . budget-late
node scripts/test-host.mjs . half-open
node scripts/test-host.mjs . stressTest
node scripts/test-host.mjs . background

# 客户端模块挂载、locale 键覆盖与槽位注册检查
node scripts/check-client.mjs .
node scripts/render-client.mjs .
node scripts/validate-package.mjs .
node scripts/import-check.mjs .
```

这些脚本在 mock 的 Host 服务上运行，不会调用真实 LLM 或启动真实子代理；真实压测必须通过侧边栏入口手动触发。
GitHub Actions 的 [CI workflow](.github/workflows/ci.yml) 会运行同一套检查。

- `prepare`：不经过标记，直接验证“从主对话唤起”的 `prepare` action（最近用户消息回退 + 主输入框草稿），以及取消待确认与启动。
- `budget-late`：预算在评估后、worker 使用 token 时触发，验证在途 worker 完成、汇总继续，但不再启动新的 XQC 预审。
- `half-open`：两个快速认证失败触发熔断，两个慢 worker 在冷却后半开仍运行、队列仍有剩余；验证 worker 完成后不会把队列卡在半开状态，剩余任务最终全部完成。
- `stressTest`：通过真实 `stressTest` action 载入合成 72 任务计划，验证初始并发 64、峰值并发 64、72 个 worker 全部启动并完成、没有评估调用、XQC 预审默认关闭；同时确认 mock 侧的原生并发峰值也严格不超过 64。该模式不覆盖真实模型调用。
- `background`：运行中调用 `leave`（旧客户端的切对话信号）后状态保持运行；关闭 SSE 订阅后借助只读进度工具确认任务在无订阅者状态下完成；重新订阅拿到 completed 快照与历史；随后模拟 root Agent 被 dispose，历史仍保留。

## 8. 故障排查清单

### 8.1 429 限流 / API 频繁失败

**现象**：任务进入休眠、较多 429 日志、面板显示“错误率/429 比例”升高，最终可能出现熔断。

**处理**：

- 查看“运行”tab 的告警、“系统健康”折叠区与运行控制里的熔断器状态；open 时不要反复点重跑，等待冷却后的半开探测。
- 降低档位（Eco/Balance）或减少候选方案的子任务数；切换到低并发档位会抢占超额 worker 并重新排队。
- XQC 可暂时关闭中间校验 Agent，减少额外调用，但不会降低 worker 推理/结果标准。
- 检查 DSH 模型账号/配额/提供商限流；插件只负责退避与熔断，不能突破提供商配额。
- 重试策略可在 config 中调整 `retry.rateMaxRetries`、`retry.baseCooldownMs`、`retry.maxCooldownMs`；熔断参数见 `circuitBreaker`。调整过激可能增加 429 持续时间。

### 8.2 内存上涨 / OOM 风险

**现象**：面板堆内存百分比升高，出现告警/紧急冻结，或 DSH 进程被系统终止。

**处理**：

- 面板指标卡显示堆内存比例与 MB；Heap 达到 warning 会停止扩张，紧急会冻结新派发并收缩目标，并暂停流式详情。
- 降低档位，或减少子任务数/缩短子任务说明；`maxResultChars`、`streamDetailMaxChars`、`maxSummaryInputChars` 可调低以限制单任务和汇总缓存。
- 不要同时开启大量调试日志；调试环形缓冲仅在 debug 开启时分配。可降低 `debugLogLimit`。
- 每个 worker 完成后插件会清理流式缓存、activation/controller 引用；仍建议把任务结果长度控制在业务所需范围。
- 如果进程仍然 OOM，这通常超出插件能保护的范围：请降低并发/任务数，或分多次 Swarm 执行。插件不是进程级内存熔断器，不能保证阻止 Node/V8 崩溃。
- 渲染大量任务的 UI 使用虚拟列表；如仍卡顿，参见 8.3。

### 8.3 UI 卡顿 / 流式刷屏

**现象**：Turbo/XQC 运行中抽屉滚动或切换卡顿。

**处理**：

- 确认使用的是**节流合并后的流式详情**：Turbo 默认 800ms，XQC 150ms；客户端再 60ms 合并。事件循环告警时 Host 自动暂停流式详情。
- 降低档位或关闭 XQC 中间校验（减少预审并发）；任务数量大时使用 **Eco/Balance**（无流式详情）。
- 关闭调试日志；调试日志在面板中最多渲染最近 60 条，但大量 debug 本身会增加序列化开销。
- 确认没有多个浏览器标签页同时连接同一会话；多个连接会复制状态推送。
- 任务列表是固定行高虚拟列表；方案编辑器里的子任务列表在数量极大时仍渲染全部行，可通过新增/删除/合并任务减少数量。

### 8.4 调度卡住（队列不前进）

按以下顺序检查“运行”tab 的“需要关注”、运行控制与“系统健康”：

1. **原生容量**：DSH 原生子代理上限低于档位上限，且被其他活动子代理占满。面板会显示收紧告警；把 Plugins → Subagent → Subagent parallelism limit 调高，或等待其他子代理释放。
2. **全局熔断**：熔断器 open 时新派发和自动重试被冻结。等待冷却后的半开探测；不要反复手动唤醒。
3. **数据指标冻结**：内存/事件循环达到 warning/emergency 时目标并发被冻结或收缩，流式详情暂停。等指标回落后自动恢复；持续异常时检查是否任务过大或 debug 日志过多。
4. **预算闸**：显示预算闸触发，排队任务已被标记失败；提高预算后手动重跑，或新建 Swarm。
5. **依赖图**：排队任务可能在等待前置任务；如果前置依赖失败/取消，下游会被标记失败。在“方案”tab 编辑依赖，或重跑前置任务。
6. **所有任务在休眠**：休眠是冷却而非卡死；列表会显示倒计时和原因。可在详情中手动“唤醒”或“取消”。
7. **没有可用主代理/原生深度为 0**：启动时若 DSH 子代理深度设置不允许委派，插件会明确报错。检查 Subagent 设置。
8. **全局超时/致命错误**：状态变为 failed 并显示告警；使用紧急停止或新建 Swarm 重新开始，必要时开启 debug 并查看致命快照。

“只要还有待处理子任务至少维持 1 个 worker”仅适用于健康/正常调度状态；熔断、预算闸、内存/事件循环安全冻结等明确的安全策略会优先阻止新派发。

### 8.5 评估失效 / 评估降级

**现象**：面板出现 `评估降级` 告警；候选方案列表只有原始任务占位方案；初始并发受实际任务数约束（单个原始任务为 1）。

**原因与处理**：

- 评估模型调用超时、报错、无可用模型路由、返回非 JSON、不是恰好 3 套方案、方案不合法/成环、子任务过多等都会触发安全降级，这是设计行为，Swarm 不会因此终止。
- 开启调试日志，查看“评估返回内容”；确认模型返回了 3 个合法 plan。
- 可降低任务长度、减少要求的子任务数量，或在评估失败的这次运行中继续执行/取消，随后发起新一次 Swarm。降级占位方案可以手动拆成多个子任务。
- 评估失败不会自动重试 3 次（避免额外等待）；你可以通过新建 Swarm 重新评估。

### 8.6 拆分方案不合理

- **方案 tab** 展示全部 3 套候选、分项分数和选中理由；如果当前方案不理想，直接点击其他候选的“切换到此方案”（运行中会先确认；会取消在途 worker 并按新方案重建队列）。
- 在选中方案的任务列表中编辑标题/说明/依赖/预估 token，或新增/删除子任务；分配不合理可手动调整。运行中、预审中、已完成任务不可编辑/删除（需先取消/重跑或新建）。
- 调整后插件会在本地重算成本、并行收益、风险和总分，并保留你的选择。
- 若评估器长年倾向于某一粒度，可修改 `lib/prompts.js` 中的评估提示词（属于高级定制），或在 profile 启动新 Swarm 前把预算/档位调到更适合的并发策略。
- 硬限制：每套候选不得超过 `maxSubtasks`；依赖不能成环；删除已被其他任务依赖的任务会被拒绝。

### 8.7 XQC 中间校验层异常

**现象**：XQC 开关自动变为关闭/显示“异常自动关闭”，告警为 `validator-auto-disabled`；其余任务继续完成。

**处理**：

- 这是预期降级：预审调用超时、报错、返回非 JSON/缺少必要字段时，插件会关闭中间层、让在途预审任务无标注完成，后续 worker 结果直接进入汇总，不阻塞主流程。
- 查看调试日志中的“XQC 中间校验输出”；检查模型路由配额/429/超时或返回格式。
- 问题解决后，在状态卡或偏好中重新打开开关（或在 XQC 面板切换）；这是人工重置，插件不会无休止自动重试预审。
- 如果只是成本考虑，保持关闭即可；关闭时不产生额外 LLM 调用，worker 原始结果不受影响。

### 8.8 其它常见问题

| 现象 | 检查/处理 |
| --- | --- |
| composer 没有 Swarm IT 按钮 | 刷新页面或新开会话；确认插件在 Plugins 中启用；client 模块需新页面才挂载。 |
| 不弹确认窗口 | 确认自动识别开关开启；主代理可能判断任务不适合。把任务写在主输入框后点击 **Swarm IT**，或打开面板点 **用最近一条用户消息唤起**，可手动触发同一套确认。 |
| 打开面板后找不到关闭/收起按钮 | 面板顶部右侧有带文字的 **收起** 按钮；Esc 在无确认弹窗时也可关闭；有空草稿时再次点击 Swarm IT 也可收起。若旧页面仍只有图标按钮，刷新页面加载新客户端。 |
| 点击 Swarm IT 后没有直接唤起确认 | 主输入框必须存在非空草稿；若草稿为空，按钮只打开面板。面板的“用最近一条用户消息唤起”可手动触发最近任务。 |
| XQC 实际并发达不到 64 | 查看原生并行上限；见 4.3。 |
| 切换对话后看不到正在跑的任务或历史 | 现在不会：状态与历史跟对话保存在 Host，切回该对话即可恢复实时进度与历史。若 DSH Host 重启过或插件重载/卸载过，内存中的 Swarm 状态与历史会丢失（DSH 子代理会话日志仍可查）。 |
| 最终汇总没有出现在聊天里 | 设计如此：最终汇总在侧边面板独立区域；可让主代理用只读工具读取。 |
| 手动重跑失败任务被拒 | 可能是预算闸仍生效、任务仍在运行/预审中、Swarm 已取消/全局超时；若预算闸已触发，在状态卡提高/清空预算（活跃运行）或完成后提高预算再重跑；按提示处理。 |
| 语言显示英文 | 插件提供中文/英文；其他语言回退英文。可切换 DSH 语言。 |

## 9. 模块与目录结构

```text
swarm-it/
├─ package.json                 # bundle/client 清单、exports、engines.dsh
├─ cordis.patch.yml             # 插入插件行；尝试将原生 subagent 并行上限设为 64
├─ index.js                     # Host 入口：服务注入、事件接线、路由与工具注册
├─ client.js                    # Web 客户端：按钮、确认弹窗、侧边面板、样式、本地化
├─ types.d.ts                   # 配置、快照、计划、任务、动作等 TypeScript 类型定义
├─ icon.svg                     # 原创图标
├─ locale/
│  ├─ en.json                   # 插件管理元数据（英文）
│  └─ zh.json                   # 插件管理元数据（中文）
├─ docs/
│  └─ DETAIL.md                 # 插件详情页用的功能/使用/配置/排障文档
├─ lib/
│  ├─ constants.js              # 档位、默认值、权重、告警码
│  ├─ config.js                 # 无 schema 的配置边界校验
│  ├─ detection.js              # 根会话标记识别钩子
│  ├─ evaluate.js               # 评估调用、三方案校验、降级
│  ├─ scoring.js                # 加权评分、DAG 分析、方案择优
│  ├─ estimator.js              # 弹窗/方案 token 估算
│  ├─ prompts.js                # 统一 worker/评估/预审/汇总提示词与系统段落
│  ├─ llm.js                    # 插件自有阶段的直连 LLM 与用量记账
│  ├─ stability.js              # 指标守卫、错误窗口、熔断器、并发限制器
│  ├─ retry.js                  # 失败分类与梯度重试策略
│  ├─ run.js                    # 单次 Swarm 运行：同步预留 slot、派发、抢占、伸缩、重试、熔断、预审、汇总、动作
│  ├─ stream.js                 # Turbo/XQC 节流合并流式分发与上限
│  ├─ validator.js              # XQC 预审调用与标注校验
│  ├─ summarizer.js             # 严格/补偿汇总、失败回退
│  ├─ snapshot.js               # 面板/SSE/工具用的精简快照与历史
│  ├─ manager.js                # 会话记录、SSE 订阅、确认 pending、动作分发、进度工具、生命周期
│  ├─ http.js                   # 认证的 SSE 与 action 路由
│  └─ agent-surface.js          # 根系统提示段、只读 swarm_it_status 工具及输出 schema
└─ scripts/
   ├─ test-host.mjs             # Host 集成冒烟测试
   ├─ check-client.mjs          # 客户端注册、翻译键覆盖检查
   ├─ render-client.mjs         # 客户端组件单遍渲染冒烟（无真实浏览器）
   ├─ validate-package.mjs      # 清单、locale、文档与图标检查
   └─ import-check.mjs          # Host 模块导入检查
```

## 10. 边界与已知限制

1. **原生容量共享**：DSH 的 `subagent` 并行容量是全树共享的；插件把上限设为 64 会同时放大原生 `subagent`/`subagent_fork`、Agent Teams 和 workflow 子代理的并发空间。Swarm IT 按 `capacityOf(root)` 读取可用量，不会抢占或挤掉其他既有子代理；若其他任务长期占用容量，Swarm 的派发会变慢。反过来，XQC 占满 64 时也可能让同会话的原生委派/Team/`workflow` 暂时拿不到名额；混合使用原生编排时，建议把 **Plugins → Subagent** 的上限调到实际需要的值（例如 24），或不要让两类编排同时跑大任务。
2. **最终汇总不自动回写聊天**：所有 worker 中间详情、最终汇总与历史都在面板内；主代理通过只读工具按需读取。这避免了额外主代理 token 与不可见的对话注入。
3. **固定确认标记会留在聊天文本中**：主代理按需求在回复中输出固定确认标记；插件只捕获它，不篡改会话日志。确认后标记仍在原回复里；草稿/历史中不会自动删除。
4. **自动识别依赖模型**：主代理可能漏判/误判任务规模；把任务留在主输入框后点击 Swarm IT 可手动唤起，自动识别总开关可关闭。
5. **子会话嵌套与工具隔离**：worker 提示词要求直接执行、不调用 `send_message`/`team_task_*`/`workflow`/其他子代理，且插件给每个 worker 显式传 `maxDepth: 1`，因此即使宿主的子代理深度设置更高，worker 也不会再派孙代。注意：原生子代理身份提示仍按 DSH preset 注入；插件通过 worker 提示词覆盖“用 send_message 回报父代理”的默认行为，但如果模型忽略提示，仍可能给主代理发额外消息或创建 Team 任务。要彻底硬隔离，需要为 worker 单独配置去掉这些工具的 Agent Preset（尚未内置）。通过原生文本流按 worker 子会话统计 token；compaction 调用已按 `purpose` 排除，但若模型在子会话内主动触发其他带同 sessionId 的后台调用，仍可能计入当前 worker 分项。
6. **预审/汇总为插件自有 LLM 调用**：只有 worker 通过原生 `ctx.subagents`；评估、XQC 预审、汇总不占用原生 activation slot，也不通过工具调用，因此不会被误算为 worker 并发。
7. **结果截断**：UI 只保留 `maxResultChars` 以内的 worker 结果和 `streamDetailMaxChars` 以内的流式详情；超出时显示截断提示，完整原始结果仍在 DSH 子代理会话日志。
8. **预算与汇总**：预算闸按需求允许在途 worker 与汇总完成，最终实际 token 可能高于预算上限；预算闸触发后不会再启动新预审。
9. **UI 虚拟化范围**：任务状态面板使用虚拟列表；方案编辑中的子任务列表在极大数量时不是虚拟列表。
10. **多标签页**：同一 profile 的每个已认证浏览器都可操作同一 Host；多个标签页连接同一会话时会重复收到状态和流式推送；在一个标签页切换会话只会切换该标签页的订阅，不再清除 Host 状态或其他标签页的会话。
11. **本地安装路径**：需使用绝对本机路径；不要把整个目录放在受限/不可执行位置。客户端模块由 DSH Client 模块系统提供 React，不额外安装 React 副本。
12. **主输入框草稿与主代理隔离**：用草稿手动唤起时，任务不会自动发送给主代理；确认启动后草稿清空。之后在聊天里问进度，主代理依赖只读工具读取汇总/子任务结果，而不是原始任务上下文。自动识别路径产生的任务本身来自主对话，不受此限制。
13. **汇总上下文预算**：评估器与 worker 看到完整任务（至 `maxTaskChars`）；汇总为保护上下文只看到截断到 12,000 字符的任务文本，任务极长时汇总可能依赖 worker 结果中的细节。`maxSummaryInputChars` 是软预算。
14. **宿主语言**：部分 Host 诊断/错误消息（例如重试错误、降级说明）当前是中文；英文界面中可能直接显示这些中文诊断文本。UI 框架、按钮、确认弹窗和 locales 已提供英文。
15. **后台续跑的内存边界**：切换对话不会终止 Swarm，但运行、待确认项与历史只保存在插件 Host 进程的内存里。DSH Host 重启、插件重载/卸载会终止所有运行并清空 Swarm 状态与历史（worker 的 DSH 子代理会话日志仍可在会话日志中找到）；切回对话只有在 Host 进程未重启且插件未重载时才能恢复。

## 11. 验证记录

- **2026-12-24，Swarm IT 1.4.0 / DSH 0.3.0-rc.3（desktop profile）**：通过 `plugin_manager set_plugin` 重新启用 `include:swarm-it` 返回 `application: "applied"`；本会话的 `swarm-it:root-guidance` 替换为新版提示词（原生 subagent / workflow / Team 边界与 `[SWARM_CONFIRM]` 规则），确认 Host 已热重载。客户端新增 `conversation.input.dock` 运行条、Mission Control 运行 tab 与 Output tab；客户端模块变更需刷新页面后生效。
- Host 行 `include:swarm-it` 为 `enabled: true, fiberPhase: "active"`；当前用户 profile patch 没有 `subagent` 覆盖，bundle patch 提供 `maxDepth: 1` 与 `maxActiveSubagents: 64`，运行中的原生 `tool:subagent` 并发提示读到 64。插件仍按 `capacityOf(root)` 读取实时容量并在其他原生成员占 slot 时收紧。
- Host 集成冒烟测试（mock 原生子代理/LLM，不调用真实模型）12/12 通过：basic、retry（含“单次 429 不收缩目标”断言）、budget、budget-late、validator-fail、actions（方案切换/子任务增删改/档位切换/关闭预审）、circuit、half-open（原生容量 6、8 任务、2 个排队任务经半开探测后完成）、emergency、prepare（最近消息 + 草稿）、stressTest（合成 72 任务/初始 64/峰值 64 调度路径，使用 mock 原生子代理）、background（切走/无 SSE 订阅时后台继续并保留历史）。
- 新增 `scripts/test-allocation.mjs` 通过：档位目标 4/8/12/32、起始下限 4/8/12/16、XQC 首轮上限 32、宽方案初始按 DAG 宽度、爬坡与恢复系数、并行分归一、风险否决、评估/重试默认值。CI 已加入该测试。
- 客户端模块注册、locale 键覆盖（425 键，无缺失 literal key）、`render-client.mjs` 33 项单遍渲染、`validate-package.mjs` 与 `import-check.mjs` 全部通过；注册记录覆盖 `conversation.input.left`、`conversation.input.dock`、`shell.overlay` 三个槽位（每个槽位 inject + register 两条）。新增渲染检查覆盖 Mission Hero、需要关注、交付物、Agent 卡片、活动流、筛选任务板、健康折叠、Output tab 的空/运行/完成态、主对话运行条的活动/完成态。
- 视觉检查：用同一份真实 `client.js` 组件与 CSS 生成静态 fixture 预览，经 Edge headless 截图检查了暗色下 560px 抽屉、运行态/完成态输出页与主对话输入框上方运行条的实际布局（截图在本地 `.tmp`，不随包发布）；这不是 DSH 真实页面截图，不能替代真机浏览器交互回放。
- 开源资料：仓库为公开仓库并采用 MIT License；本次补充 `CONTRIBUTING.md`、`SECURITY.md`、`CODE_OF_CONDUCT.md`、Issue/PR 模板、`CHANGELOG.md` 与英文概览 `README.en.md`，并创建 `v1.4.0` tag 与 GitHub Release。
- 三路只读审计（DSH 原生集成 / 分配策略 / 测试与冗余）已按证据修复：`evalMaxTokens=6000` 不足导致 XQC 112 子任务 JSON 截断降级、单次 429 触发 caution 后 60s 不增长、XQC 首轮直接 64 并发、依赖下标静默丢弃、worker 会话映射泄漏、compaction 用量串入 worker、失败请求遗留空 session、进度缓存前缀误伤、并发标签渲染占位符、HTTP 1.5MB 中文任务被 413 拒绝等。`worker` 现在显式 `maxDepth: 1`，提示词禁止 `send_message`/`team_task_*`/`workflow`/再委派。
- 尚未进行：真实 64 并发压测（会消耗真实 token）、真实 LLM/原生子代理的完整端到端任务、DSH 真机页面内的视觉与点击回放（含 `conversation.input.dock` 与其他 dock 项的实际间距、亮色主题、窄屏）。首次真实使用时请刷新页面并留意 DSH 日志、面板告警与总 token 消耗。

## 12. 安全与隐私

- 插件不保存、不读取、不导出用户 API Key；所有 LLM 调用使用 DSH 已配置的路由与凭据服务。
- 浏览器路由均声明 `auth: 'required'`，依赖 DSH WebServer 的认证/Cookie/Host/Origin 策略，不提供匿名端点，不启用 CORS。
- 调试日志与致命快照不记录凭据、请求头或认证令牌；致命快照只包含运行状态摘要与调试日志的级别/消息，不写入评估/预审原始输出。debug 日志（面板与 Host 日志）为排障需要会记录评估/预审模型输出，请按敏感性决定是否开启。
- 任务内容会按提示词需要发送给已配置的模型提供商用于评估/worker/预审/汇总；这与普通对话使用同一 DSH LLM 路由。请不要把不应交给该模型提供商的数据交给 Swarm。
- 插件不修改会话日志来隐藏或注入消息；子代理仍遵循 DSH 的 preset、权限与沙箱。

## 13. 许可证与声明

本项目采用 [MIT License](LICENSE)。

Swarm IT 是独立社区插件，与 DeepSeek、DeepSeek Harness 官方没有隶属、合作或背书关系；DeepSeek Harness 及相关名称、标识归其权利人所有。

## 14. 参与贡献

Swarm IT 以 [MIT License](LICENSE) 开源，欢迎提交 Issue 和 Pull Request。

- 开发、测试与提交约定：[CONTRIBUTING.md](CONTRIBUTING.md)
- 安全漏洞私下报告：[SECURITY.md](SECURITY.md) / [GitHub Security Advisories](https://github.com/christinezh00/swarm-it/security/advisories/new)
- 社区行为准则：[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)
- 版本变更记录：[CHANGELOG.md](CHANGELOG.md)
- English overview：[README.en.md](README.en.md)

提交前请运行上面的自测和 CI；报告问题时请附上 DSH 版本、安装方式、复现步骤以及相关日志（不要包含任务敏感内容或任何凭据）。功能建议或运行时 UI 反馈可以直接开 Issue；安全漏洞请不要公开提 Issue。
