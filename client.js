/**
 * Swarm IT Web client.
 *
 * Registers a permanent composer button and a shell-level overlay containing:
 *   - the automatic tier chooser;
 *   - the side panel with live tasks, plan editor, history, and preferences.
 *
 * Client state arrives from the authenticated Host SSE stream. The client never
 * talks to a model directly, never imports Harness Client packages, and uses
 * only `react` plus host theme tokens.
 */
window.__ModuleLoader__.load({
  id: '@local/swarm-it',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } = React

    const NS = 'swarm-it'
    const TIER_IDS = ['eco', 'balance', 'turbo', 'xqc']
    const FALLBACK_CAPS = { eco: 8, balance: 16, turbo: 24, xqc: 64 }
    const PREF_KEY = 'swarmIt.prefs.v1'
    const STREAM_MAX_CHARS = 20000

    // -----------------------------------------------------------------------
    // Localized copy (zh is the source key set; en is checked against it)
    // -----------------------------------------------------------------------

    const zh = {
      brand: 'Swarm IT',
      close: '关闭',
      cancel: '取消',
      add: '添加',
      save: '保存',
      delete: '删除',
      edit: '编辑',
      loading: '加载中…',
      openPanel: '打开 Swarm IT 面板',
      error: '错误',
      retry: '重试',
      copy: '复制',
      copied: '已复制',
      yes: '是',
      no: '否',
      none: '无',
      off: '关闭',
      on: '开启',
      unknown: '未知',
      'trigger.title': '打开 Swarm IT 手动启动与监控面板',
      'trigger.busy': 'Swarm IT 运行中',
      'trigger.pending': '待确认',
      'tier.eco.name': 'Eco',
      'tier.eco.desc': '上限 8 · 轻量档 · 控制并发与成本',
      'tier.balance.name': 'Balance',
      'tier.balance.desc': '上限 16 · 均衡速度与并发压力',
      'tier.turbo.name': 'Turbo',
      'tier.turbo.desc': '上限 24 · 追求速度 · 节流流式详情',
      'tier.xqc.name': 'XQC',
      'tier.xqc.desc': '上限 64 · 不计成本 · 全量流式 + 可选中间校验',
      'tier.recommended': '推荐',
      'tier.preferred': '上次选择',
      'tier.cap': '上限 {cap}',
      'tier.validatorNote': '中间校验 Agent：{state}（可在面板调整）',
      'modal.title': '是否启用 Swarm IT 并行处理？',
      'modal.subtitle': '你的任务适合拆分并行。请选择调度档位；档位只影响并发上限、展示粒度与 XQC 中间校验层，所有 worker 的推理与结果标准完全一致。',
      'modal.task': '当前任务',
      'modal.estimateLabel': '预估 token（参考）',
      'modal.estimateXqcOn': '约 {tokens}（含预审）',
      'modal.estimateXqcOff': '约 {tokens}（不含预审）',
      'modal.estimateNote': '预估仅作参考：实际由拆分评估、子任务数量和重试决定；结束后以实际消耗为准。',
      'modal.cancel': '取消',
      'modal.cancelHint': '取消后回归普通单代理回答，不启动任何子代理。',
      'modal.xqcWarning': 'XQC 开销很高，不控制成本：最高 64 并发、全部 worker 全量流式，并可启用中间校验 Agent；预算闸仅作为人工兜底。',
      'modal.validatorOn': '已开启',
      'modal.validatorOff': '已关闭',
      'drawer.title': 'Swarm IT',
      'drawer.subtitle': '子代理调度、监控与人工兜底',
      'drawer.collapse': '收起',
      'drawer.switchWarning': '切换或新建对话不会终止当前 Swarm：它会在本对话后台继续运行，历史也会保留；切回本对话即可查看实时进度和结果。',
      'drawer.connection.reconnecting': '状态流重连中…',
      'drawer.connection.offline': '状态流已断开',
      'drawer.launchTitle': '手动启动 Swarm IT',
      'drawer.launchSubtitle': '不依赖自动识别。输入完整任务、选择档位后直接开始；评估器会生成 3 套候选方案。',
      'drawer.task': '任务内容',
      'drawer.taskPlaceholder': '描述需要拆分并行处理的中大型任务…',
      'drawer.tier': '调度档位',
      'drawer.validator': 'XQC 中间校验 Agent',
      'drawer.validatorHint': '仅 XQC 可用。默认记住上次开关偏好，可在运行中随时切换。',
      'drawer.summaryMode': '汇总模式',
      'drawer.budget': '单次预算上限（token，可选）',
      'drawer.budgetPlaceholder': '留空表示不限制',
      'drawer.budgetHint': '触达后停止派发新任务，等待在途 worker 完成后汇总。XQC 不强制限制预算。',
      'drawer.start': '启动 Swarm IT',
      'drawer.starting': '正在启动…',
      'drawer.newSwarm': '新建 Swarm',
      'drawer.newSwarmHint': '上一条记录已进入本对话历史；新建会替换当前面板中的运行记录。',
      'tab.run': '运行',
      'tab.plan': '方案',
      'tab.history': '历史',
      'tab.prefs': '偏好',
      'status.evaluating': '评估拆分中',
      'status.running': '运行中',
      'status.summarizing': '总结中',
      'status.completed': '已完成',
      'status.cancelled': '已取消',
      'status.failed': '失败',
      'status.idle': '空闲',
      'count.completed': '已完成',
      'count.queued': '排队中',
      'count.sleeping': '休眠冷却',
      'count.failed': '失败',
      'count.running': '运行中',
      'count.validating': '预审中',
      'run.evaluatingTitle': '正在评估任务并生成候选拆分…',
      'run.evaluatingHint': '评估完成后会自动选出加权得分最高的方案。若评估失败，将按单个原始任务继续运行，初始并发受实际任务数约束。',
      'run.summarizingTitle': '正在生成最终汇总…',
      'run.summarizingHint': 'worker 结果已完成；最终汇总会独立显示，不与中间碎片混合。',
      'run.modeLine': '{mode} · 档位上限 {cap}',
      'run.concurrencyLabel': '并发',
      'run.concurrency': '当前活跃并发 {active} / 目标 {target} / 实际上限 {cap}',
      'run.active': '当前活跃并发',
      'run.target': '目标并发',
      'run.tokens': 'Token 消耗',
      'run.tokensBreakdown': '评估 {eval} · Worker {worker} · 中间校验 {validator} · 汇总 {summary}',
      'run.tokensTotal': '总计 {total}',
      'run.estimate': '方案预估 {estimate} tokens',
      'run.actual': '实际消耗 {actual} tokens',
      'run.budget': '预算闸',
      'run.budgetValue': '{total} / {limit}',
      'run.budgetNone': '不限制',
      'run.budgetHalted': '预算闸已触发',
      'run.progress': '已结算 {settled} / {total}',
      'run.emergency': '紧急停止',
      'run.emergencyConfirm': '立即终止本次 Swarm IT？将取消所有运行中的子代理、清空队列与休眠池，释放全部 slot，并且不会生成最终汇总。',
      'run.validatorSwitch': '中间校验 Agent',
      'run.validatorBroken': '调用异常，已自动关闭中间层；可手动重新开启。',
      'run.validatorOnHint': '开启后会对当前已完成的子任务补做预审；关闭时不增加额外 LLM 调用。',
      'run.metricsTitle': '运行指标',
      'metrics.heap': '堆内存',
      'metrics.heapValue': '{percent}%（{used} MB / {limit} MB）',
      'metrics.loop': '事件循环 P99',
      'metrics.loopValue': '{ms} ms',
      'metrics.errorWindow': '近期 API 错误',
      'metrics.errorValue': '错误率 {rate}% · 429 {rate429}% · {errors}/{total} 次失败',
      'metrics.noErrors': '窗口内暂无 worker 结果',
      'metrics.level.healthy': '健康',
      'metrics.level.caution': '轻度压力',
      'metrics.level.alert': '告警',
      'metrics.level.emergency': '紧急',
      'metrics.streamingPaused': '事件循环压力较高，流式详情已暂停，仅保留任务标题展示。风险解除后会自动恢复。',
      'run.staticFallback': '调度器内部异常，已回退为静态保守并发模式继续运行。',
      'run.breaker': '全局熔断',
      'run.breaker.closed': '正常',
      'run.breaker.open': '已冻结：等待定时探测',
      'run.breaker.half-open': '半开：仅派发 1 个探测任务',
      'run.finalSummary': '最终汇总',
      'run.summaryFallback': '本地汇总回退',
      'run.summaryError': '汇总错误：{error}',
      'run.selectedPlan': '当前方案：{name}',
      'run.finishedTail': '本次 Swarm 已结束。可查看任务结果，或新建下一次 Swarm。',
      'run.nativeClamp': 'DSH 原生子代理上限为 {native}，当前实际并发上限为 {cap}。如需完整档位上限，请在 DSH 子代理设置中提高 maxActiveSubagents。',
      'task.listTitle': '子代理任务',
      'task.listHint': '点击任务查看实时流、失败原因或完整结果。',
      'task.noTasks': '暂无子任务',
      'task.status.queued': '排队中',
      'task.status.running': '运行中',
      'task.status.validating': '运行中 · 预审中',
      'task.status.sleeping': '休眠冷却',
      'task.status.completed': '已完成',
      'task.status.failed': '失败',
      'task.phase.starting': '启动中',
      'task.phase.cancelling': '取消中',
      'task.phase.generating': '生成中',
      'task.sleeping': '休眠 {time} · {reason}',
      'task.sleepingPaused': '休眠 · {reason}（等待熔断恢复）',
      'task.rerun': '重跑',
      'task.cancel': '取消',
      'task.wake': '唤醒',
      'task.retryCount': '第 {attempt} 次尝试',
      'task.deps': '依赖 {deps}',
      'task.estimated': '预估 {tokens} tokens',
      'task.failedCanceled': '{error}',
      'task.validatorOffTopic': '跑题',
      'task.validatorRisk': '幻觉',
      'task.validatorFormat': '格式',
      'task.validatorConflict': '冲突',
      'task.flags.none': '无预审标注',
      'detail.title': '子任务详情',
      'detail.close': '关闭详情',
      'detail.loading': '加载结果…',
      'detail.waiting': '等待模型开始输出…',
      'detail.noStream': '该档位不推送中间推理与流式详情，仅显示任务标题/摘要。完整结果在任务完成后可查看。',
      'detail.streamingPaused': '事件循环压力较高，流式详情暂时暂停。',
      'detail.streamTruncated': '流式详情已达到缓存上限并截断；完整结果见任务完成后的详情。',
      'detail.workerResult': 'worker 原始结果',
      'detail.reasoning': '思考过程（流式）',
      'detail.output': '输出（流式）',
      'detail.noResult': '暂无结果',
      'detail.error': '失败原因：{error}',
      'detail.attempts': '尝试次数：{attempts}',
      'detail.noValidation': '无中间校验标注',
      'detail.validationPending': '中间校验进行中…',
      'detail.validatorOff': 'XQC 中间校验 Agent 关闭，worker 结果直接流向汇总。',
      'detail.validationTitle': 'XQC 中间校验标注（仅预审，不改写原文）',
      'detail.offTopic': '跑题：{value}',
      'detail.hallucination': '疑似幻觉风险：{risk}',
      'detail.format': '格式检查：{value}',
      'detail.conflicts': '潜在冲突：{list}',
      'detail.overall': '预审说明',
      'detail.notes': '疑点 / 说明',
      'detail.resultTruncated': 'worker 结果超过缓存上限，已截断；完整原始结果保留在 DSH 子代理会话日志中。',
      'detail.confidence': '置信度 {value}',
      'detail.validationHint': '预审层只做标注，不修改 worker 原始输出。',
      'risk.low': '低',
      'risk.medium': '中',
      'risk.high': '高',
      'format.ok': '通过',
      'format.issue': '有问题',
      'plan.title': '候选拆分方案',
      'plan.empty': '评估完成后会在这里显示 3 套候选方案、分项得分与选中理由。',
      'plan.evaluating': '正在评估任务并生成 3 套候选拆分方案…',
      'plan.degraded': '评估降级：仅保留原始任务方案，无法切换候选；可继续手动编辑子任务。',
      'plan.kind.conservative': '保守粗拆分',
      'plan.kind.balanced': '均衡拆分',
      'plan.kind.fine': '偏细拆分',
      'plan.kind.fallback': '降级方案',
      'plan.scores.cost': '成本',
      'plan.scores.parallel': '并行收益',
      'plan.scores.risk': '风险',
      'plan.scores.total': '总分',
      'plan.scoreUnavailable': '评估降级，无分项得分',
      'plan.tasksCount': '{n} 个子任务',
      'plan.estimated': '方案预估 {tokens} tokens',
      'plan.depsNotes': '依赖说明：{notes}',
      'plan.selected': '当前方案',
      'plan.select': '切换到此方案',
      'plan.switchConfirm': '切换候选方案会取消当前运行中的 worker 并重新开始该方案的子任务，是否继续？',
      'plan.switchInactive': '仅运行中的 Swarm 可以切换方案',
      'plan.edited': '已手动调整',
      'plan.recommendedConcurrency': '建议初始并发 {n}',
      'plan.selectedReason': '选中理由：{reason}',
      'plan.selectedTitle': '选中方案：{title}',
      'plan.subtasks': '子任务列表',
      'plan.subtasksHint': '点击任务可编辑；运行中、预审中和已完成的任务受保护。',
      'plan.add': '新增子任务',
      'plan.save': '保存',
      'plan.field.title': '标题',
      'plan.field.description': '说明',
      'plan.field.dependencies': '依赖任务 ID（逗号分隔）',
      'plan.field.dependenciesHint': '引用同一方案中其他子任务的 ID，例如 conservative-1, conservative-2。',
      'plan.field.estimate': '预估 token（可留空自动估算）',
      'plan.deleteConfirm': '删除这个子任务？',
      'plan.noSubtasks': '没有可显示的子任务。',
      'plan.fallbackName': '原始任务直接执行（评估降级）',
      'plan.dependencyNone': '无依赖',
      'plan.unavailableRunning': '当前状态不能修改方案或子任务。',
      'plan.usingFallback': '当前为评估降级方案',
      'history.title': '历史 Swarm 记录',
      'history.empty': '本对话还没有已完成的 Swarm 记录。切换对话不会清除历史。',
      'history.mode': '档位',
      'history.peak': '最高瞬时并发',
      'history.total': '总 token',
      'history.failed': '失败子任务',
      'history.validator': 'XQC 中间层',
      'history.none': '无',
      'history.status': '状态',
      'history.date': '结束时间',
      'history.validatorOn': '开启',
      'history.validatorOff': '未开启',
      'history.budgetHalted': '触发预算闸',
      'history.degraded': '评估降级',
      'prefs.title': '偏好与调试',
      'prefs.autoSuggest': '自动识别并弹窗询问',
      'prefs.autoSuggestHint': '关闭后，主代理不会再输出确认标记，只能通过 Swarm IT 按钮手动启动。',
      'prefs.preferredTier': '弹窗默认档位',
      'prefs.preferredTierHint': '下次确认弹窗会预选该档位。',
      'prefs.xqcDefault': 'XQC 中间校验 Agent 默认开启',
      'prefs.xqcDefaultHint': '记住上次开关偏好；当前运行中的 XQC 请在顶部状态卡切换。',
      'prefs.summaryDefault': '默认汇总模式',
      'prefs.summaryDefaultHint': '严格模式（默认）不补写失败项；补偿模式允许对失败项做明确标注的补偿推断。',
      'prefs.debug': '调试日志',
      'prefs.debugHint': '打开后记录并发变更理由、内存采样、评估返回与校验输出；关闭后精简日志。',
      'prefs.nativeLimit': 'DSH 原生子代理上限',
      'prefs.nativeLimitValue': '{limit}',
      'prefs.nativeNone': '未知（尚未读取到主代理容量）',
      'prefs.nativeLimitHint': 'Swarm IT 不会突破档位上限，也会遵守 DSH 原生子代理容量。',
      'prefs.localOnly': '档位、中间校验、汇总与默认档位偏好保存在当前浏览器；自动识别与调试开关会同步到 Host。',
      'prefs.copyLogs': '复制调试日志',
      'prefs.logs': '调试日志（{n} 条）',
      'prefs.logsEmpty': '当前没有调试日志。',
      'prefs.logsHint': '调试开关也可在插件配置中设置；此处开关会即时同步到 Host。',
      'summary.strict': '严格模式',
      'summary.compensating': '补偿模式',
      'summary.strict.desc': '失败项明确列出，不编造、不补写。',
      'summary.compensating.desc': '允许用【补偿推断】补全失败项，并标注原因。',
      'errors.fetch': '请求失败：{message}',
      'errors.network': '无法连接 Swarm IT 服务，请确认 DSH Web 正在运行。',
      'errors.unknown': '未知错误',
      'errors.noSession': '当前没有可操作的会话。',
      'busy': '处理中…',
      'tab.output': '输出',
      'phase.planning': '正在规划',
      'phase.running': '执行中',
      'phase.verifying': '校验中',
      'phase.queued': '排队中',
      'phase.finishing': '收尾中',
      'phase.summarizing': '汇总中',
      'phase.completed': '已完成',
      'phase.failed': '失败',
      'phase.cancelled': '已取消',
      'mission.kicker': '运行指挥中心',
      'mission.active': '活跃 / 目标',
      'mission.completed': '已完成',
      'mission.tokens': 'Tokens',
      'mission.elapsed': '已运行',
      'mission.currentPlan': '当前方案',
      'mission.validatorOn': '预审开',
      'mission.validatorOff': '预审关',
      'mission.planningHint': '正在拆解任务并生成候选方案；完成后会自动启动首批 agent。',
      'mission.runningHint': 'Agent 正在并行处理子任务；点击下方卡片查看实时输出。',
      'mission.verifyingHint': 'Worker 已产出结果，XQC 正在做中间预审标注。',
      'mission.queuedHint': '当前没有活跃 worker，剩余任务在等待队列、依赖或重试冷却。',
      'mission.finishingHint': '所有 agent 已结束，正在收尾本次运行。',
      'mission.summarizingHint': '所有 agent 已结算，正在生成最终交付总结。',
      'mission.completedHint': '运行完成。打开“输出”查看交付总结与各 agent 结果。',
      'mission.failedHint': '运行失败或被中止；请查看“需要关注”和“输出”。',
      'mission.cancelledHint': '运行已停止，未生成最终汇总。',
      'attention.title': '需要关注',
      'attention.alert': '运行告警',
      'attention.taskFailed': '任务失败',
      'attention.open': '查看',
      'attention.more': '还有 {n} 项',
      'artifacts.title': '交付物',
      'artifacts.plan': '实施方案',
      'artifacts.planMeta': '{n} 个子任务',
      'artifacts.planPending': '评估完成后生成',
      'artifacts.summary': '交付总结',
      'artifacts.summaryMeta': '{completed} / {total} 已完成',
      'artifacts.summaryPending': '运行结束后生成',
      'artifacts.summaryReady': '摘要已生成',
      'live.title': '正在运行',
      'live.showAll': '查看全部 {n} 个活跃 agent',
      'live.empty': '当前没有运行中的 agent',
      'live.planning': '尚未启动 agent，正在规划任务…',
      'live.summarizing': 'Agent 已全部完成，正在汇总…',
      'live.ended': '本次运行已结束',
      'live.noStream': '此档位不显示实时流，点击查看详情。',
      'live.waiting': '等待模型开始输出…',
      'live.preReview': '预审中，结果即将完成…',
      'live.retrying': '等待重试 {time}',
      'live.attempt': '第 {n} 次尝试',
      'live.for': '已运行 {time}',
      'live.selected': '当前聚焦',
      'activity.title': '活动流',
      'activity.latest': '最新在上',
      'activity.empty': '还没有可展示的活动。',
      'activity.more': '显示全部 {n} 条',
      'activity.less': '收起活动流',
      'event.runStarted': '开始运行',
      'event.planSelected': '方案已选定',
      'event.evalDegraded': '评估降级',
      'event.agentStarted': 'Agent 开始执行',
      'event.agentCompleted': 'Agent 完成',
      'event.agentFailed': 'Agent 失败',
      'event.validationDone': '中间预审完成',
      'event.summaryReady': '交付总结已生成',
      'event.summaryFallback': '交付总结回退为本地生成',
      'event.runFinished': '运行结束',
      'event.alert': '运行告警',
      'event.attempts': '{n} 次尝试',
      'board.title': 'Agent 任务',
      'board.filter.all': '全部',
      'board.filter.active': '进行中',
      'board.filter.waiting': '等待',
      'board.filter.done': '已完成',
      'board.filter.issues': '异常',
      'board.empty': '该筛选下没有任务',
      'controls.title': '运行控制',
      'controls.hint': '切换档位、预审、预算与汇总口径；修改会立即作用于当前运行。',
      'health.title': '系统健康',
      'health.summary': '内存 {heap}% · 事件循环 {loop}ms · 错误率 {rate}%',
      'output.kicker': '交付输出',
      'output.title': '输出',
      'output.empty': '当前对话还没有运行记录。',
      'output.waiting': '交付总结尚未生成',
      'output.waitingHint': '运行仍在进行；下面先展示已完成的 agent 结果，结束后会自动生成最终总结。',
      'output.summarizingHint': 'Agent 结果已齐全，正在生成最终交付总结。',
      'output.completedNoSummary': '本次运行已结束，但没有可展示的最终总结。',
      'output.reports': 'Agent 结果',
      'output.reportsMeta': '{n} 份已完成结果',
      'output.reportsHint': '选择任一结果查看完整输出；预审标注只作提示，不改写原文。',
      'output.noReports': '还没有已完成的 agent 结果。',
      'output.backToRun': '查看运行',
      'output.plan': '查看方案',
      'dock.running': '{n} 运行中',
      'dock.reviewing': '{n} 预审中',
      'dock.queued': '{n} 排队',
      'dock.sleeping': '{n} 等待重试',
      'dock.done': '{done}/{total} 完成',
      'dock.attention': '{n} 项需关注',
      'dock.open': '打开指挥中心',
      'dock.output': '查看输出',
      'dock.dismiss': '关闭提示',
    }

    const en = {
      brand: 'Swarm IT',
      close: 'Close',
      cancel: 'Cancel',
      add: 'Add',
      save: 'Save',
      delete: 'Delete',
      edit: 'Edit',
      loading: 'Loading…',
      openPanel: 'Open the Swarm IT panel',
      error: 'Error',
      retry: 'Retry',
      copy: 'Copy',
      copied: 'Copied',
      yes: 'Yes',
      no: 'No',
      none: 'None',
      off: 'Off',
      on: 'On',
      unknown: 'Unknown',
      'trigger.title': 'Open the Swarm IT launcher and monitor panel',
      'trigger.busy': 'Swarm IT is running',
      'trigger.pending': 'Needs confirmation',
      'tier.eco.name': 'Eco',
      'tier.eco.desc': 'Cap 8 · lightweight · controls concurrency and cost',
      'tier.balance.name': 'Balance',
      'tier.balance.desc': 'Cap 16 · balances speed and concurrency pressure',
      'tier.turbo.name': 'Turbo',
      'tier.turbo.desc': 'Cap 24 · speed-first · throttled live detail',
      'tier.xqc.name': 'XQC',
      'tier.xqc.desc': 'Cap 64 · cost no object · full streaming + optional pre-review',
      'tier.recommended': 'Recommended',
      'tier.preferred': 'Last choice',
      'tier.cap': 'Cap {cap}',
      'tier.validatorNote': 'Middle validation Agent: {state} (adjust in the panel)',
      'modal.title': 'Enable Swarm IT parallel processing?',
      'modal.subtitle': 'This task fits parallel decomposition. Choose a tier. Tiers change only the concurrency ceiling, detail granularity, and the XQC pre-review layer; every worker receives the same reasoning and result standard.',
      'modal.task': 'Current task',
      'modal.estimateLabel': 'Estimated tokens (reference)',
      'modal.estimateXqcOn': '≈ {tokens} (with pre-review)',
      'modal.estimateXqcOff': '≈ {tokens} (without pre-review)',
      'modal.estimateNote': 'Estimates are guidance only: the split evaluation, task count, and retries decide actual use; the final actuals replace them at completion.',
      'modal.cancel': 'Cancel',
      'modal.cancelHint': 'Cancelling returns to an ordinary single-agent answer and starts no subagents.',
      'modal.xqcWarning': 'XQC is very expensive and does not control cost: up to 64 concurrent workers, full streaming for every worker, and an optional middle validation Agent. The budget gate remains a manual safety switch only.',
      'modal.validatorOn': 'On',
      'modal.validatorOff': 'Off',
      'drawer.title': 'Swarm IT',
      'drawer.subtitle': 'Subagent scheduling, monitoring, and manual escape hatches',
      'drawer.connection.reconnecting': 'Reconnecting status stream…',
      'drawer.connection.offline': 'Status stream disconnected',
      'drawer.launchTitle': 'Start Swarm IT manually',
      'drawer.launchSubtitle': 'No automatic detection required. Enter the complete task and choose a tier; the evaluator proposes three split candidates.',
      'drawer.task': 'Task',
      'drawer.taskPlaceholder': 'Describe a medium or large task that benefits from parallel decomposition…',
      'drawer.tier': 'Tier',
      'drawer.validator': 'XQC middle validation Agent',
      'drawer.validatorHint': 'XQC only. The last preference is remembered and may be toggled during a run.',
      'drawer.summaryMode': 'Aggregation mode',
      'drawer.budget': 'Per-swarm budget cap (tokens, optional)',
      'drawer.budgetPlaceholder': 'Leave empty for no limit',
      'drawer.budgetHint': 'When reached, new dispatch stops; running workers finish, then the run summarizes. XQC does not force a budget cap.',
      'drawer.start': 'Start Swarm IT',
      'drawer.starting': 'Starting…',
      'drawer.newSwarm': 'New Swarm',
      'drawer.newSwarmHint': 'The previous record is kept in this conversation history; starting a new one replaces the panel’s current run.',
      'tab.run': 'Run',
      'tab.plan': 'Plans',
      'tab.history': 'History',
      'tab.prefs': 'Preferences',
      'status.evaluating': 'Evaluating split',
      'status.running': 'Running',
      'status.summarizing': 'Summarizing',
      'status.completed': 'Completed',
      'status.cancelled': 'Cancelled',
      'status.failed': 'Failed',
      'status.idle': 'Idle',
      'count.completed': 'Completed',
      'count.queued': 'Queued',
      'count.sleeping': 'Sleeping',
      'count.failed': 'Failed',
      'count.running': 'Running',
      'count.validating': 'Validating',
      'run.evaluatingTitle': 'Evaluating the task and generating split candidates…',
      'run.evaluatingHint': 'The highest weighted score wins automatically. If evaluation fails, the task runs as one original-task subtask, with initial concurrency bounded by the actual task count.',
      'run.summarizingTitle': 'Generating the final aggregation…',
      'run.summarizingHint': 'Worker results are settled; the final aggregation appears in its own area, separate from live fragments.',
      'run.modeLine': '{mode} · tier cap {cap}',
      'run.concurrencyLabel': 'Concurrency',
      'run.concurrency': 'Active {active} / target {target} / effective cap {cap}',
      'run.active': 'Active workers',
      'run.target': 'Target concurrency',
      'run.tokens': 'Token use',
      'run.tokensBreakdown': 'Eval {eval} · Workers {worker} · Middle validation {validator} · Summary {summary}',
      'run.tokensTotal': 'Total {total}',
      'run.estimate': 'Plan estimate {estimate} tokens',
      'run.actual': 'Actual use {actual} tokens',
      'run.budget': 'Budget gate',
      'run.budgetValue': '{total} / {limit}',
      'run.budgetNone': 'Unlimited',
      'run.budgetHalted': 'Budget gate triggered',
      'run.progress': '{settled} / {total} settled',
      'run.emergency': 'Emergency stop',
      'run.emergencyConfirm': 'Stop this Swarm IT run now? Running subagents are cancelled, queues and the sleeping pool are cleared, every slot is released, and no final summary is generated.',
      'run.validatorSwitch': 'Middle validation Agent',
      'run.validatorBroken': 'The layer failed and was auto-disabled; turn it back on to retry.',
      'run.validatorOnHint': 'Turning it on pre-reviews already completed sub-tasks. Turning it off adds no further LLM calls.',
      'run.metricsTitle': 'Runtime metrics',
      'metrics.heap': 'Heap memory',
      'metrics.heapValue': '{percent}% ({used} MB / {limit} MB)',
      'metrics.loop': 'Event loop P99',
      'metrics.loopValue': '{ms} ms',
      'metrics.errorWindow': 'Recent API errors',
      'metrics.errorValue': 'Error rate {rate}% · 429 {rate429}% · {errors}/{total} failures',
      'metrics.noErrors': 'No worker outcomes in the window yet',
      'metrics.level.healthy': 'Healthy',
      'metrics.level.caution': 'Mild pressure',
      'metrics.level.alert': 'Alert',
      'metrics.level.emergency': 'Emergency',
      'metrics.streamingPaused': 'Event-loop pressure paused live detail; only task titles remain. Streaming resumes when risk clears.',
      'run.staticFallback': 'Internal scheduler error; running in a static, conservative concurrency fallback.',
      'run.breaker': 'Global circuit breaker',
      'run.breaker.closed': 'Closed (normal)',
      'run.breaker.open': 'Open — waiting for the timed probe',
      'run.breaker.half-open': 'Half-open — one probe dispatch only',
      'run.finalSummary': 'Final aggregation',
      'run.summaryFallback': 'Local summary fallback',
      'run.summaryError': 'Summary error: {error}',
      'run.selectedPlan': 'Selected plan: {name}',
      'run.finishedTail': 'This Swarm has finished. Review results or start a new Swarm.',
      'run.nativeClamp': 'The DSH native subagent limit is {native}, so the effective cap is {cap}. Raise maxActiveSubagents in DSH subagent settings for the full tier ceiling.',
      'task.listTitle': 'Subagent tasks',
      'task.listHint': 'Select a task for live detail, failure reason, or full result.',
      'task.noTasks': 'No sub-tasks yet',
      'task.status.queued': 'Queued',
      'task.status.running': 'Running',
      'task.status.validating': 'Running · validating',
      'task.status.sleeping': 'Sleeping',
      'task.status.completed': 'Completed',
      'task.status.failed': 'Failed',
      'task.phase.starting': 'Starting',
      'task.phase.cancelling': 'Cancelling',
      'task.phase.generating': 'Generating',
      'task.sleeping': 'Sleeping {time} · {reason}',
      'task.sleepingPaused': 'Sleeping · {reason} (waiting for circuit recovery)',
      'task.rerun': 'Rerun',
      'task.cancel': 'Cancel',
      'task.wake': 'Wake',
      'task.retryCount': 'Attempt {attempt}',
      'task.deps': 'Deps {deps}',
      'task.estimated': 'Est. {tokens} tokens',
      'task.failedCanceled': '{error}',
      'task.validatorOffTopic': 'Off-topic',
      'task.validatorRisk': 'Hallucination',
      'task.validatorFormat': 'Format',
      'task.validatorConflict': 'Conflict',
      'task.flags.none': 'No pre-review annotation',
      'detail.title': 'Sub-task detail',
      'detail.close': 'Close detail',
      'detail.loading': 'Loading result…',
      'detail.waiting': 'Waiting for the model to start producing output…',
      'detail.noStream': 'This tier does not stream intermediate reasoning or detail; only the task title/summary is shown. The full result is available after completion.',
      'detail.streamingPaused': 'Event-loop pressure paused live streaming.',
      'detail.streamTruncated': 'Live detail reached its cache cap and was truncated; see the full result after completion.',
      'detail.workerResult': 'Original worker result',
      'detail.reasoning': 'Reasoning (live)',
      'detail.output': 'Output (live)',
      'detail.noResult': 'No result yet',
      'detail.error': 'Failure reason: {error}',
      'detail.attempts': 'Attempts: {attempts}',
      'detail.noValidation': 'No middle-validation annotation',
      'detail.validationPending': 'Middle validation in progress…',
      'detail.validatorOff': 'The XQC middle validation Agent is off; the worker result flows directly to aggregation.',
      'detail.validationTitle': 'XQC middle validation annotations (pre-review only, never rewrites the original)',
      'detail.offTopic': 'Off-topic: {value}',
      'detail.hallucination': 'Suspected hallucination risk: {risk}',
      'detail.format': 'Format check: {value}',
      'detail.conflicts': 'Potential conflicts: {list}',
      'detail.overall': 'Pre-review note',
      'detail.notes': 'Concerns / notes',
      'detail.resultTruncated': 'The worker result exceeded the cache cap and was truncated; the complete original stays in the DSH subagent session log.',
      'detail.confidence': 'Confidence {value}',
      'detail.validationHint': 'The pre-review layer annotates only; it never modifies original worker output.',
      'risk.low': 'Low',
      'risk.medium': 'Medium',
      'risk.high': 'High',
      'format.ok': 'Pass',
      'format.issue': 'Issue',
      'plan.title': 'Candidate split plans',
      'plan.empty': 'Three candidates with sub-scores and the selection reason appear after evaluation.',
      'plan.evaluating': 'Evaluating the task and generating three candidate split plans…',
      'plan.degraded': 'Evaluation degraded: only the original-task fallback plan exists, so switching is unavailable; sub-tasks may still be edited.',
      'plan.kind.conservative': 'Conservative coarse split',
      'plan.kind.balanced': 'Balanced split',
      'plan.kind.fine': 'Fine-grained split',
      'plan.kind.fallback': 'Fallback plan',
      'plan.scores.cost': 'Cost',
      'plan.scores.parallel': 'Parallel benefit',
      'plan.scores.risk': 'Risk',
      'plan.scores.total': 'Total',
      'plan.scoreUnavailable': 'Evaluation degraded; no sub-scores',
      'plan.tasksCount': '{n} sub-tasks',
      'plan.estimated': 'Plan estimate {tokens} tokens',
      'plan.depsNotes': 'Dependencies: {notes}',
      'plan.selected': 'Selected',
      'plan.select': 'Switch to this plan',
      'plan.switchConfirm': 'Switching plans cancels the current in-flight workers and starts this plan’s sub-tasks from scratch. Continue?',
      'plan.switchInactive': 'Only a running Swarm can switch plans',
      'plan.edited': 'Edited manually',
      'plan.recommendedConcurrency': 'Suggested initial concurrency {n}',
      'plan.selectedReason': 'Why selected: {reason}',
      'plan.selectedTitle': 'Selected plan: {title}',
      'plan.subtasks': 'Sub-tasks',
      'plan.subtasksHint': 'Select a task to edit; running, validating, and completed tasks are protected.',
      'plan.add': 'Add sub-task',
      'plan.save': 'Save',
      'plan.field.title': 'Title',
      'plan.field.description': 'Description',
      'plan.field.dependencies': 'Dependency task IDs (comma-separated)',
      'plan.field.dependenciesHint': 'Reference other sub-task IDs in this plan, such as conservative-1, conservative-2.',
      'plan.field.estimate': 'Estimated tokens (empty = auto estimate)',
      'plan.deleteConfirm': 'Delete this sub-task?',
      'plan.noSubtasks': 'No sub-tasks to show.',
      'plan.fallbackName': 'Run the original task directly (evaluation fallback)',
      'plan.dependencyNone': 'No dependencies',
      'plan.unavailableRunning': 'The plan and its sub-tasks cannot be changed in the current state.',
      'plan.usingFallback': 'Current plan is the evaluation fallback',
      'history.title': 'Swarm history',
      'history.empty': 'No completed Swarm record in this conversation yet. Switching conversations does not clear history.',
      'history.mode': 'Tier',
      'history.peak': 'Peak instantaneous concurrency',
      'history.total': 'Total tokens',
      'history.failed': 'Failed sub-tasks',
      'history.validator': 'XQC middle layer',
      'history.none': 'None',
      'history.status': 'Status',
      'history.date': 'Finished',
      'history.validatorOn': 'On',
      'history.validatorOff': 'Off',
      'history.budgetHalted': 'Budget gate triggered',
      'history.degraded': 'Evaluation degraded',
      'prefs.title': 'Preferences and debugging',
      'prefs.autoSuggest': 'Detect automatically and ask',
      'prefs.autoSuggestHint': 'When off, the main agent stops emitting the confirmation marker; only the Swarm IT button can start a run.',
      'prefs.preferredTier': 'Preselected tier in the chooser',
      'prefs.preferredTierHint': 'The next confirmation modal preselects this tier.',
      'prefs.xqcDefault': 'XQC middle validation Agent defaults to on',
      'prefs.xqcDefaultHint': 'Remembers your last switch preference; toggle the running XQC run in the top status card.',
      'prefs.summaryDefault': 'Default aggregation mode',
      'prefs.summaryDefaultHint': 'Strict (default) never invents failed content; compensating mode may fill gaps only with explicit labels.',
      'prefs.debug': 'Debug logging',
      'prefs.debugHint': 'Records concurrency-change reasons, memory samples, evaluation output, and validation output; off keeps logs concise.',
      'prefs.nativeLimit': 'DSH native subagent limit',
      'prefs.nativeLimitValue': '{limit}',
      'prefs.nativeNone': 'Unknown (no root Agent capacity read yet)',
      'prefs.nativeLimitHint': 'Swarm IT respects both the tier ceiling and the DSH native subagent capacity.',
      'prefs.localOnly': 'Tier, validation, aggregation, and default-tier preferences stay in this browser; auto-detect and debug switches sync to the Host.',
      'prefs.copyLogs': 'Copy debug logs',
      'prefs.logs': 'Debug logs ({n})',
      'prefs.logsEmpty': 'No debug logs yet.',
      'prefs.logsHint': 'The debug switch can also be set in plugin config; this switch syncs to the Host immediately.',
      'summary.strict': 'Strict',
      'summary.compensating': 'Compensating',
      'summary.strict.desc': 'Lists failures explicitly; never invents or fills missing content.',
      'summary.compensating.desc': 'May fill failures, labelled as a compensation inference with the cause.',
      'errors.fetch': 'Request failed: {message}',
      'errors.network': 'Cannot reach the Swarm IT service. Confirm DSH Web is running.',
      'errors.unknown': 'Unknown error',
      'errors.noSession': 'No session is active.',
      'busy': 'Working…',
    }
    Object.assign(zh, {
      'launcher.empty': '请先输入任务内容。',
      'launcher.budgetInvalid': '预算上限必须是正数，或留空。',
      'launcher.taskCount': '{n} / {max} 字符',
      'plan.editor.new': '新增子任务',
      'plan.editor.edit': '编辑子任务',
      'prefs.copyFailed': '复制失败',
      'task.cancelConfirm': '取消这个子任务？',
      'plan.createHint': '新增任务会立即进入队列；若依赖失败会自动标记失败。',
      'plan.editHint': '保存修改后会重新排队该子任务。',
      'modal.nativeWarning': 'DSH 原生子代理并行上限当前为 {limit}；高于该值的档位在实际运行时会被原生容量收紧。可在 Plugins → Subagent 调整 "Subagent parallelism limit"。',
      'launcher.nativeWarning': 'DSH 原生子代理并行上限为 {limit}，因此 Balance/Turbo/XQC 的实际并发不会超过该值；可在 Plugins → Subagent 调整。',
      'run.setBudget': '设置预算',
      'run.budgetInputLabel': '预算上限（留空表示不限制）',
      'drawer.collapse': '收起',
      'trigger.smart': '打开 Swarm IT（主输入框有草稿时直接唤起）',
      'modal.xqcValidatorLabel': 'XQC 中间校验 Agent',
      'modal.xqcValidatorHint': '仅 XQC 档位生效；会记住上次选择。开启后额外产生预审调用与 token 消耗。',
      'modal.summaryModeLabel': '最终汇总模式',
      'modal.budgetLabel': '单次预算上限（可选）',
      'modal.budgetHint': '达到上限后停止新派发，在途 worker 完成后汇总；XQC 模式下预算仅作人工兜底。',
      'guide.title': '从主对话唤起 Swarm IT',
      'guide.body': '侧边栏不再有独立任务输入框。主对话就是唯一任务入口；主代理判断任务适合并行时会自动弹出档位确认。',
      'guide.step1': '直接在聊天输入框描述任务并发送。',
      'guide.step2': '主代理会在合适时自动触发确认弹窗；也可以把任务留在输入框，点击左侧 Swarm IT 直接唤起。',
      'guide.step3': '确认启动后，本面板显示实时状态、三套候选方案、历史与偏好。',
      'guide.draftTip': '用主输入框草稿唤起时，草稿不会发送给主代理；确认启动后会自动清空。草稿为空时，可在下方使用最近一条用户消息唤起。',
      'guide.openPrefs': '打开偏好设置',
      'guide.useLatest': '用最近一条用户消息唤起',
      'terminal.nextHint': '本次 Swarm 已结束。收起面板后，在主输入框输入新任务并发送，或点击 Swarm IT 直接唤起下一次。',
      'terminal.nextTip': '上一条记录已保存在本对话历史中。',
      'tier.validatorNote': '中间校验 Agent：{state}（此处或面板可调）',
      'drawer.switchWarning': '切换或新建对话不会终止当前 Swarm：它会在本对话后台继续运行，历史也会保留；切回本对话即可查看实时进度和结果。',
      'run.changeTier': '切换档位',
      'run.changeTierConfirm': '切换档位会按新上限立即调度；下调上限会取消超出的运行中 worker 并重新排队。继续？',
      'run.tierDisabledHint': '仅运行中且预算闸未触发时可切换档位',
      'run.summaryModeLabel': '汇总模式',
      'run.setSummaryMode': '切换汇总模式',
      'run.summaryModeLocked': '仅评估中或运行中可切换汇总模式',
      'run.budgetRaiseHint': '预算闸已触发；提高到当前消耗以上或清空后会解除。已停止的排队任务需要手动重跑。',
      'run.budgetRerunHint': '预算闸已触发；提高预算或清空后，重跑失败任务时会解除闸门。',
      'metrics.waiting': '等待首次指标采样…',
      'plan.noPlanEnded': '本次 Swarm 在评估完成前已结束，没有候选拆分方案。',
      'history.empty': '本对话还没有 Swarm 记录。切换对话不会清除历史。',
      'history.summaryPreview': '上次汇总摘要',
      'errors.streamUnavailable': '无法打开状态流（EventSource 不可用）。',
      'alerts.label': '告警列表',
      'task.retryFetch': '重试获取完整结果',
      'stress.title': '真实 64 并发压力测试',
      'stress.desc': '跳过拆分评估，直接载入 72 个独立微任务，以 64 初始并发运行真实原生子代理；其余 8 个任务排队，用来验证 64 并发上限。',
      'stress.cost': '会真实调用模型：将启动 72 个原生子代理，每个都会产生模型 token 消耗，另加 1 次最终汇总。XQC 中间校验默认关闭，启动后可在状态卡手动开启。',
      'stress.nativeLow': '当前 DSH 原生子代理并行上限是 {limit}；需要至少 64 才能运行此测试。请到 Plugins → Subagent 调整 "Subagent parallelism limit"。',
      'stress.busy': '当前有运行中或待确认的 Swarm；请结束后再启动压测。',
      'stress.start': '启动真实 64 并发压测（72 任务）',
      'stress.confirm': '确认启动真实 64 并发压力测试？\n\n将启动 72 个真实原生子代理（初始 64 并发、8 个排队），每个都会调用真实模型并消耗 token；另加一次最终汇总。XQC 中间校验默认关闭。\n\n这要求 DSH 原生子代理并行上限至少为 64。',
      'stress.badge': '真实压测',
    })
    Object.assign(en, {
      'launcher.empty': 'Enter a task first.',
      'launcher.budgetInvalid': 'The budget must be a positive number or empty.',
      'launcher.taskCount': '{n} / {max} chars',
      'plan.editor.new': 'Add sub-task',
      'plan.editor.edit': 'Edit sub-task',
      'prefs.copyFailed': 'Copy failed',
      'task.cancelConfirm': 'Cancel this sub-task?',
      'plan.createHint': 'The new task enters the queue immediately; failed dependencies fail it automatically.',
      'plan.editHint': 'Saving the edit requeues this sub-task.',
      'modal.nativeWarning': 'The DSH native subagent parallelism limit is currently {limit}; tiers above that are effectively capped at run time. Raise "Subagent parallelism limit" under Plugins → Subagent to unlock them.',
      'launcher.nativeWarning': 'The DSH native subagent parallelism limit is {limit}, so effective concurrency for Balance/Turbo/XQC cannot exceed it. Raise it under Plugins → Subagent.',
      'run.setBudget': 'Set budget',
      'run.budgetInputLabel': 'Budget cap (empty = unlimited)',
      'drawer.collapse': 'Collapse',
      'trigger.smart': 'Open Swarm IT (a non-empty main composer draft starts confirmation)',
      'modal.xqcValidatorLabel': 'XQC middle validation Agent',
      'modal.xqcValidatorHint': 'Applies only to XQC; your last choice is remembered. Enabling adds pre-review calls and token cost.',
      'modal.summaryModeLabel': 'Final summary mode',
      'modal.budgetLabel': 'Single-run budget cap (optional)',
      'modal.budgetHint': 'At the cap, new dispatch stops and in-flight workers finish before aggregation; for XQC this is a manual safety cap only.',
      'guide.title': 'Invoke Swarm IT from the main conversation',
      'guide.body': 'The panel has no separate task input. The main conversation is the only task entry; the main agent opens a tier confirmation automatically when a task suits parallel work.',
      'guide.step1': 'Describe the task in the main composer and send it.',
      'guide.step2': 'The main agent triggers the confirmation automatically when suitable; you can also leave the task in the composer and click Swarm IT to invoke confirmation directly.',
      'guide.step3': 'After confirmation this panel shows live status, the three split candidates, history and preferences.',
      'guide.draftTip': 'A composer draft used to invoke Swarm is not sent to the main agent and is cleared after you confirm. With an empty draft, use the latest user message from the button below.',
      'guide.openPrefs': 'Open preferences',
      'guide.useLatest': 'Invoke with the latest user message',
      'terminal.nextHint': 'This Swarm has ended. Collapse the panel, then send a new task from the main composer or click Swarm IT to invoke the next one.',
      'terminal.nextTip': 'The previous record is kept in this conversation history.',
      'tier.validatorNote': 'Middle validation Agent: {state} (adjust here or in the panel)',
      'drawer.switchWarning': 'Switching or creating a conversation does not stop the current Swarm: it keeps running in the background for this conversation and its history stays here. Come back to this conversation to watch progress and results.',
      'run.changeTier': 'Change tier',
      'run.changeTierConfirm': 'Changing tiers schedules against the new ceiling immediately; lowering it cancels excess running workers and requeues them. Continue?',
      'run.tierDisabledHint': 'Tier switching is available only while running and without the budget gate active',
      'run.summaryModeLabel': 'Summary mode',
      'run.setSummaryMode': 'Change summary mode',
      'run.summaryModeLocked': 'Summary mode can change only while evaluating or running',
      'run.budgetRaiseHint': 'The budget gate is active; raise it above current usage or clear it to release the gate. Tasks already stopped need a manual rerun.',
      'run.budgetRerunHint': 'The budget gate is active; raise or clear the budget and rerun a failed task to release the gate.',
      'metrics.waiting': 'Waiting for the first metrics sample…',
      'plan.noPlanEnded': 'This Swarm ended before evaluation produced candidate plans.',
      'history.empty': 'No Swarm runs in this conversation yet. Switching conversations does not clear history.',
      'history.summaryPreview': 'Last summary preview',
      'errors.streamUnavailable': 'Cannot open the state stream (EventSource unavailable).',
      'alerts.label': 'Alerts',
      'task.retryFetch': 'Retry loading result',
      'stress.title': 'Live 64-worker stress test',
      'stress.desc': 'Skips split evaluation and loads 72 independent micro-tasks with an initial target of 64 real native workers; 8 tasks stay queued to exercise the 64-worker ceiling.',
      'stress.cost': 'Real model calls: starts 72 native workers, each consuming model tokens, plus one final summary. XQC pre-review is off by default and can be enabled after start from the status card.',
      'stress.nativeLow': 'The DSH native subagent parallelism limit is {limit}; at least 64 is required for this test. Raise "Subagent parallelism limit" under Plugins → Subagent.',
      'stress.busy': 'A Swarm is running or awaiting confirmation; start the stress test after it ends.',
      'stress.start': 'Start live 64-worker test (72 tasks)',
      'stress.confirm': 'Start the live 64-worker stress test?\n\nThis starts 72 real native subagents (initial target 64, 8 queued). Each makes real model calls and consumes tokens, plus one final summary. XQC pre-review is off by default.\n\nThe DSH native subagent parallelism limit must be at least 64.',
      'stress.badge': 'Live stress test',
      'tab.output': 'Output',
      'phase.planning': 'Planning',
      'phase.running': 'Running',
      'phase.verifying': 'Verifying',
      'phase.queued': 'Queued',
      'phase.finishing': 'Finishing',
      'phase.summarizing': 'Summarizing',
      'phase.completed': 'Completed',
      'phase.failed': 'Failed',
      'phase.cancelled': 'Cancelled',
      'mission.kicker': 'RUN COMMAND CENTER',
      'mission.active': 'Active / target',
      'mission.completed': 'Completed',
      'mission.tokens': 'Tokens',
      'mission.elapsed': 'Elapsed',
      'mission.currentPlan': 'Current plan',
      'mission.validatorOn': 'Pre-review on',
      'mission.validatorOff': 'Pre-review off',
      'mission.planningHint': 'Splitting the task and generating candidate plans; the first agents start automatically when planning finishes.',
      'mission.runningHint': 'Agents are working in parallel. Select a card below to follow its live output.',
      'mission.verifyingHint': 'Workers have produced results; XQC is attaching its pre-review annotations.',
      'mission.queuedHint': 'No worker is active right now. Remaining tasks are waiting for slots, dependencies or retry cooldown.',
      'mission.finishingHint': 'All agents have finished; the run is wrapping up.',
      'mission.summarizingHint': 'All agents have settled; the final walkthrough is being generated.',
      'mission.completedHint': 'The run completed. Open Output for the walkthrough and each agent result.',
      'mission.failedHint': 'The run failed or was stopped. Check Needs attention and Output.',
      'mission.cancelledHint': 'The run was stopped; no final summary was generated.',
      'attention.title': 'Needs attention',
      'attention.alert': 'Run alert',
      'attention.taskFailed': 'Task failed',
      'attention.open': 'View',
      'attention.more': '{n} more',
      'artifacts.title': 'Artifacts',
      'artifacts.plan': 'Implementation plan',
      'artifacts.planMeta': '{n} subtasks',
      'artifacts.planPending': 'Generated after planning',
      'artifacts.summary': 'Walkthrough',
      'artifacts.summaryMeta': '{completed} / {total} completed',
      'artifacts.summaryPending': 'Generated when the run finishes',
      'artifacts.summaryReady': 'Summary ready',
      'live.title': 'Live now',
      'live.showAll': 'View all {n} active agents',
      'live.empty': 'No agents are running right now',
      'live.planning': 'No agents yet; planning the task…',
      'live.summarizing': 'All agents are done; compiling the summary…',
      'live.ended': 'This run has ended',
      'live.noStream': 'Live stream is hidden for this tier; open the agent for details.',
      'live.waiting': 'Waiting for model output…',
      'live.preReview': 'Pre-review in progress…',
      'live.retrying': 'Retry in {time}',
      'live.attempt': 'Attempt {n}',
      'live.for': 'for {time}',
      'live.selected': 'Focused',
      'activity.title': 'Activity',
      'activity.latest': 'Latest first',
      'activity.empty': 'No activity yet.',
      'activity.more': 'Show all {n}',
      'activity.less': 'Show less',
      'event.runStarted': 'Run started',
      'event.planSelected': 'Plan selected',
      'event.evalDegraded': 'Evaluation degraded',
      'event.agentStarted': 'Agent started',
      'event.agentCompleted': 'Agent completed',
      'event.agentFailed': 'Agent failed',
      'event.validationDone': 'Pre-review finished',
      'event.summaryReady': 'Walkthrough ready',
      'event.summaryFallback': 'Walkthrough fell back to local summary',
      'event.runFinished': 'Run finished',
      'event.alert': 'Run alert',
      'event.attempts': '{n} attempts',
      'board.title': 'Agents',
      'board.filter.all': 'All',
      'board.filter.active': 'Active',
      'board.filter.waiting': 'Waiting',
      'board.filter.done': 'Done',
      'board.filter.issues': 'Issues',
      'board.empty': 'No agents in this view',
      'controls.title': 'Run controls',
      'controls.hint': 'Change tier, pre-review, budget and summary mode; edits apply to the live run immediately.',
      'health.title': 'System health',
      'health.summary': 'Heap {heap}% · loop {loop}ms · error {rate}%',
      'output.kicker': 'DELIVERABLES',
      'output.title': 'Output',
      'output.empty': 'No Swarm run in this conversation yet.',
      'output.waiting': 'Summary not ready yet',
      'output.waitingHint': 'The run is still in progress. Completed agent results appear below; the final summary arrives when the run settles.',
      'output.summarizingHint': 'Agent results are complete; the final walkthrough is being generated.',
      'output.completedNoSummary': 'The run ended without a final summary to display.',
      'output.reports': 'Agent reports',
      'output.reportsMeta': '{n} completed results',
      'output.reportsHint': 'Select a result to view its full output. Pre-review notes are advisory and never rewrite the original.',
      'output.noReports': 'No completed agent results yet.',
      'output.backToRun': 'View run',
      'output.plan': 'View plan',
      'dock.running': '{n} running',
      'dock.reviewing': '{n} reviewing',
      'dock.queued': '{n} queued',
      'dock.sleeping': '{n} retrying',
      'dock.done': '{done}/{total} done',
      'dock.attention': '{n} need attention',
      'dock.open': 'Open mission control',
      'dock.output': 'View output',
      'dock.dismiss': 'Dismiss',
    })
    const TIER_NAME_KEYS = { eco: 'tier.eco.name', balance: 'tier.balance.name', turbo: 'tier.turbo.name', xqc: 'tier.xqc.name' }
    const TIER_DESC_KEYS = { eco: 'tier.eco.desc', balance: 'tier.balance.desc', turbo: 'tier.turbo.desc', xqc: 'tier.xqc.desc' }
    const SUMMARY_NAME_KEYS = { strict: 'summary.strict', compensating: 'summary.compensating' }
    const SUMMARY_DESC_KEYS = { strict: 'summary.strict.desc', compensating: 'summary.compensating.desc' }
    const PLAN_KIND_KEYS = {
      conservative: 'plan.kind.conservative',
      balanced: 'plan.kind.balanced',
      fine: 'plan.kind.fine',
      fallback: 'plan.kind.fallback',
    }
    const STATUS_KEYS = {
      evaluating: 'status.evaluating', running: 'status.running', summarizing: 'status.summarizing',
      completed: 'status.completed', cancelled: 'status.cancelled', failed: 'status.failed',
    }

    // -----------------------------------------------------------------------
    // Browser-side store, SSE connection, and action transport
    // -----------------------------------------------------------------------

    function loadPrefs() {
      try {
        const raw = window.localStorage.getItem(PREF_KEY)
        if (!raw) return {}
        const parsed = JSON.parse(raw)
        if (!parsed || typeof parsed !== 'object') return {}
        const prefs = {}
        if (TIER_IDS.includes(parsed.preferredTier)) prefs.preferredTier = parsed.preferredTier
        if (typeof parsed.xqcValidator === 'boolean') prefs.xqcValidator = parsed.xqcValidator
        if (typeof parsed.autoSuggest === 'boolean') prefs.autoSuggest = parsed.autoSuggest
        if (typeof parsed.debug === 'boolean') prefs.debug = parsed.debug
        if (parsed.summaryMode === 'strict' || parsed.summaryMode === 'compensating') prefs.summaryMode = parsed.summaryMode
        return prefs
      } catch {
        return {}
      }
    }

    function savePrefs(prefs) {
      try {
        window.localStorage.setItem(PREF_KEY, JSON.stringify(prefs))
      } catch {
        // Storage may be unavailable in private windows; in-memory prefs still work this session.
      }
    }

    function apiUrl(name) {
      try {
        return new URL(name, document.baseURI).href
      } catch {
        return name
      }
    }

    async function apiPost(action, payload) {
      let response
      try {
        response = await fetch(apiUrl('swarm-it/action'), {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, ...payload }),
        })
      } catch (error) {
        const network = new Error('errors.network')
        network.i18nKey = 'errors.network'
        network.raw = error && error.message ? error.message : 'unknown'
        throw network
      }
      let body = null
      try {
        body = await response.json()
      } catch {
        body = null
      }
      if (!response.ok || !body || body.ok !== true) {
        throw new Error((body && body.error) || `HTTP ${response.status}`)
      }
      return body.value
    }

    function cleanStreams(snapshot, streams, selectedTaskId, detail) {
      const tasks = new Map((snapshot.state?.tasks || []).map((task) => [task.id, task]))
      let changed = false
      const nextStreams = {}
      for (const [taskId, entry] of Object.entries(streams)) {
        const task = tasks.get(taskId)
        if (!task || task.status !== 'running' || entry.attempts !== task.attempts) {
          changed = true
          continue
        }
        nextStreams[taskId] = entry
      }
      let nextDetail = detail
      if (detail) {
        const task = tasks.get(detail.id)
        if (!task || task.status !== detail.status || task.attempts !== detail.attempts) {
          nextDetail = null
          changed = true
        }
      }
      const nextSelection = selectedTaskId && tasks.has(selectedTaskId) ? selectedTaskId : null
      if (nextSelection !== selectedTaskId) changed = true
      return { streams: changed ? nextStreams : streams, selectedTaskId: nextSelection, detail: nextDetail, changed }
    }

    // Updated by the layout service subscription in apply(). When a global
    // main panel (Plugins/Settings) is active, a conversation unmount is just
    // navigation, not a session switch, so an active Swarm must keep running.
    let globalPanelOpen = false

    function createStore() {
      let state = {
        activeSessionId: null,
        connection: 'idle',
        snapshot: null,
        drawerOpen: false,
        tab: 'run',
        selectedTaskId: null,
        detail: null,
        detailLoading: false,
        detailError: null,
        streams: {},
        error: null,
        draftClearToken: 0,
        prefs: loadPrefs(),
      }
      const listeners = new Set()
      let source = null
      let sourceGeneration = 0
      let reconnectTimer = null
      let snapshotTimer = null
      let pendingSnapshot = null
      let streamTimer = null
      let pendingStreams = []
      let detailSeq = 0
      let detailRequestSeq = 0
      let errorTimer = null
      let hostSynced = { autoSuggest: false, debug: false }
      const owners = new Map()
      const leaveTimers = new Map()

      const emit = () => {
        for (const listener of [...listeners]) {
          try {
            listener()
          } catch {
            // isolated subscriber
          }
        }
      }
      const set = (patch) => {
        state = { ...state, ...patch }
        emit()
      }
      const getState = () => state
      const subscribe = (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      }
      const effective = () => {
        const snap = state.snapshot || {}
        const prefs = state.prefs || {}
        return {
          preferredTier: prefs.preferredTier || snap.defaultTier || 'balance',
          xqcValidator: typeof prefs.xqcValidator === 'boolean'
            ? prefs.xqcValidator
            : (snap.limits && typeof snap.limits.defaultXqcValidator === 'boolean'
              ? snap.limits.defaultXqcValidator : true),
          summaryMode: prefs.summaryMode || snap.defaultSummaryMode || 'strict',
          autoSuggest: typeof prefs.autoSuggest === 'boolean' ? prefs.autoSuggest : (snap.autoSuggest ?? true),
          debug: typeof prefs.debug === 'boolean' ? prefs.debug : (snap.debug ?? false),
        }
      }
      const tierCaps = () => {
        const caps = { ...FALLBACK_CAPS }
        for (const tier of state.snapshot?.tiers || []) caps[tier.id] = tier.cap
        return caps
      }

      const showError = (message) => {
        if (errorTimer) clearTimeout(errorTimer)
        set({ error: message || 'Error' })
        errorTimer = setTimeout(() => {
          errorTimer = null
          set({ error: null })
        }, 7000)
        errorTimer.unref?.()
      }

      const runAction = async (action, payload = {}) => {
        try {
          return await apiPost(action, { sessionId: state.activeSessionId, ...payload })
        } catch (error) {
          showError(error.message)
          return null
        }
      }

      // Host sync is intentionally one-way for auto-detect/debug: the browser's
      // remembered preference wins once per connection.
      const syncHostPrefs = (snapshot) => {
        for (const key of ['autoSuggest', 'debug']) {
          if (typeof state.prefs[key] !== 'boolean' || hostSynced[key]) continue
          hostSynced[key] = true
          if (snapshot[key] === state.prefs[key]) continue
          const action = key === 'autoSuggest' ? 'setAutoSuggest' : 'setDebug'
          apiPost(action, { enabled: state.prefs[key] }).catch((error) => {
            hostSynced[key] = false
            showError(error.message)
          })
        }
      }

      const applySnapshot = (snapshot) => {
        if (!snapshot || snapshot.sessionId !== state.activeSessionId) return
        const cleaned = cleanStreams(snapshot, state.streams, state.selectedTaskId, state.detail)
        const patch = {
          snapshot,
          connection: state.connection === 'idle' ? 'open' : state.connection,
          streams: cleaned.streams,
          selectedTaskId: cleaned.selectedTaskId,
          detail: cleaned.detail,
        }
        if (cleaned.detail === null) {
          patch.detailLoading = false
          patch.detailError = null
        }
        set(patch)
        syncHostPrefs(snapshot)
      }

      const flushSnapshot = () => {
        snapshotTimer = null
        const snapshot = pendingSnapshot
        pendingSnapshot = null
        if (snapshot) applySnapshot(snapshot)
      }

      const flushStreams = () => {
        streamTimer = null
        const queued = pendingStreams
        pendingStreams = []
        if (queued.length === 0) return
        const current = state
        const run = current.snapshot?.state
        if (!run) return
        const tasks = new Map((run.tasks || []).map((task) => [task.id, task]))
        const streams = { ...current.streams }
        let changed = false
        for (const event of queued) {
          if (!event || event.swarmId !== run.id || typeof event.taskId !== 'string') continue
          const task = tasks.get(event.taskId)
          if (!task || task.status !== 'running') continue
          let entry = streams[event.taskId]
          if (!entry || entry.attempts !== task.attempts) {
            entry = { reasoning: '', text: '', truncated: false, seq: 0, attempts: task.attempts }
          }
          if (event.truncated) {
            if (!entry.truncated) {
              entry = { ...entry, truncated: true }
              streams[event.taskId] = entry
              changed = true
            }
            continue
          }
          if ((event.channel === 'text' || event.channel === 'reasoning') && typeof event.delta === 'string' && event.delta.length > 0) {
            const next = (entry[event.channel] + event.delta).slice(-STREAM_MAX_CHARS)
            entry = { ...entry, [event.channel]: next, seq: event.seq || entry.seq + 1 }
            streams[event.taskId] = entry
            changed = true
          }
        }
        if (changed) set({ streams })
      }

      const closeSource = () => {
        sourceGeneration += 1
        if (reconnectTimer) clearTimeout(reconnectTimer)
        reconnectTimer = null
        if (snapshotTimer) clearTimeout(snapshotTimer)
        snapshotTimer = null
        pendingSnapshot = null
        if (streamTimer) clearTimeout(streamTimer)
        streamTimer = null
        pendingStreams = []
        if (source) {
          try {
            source.close()
          } catch {
            // ignore
          }
        }
        source = null
      }

      const openSource = (sessionId) => {
        closeSource()
        hostSynced = { autoSuggest: false, debug: false }
        if (typeof EventSource !== 'function') {
          set({ connection: 'offline' })
          showError('errors.streamUnavailable')
          return
        }
        const generation = sourceGeneration
        const url = new URL(apiUrl('swarm-it/stream'))
        url.searchParams.set('sessionId', sessionId)
        let eventSource
        try {
          eventSource = new EventSource(url.href)
        } catch {
          set({ connection: 'offline' })
          return
        }
        source = eventSource
        set({ connection: 'connecting' })
        eventSource.onopen = () => {
          if (generation !== sourceGeneration || state.activeSessionId !== sessionId) return
          set({ connection: 'open' })
        }
        eventSource.onerror = () => {
          if (generation !== sourceGeneration || state.activeSessionId !== sessionId) return
          set({ connection: eventSource.readyState === 2 ? 'offline' : 'reconnecting' })
          if (eventSource.readyState === 2) {
            try {
              eventSource.close()
            } catch {
              // ignore
            }
            if (!reconnectTimer) {
              reconnectTimer = setTimeout(() => {
                reconnectTimer = null
                if (generation === sourceGeneration && state.activeSessionId === sessionId) openSource(sessionId)
              }, 3000)
              reconnectTimer.unref?.()
            }
          }
        }
        eventSource.addEventListener('state', (event) => {
          if (generation !== sourceGeneration || state.activeSessionId !== sessionId) return
          let snapshot
          try {
            snapshot = JSON.parse(event.data)
          } catch {
            return
          }
          pendingSnapshot = snapshot
          if (!snapshotTimer) {
            snapshotTimer = setTimeout(flushSnapshot, 60)
            snapshotTimer.unref?.()
          }
        })
        eventSource.addEventListener('stream', (event) => {
          if (generation !== sourceGeneration || state.activeSessionId !== sessionId) return
          let payload
          try {
            payload = JSON.parse(event.data)
          } catch {
            return
          }
          pendingStreams.push(payload)
          if (!streamTimer) {
            streamTimer = setTimeout(flushStreams, 60)
            streamTimer.unref?.()
          }
        })
      }

      const bindSession = (sessionId) => {
        if (typeof sessionId !== 'string' || !sessionId) return
        owners.set(sessionId, (owners.get(sessionId) || 0) + 1)
        const oldTimer = leaveTimers.get(sessionId)
        if (oldTimer) {
          clearTimeout(oldTimer)
          leaveTimers.delete(sessionId)
        }
        if (state.activeSessionId === sessionId) return
        const previous = state.activeSessionId
        if (previous) {
          const pendingLeave = leaveTimers.get(previous)
          if (pendingLeave) {
            clearTimeout(pendingLeave)
            leaveTimers.delete(previous)
          }
          // Switching conversations only changes which session this browser
          // observes. The previous conversation's Swarm keeps running in the
          // Host and its history stays attached to that conversation.
        }
        closeSource()
        detailSeq += 1
        set({
          activeSessionId: sessionId,
          connection: 'idle',
          snapshot: null,
          drawerOpen: false,
          tab: 'run',
          selectedTaskId: null,
          detail: null,
          detailLoading: false,
          detailError: null,
          streams: {},
          error: null,
        })
        openSource(sessionId)
      }

      const unbindSession = (sessionId) => {
        const count = owners.get(sessionId) || 0
        if (count <= 1) owners.delete(sessionId)
        else owners.set(sessionId, count - 1)
        if (owners.has(sessionId)) return
        if (state.activeSessionId !== sessionId) return
        const timer = setTimeout(() => {
          leaveTimers.delete(sessionId)
          if (owners.has(sessionId) || state.activeSessionId !== sessionId) return
          if (globalPanelOpen) {
            // Plugins/Settings replaced the conversation in the main slot. Keep
            // the session, SSE stream, pending state and active run alive; hide
            // the panel so it does not float over the other main panel.
            set({ drawerOpen: false })
            return
          }
          closeSource()
          detailSeq += 1
          set({
            activeSessionId: null,
            connection: 'idle',
            snapshot: null,
            drawerOpen: false,
            tab: 'run',
            selectedTaskId: null,
            detail: null,
            detailLoading: false,
            detailError: null,
            streams: {},
            error: null,
          })
        }, 300)
        leaveTimers.set(sessionId, timer)
      }

      const updatePrefs = (patch) => {
        const prefs = { ...state.prefs, ...patch }
        savePrefs(prefs)
        set({ prefs })
      }

      const store = {
        getState,
        subscribe,
        effective,
        tierCaps,
        bindSession,
        unbindSession,
        openDrawer() {
          if (!state.activeSessionId) return
          set({ drawerOpen: true })
        },
        toggleDrawer(sessionId) {
          if (!sessionId || state.activeSessionId !== sessionId) return
          set({ drawerOpen: !state.drawerOpen })
        },
        closeDrawer() {
          set({ drawerOpen: false })
        },
        setTab(tab) {
          set({ tab })
        },
        dismissError() {
          if (errorTimer) clearTimeout(errorTimer)
          errorTimer = null
          set({ error: null })
        },
        showError,

        setAutoSuggest(enabled) {
          updatePrefs({ autoSuggest: enabled })
          hostSynced.autoSuggest = true
          void runAction('setAutoSuggest', { enabled }).then((result) => {
            if (!result) hostSynced.autoSuggest = false
          })
        },
        setDebug(enabled) {
          updatePrefs({ debug: enabled })
          hostSynced.debug = true
          void runAction('setDebug', { enabled }).then((result) => {
            if (!result) hostSynced.debug = false
          })
        },
        setPreferredTier(tier) {
          updatePrefs({ preferredTier: tier })
        },
        setXqcValidatorDefault(enabled) {
          updatePrefs({ xqcValidator: enabled })
        },
        setSummaryModeDefault(mode) {
          updatePrefs({ summaryMode: mode })
        },

        async preparePending(taskText) {
          const result = await runAction('prepare', { taskText })
          const pending = result && result.pending ? result.pending : null
          if (pending && state.snapshot && state.activeSessionId) {
            set({
              snapshot: { ...state.snapshot, pending },
            })
          }
          return result
        },
        async startStressTest() {
          const result = await runAction('stressTest', {})
          if (result) {
            set({
              tab: 'run',
              drawerOpen: true,
              selectedTaskId: null,
              detail: null,
              detailLoading: false,
              detailError: null,
              streams: {},
            })
          }
          return result
        },
        async confirmPending(pendingId, mode, options = {}) {
          const pref = effective()
          const pendingBefore = state.snapshot && state.snapshot.pending
          const clearDraft = Boolean(
            pendingBefore
            && pendingBefore.id === pendingId
            && pendingBefore.source === 'draft',
          )
          const xqcValidator = typeof options.xqcValidator === 'boolean' ? options.xqcValidator : pref.xqcValidator
          const summaryMode = options.summaryMode === 'strict' || options.summaryMode === 'compensating'
            ? options.summaryMode
            : pref.summaryMode
          const budgetLimit = options.budgetLimit === undefined ? null : options.budgetLimit
          updatePrefs({ preferredTier: mode, xqcValidator, summaryMode })
          const result = await runAction('confirm', {
            pendingId,
            mode,
            xqcValidator,
            summaryMode,
            budgetLimit,
          })
          if (result) {
            const snapshot = state.snapshot
            set({
              snapshot: snapshot && snapshot.pending && snapshot.pending.id === pendingId
                ? { ...snapshot, pending: null }
                : snapshot,
              tab: 'run',
              drawerOpen: true,
              draftClearToken: clearDraft ? state.draftClearToken + 1 : state.draftClearToken,
            })
          }
          return result
        },
        async cancelPending(pendingId) {
          const result = await runAction('cancelPending', { pendingId })
          if (result) {
            const snapshot = state.snapshot
            set({
              snapshot: snapshot && snapshot.pending && snapshot.pending.id === pendingId
                ? { ...snapshot, pending: null }
                : snapshot,
            })
          }
          return result
        },
        async switchTier(swarmId, mode) {
          const pref = effective()
          updatePrefs({ preferredTier: mode })
          return runAction('switchTier', { swarmId, mode, xqcValidator: pref.xqcValidator })
        },
        async setValidator(swarmId, enabled) {
          updatePrefs({ xqcValidator: enabled })
          return runAction('setValidator', { swarmId, enabled })
        },
        async setBudget(swarmId, budgetLimit) {
          return runAction('setBudget', { swarmId, budgetLimit })
        },
        async setRunSummaryMode(swarmId, mode) {
          updatePrefs({ summaryMode: mode })
          return runAction('setSummaryMode', { swarmId, mode })
        },
        async switchPlan(swarmId, candidateId) {
          detailSeq += 1
          set({ selectedTaskId: null, detail: null, detailError: null, detailLoading: false })
          return runAction('switchPlan', { swarmId, candidateId })
        },
        async addTask(swarmId, task) {
          return runAction('addTask', { swarmId, task })
        },
        async updateTask(swarmId, taskId, task) {
          return runAction('updateTask', { swarmId, taskId, task })
        },
        async deleteTask(swarmId, taskId) {
          if (state.selectedTaskId === taskId) {
            detailSeq += 1
            set({ selectedTaskId: null, detail: null, detailError: null, detailLoading: false })
          }
          return runAction('deleteTask', { swarmId, taskId })
        },
        async rerunTask(swarmId, taskId) {
          if (state.selectedTaskId === taskId) {
            detailRequestSeq += 1
            set({ detail: null, detailError: null, detailLoading: false })
          }
          return runAction('rerunTask', { swarmId, taskId })
        },
        async wakeTask(swarmId, taskId) {
          return runAction('wakeTask', { swarmId, taskId })
        },
        async cancelTask(swarmId, taskId) {
          return runAction('cancelTask', { swarmId, taskId })
        },
        async emergencyStop(swarmId) {
          return runAction('emergencyStop', { swarmId })
        },
        selectTask(taskId) {
          detailSeq += 1
          detailRequestSeq += 1
          if (!taskId) {
            set({ selectedTaskId: null, detail: null, detailError: null, detailLoading: false })
            return
          }
          set({ selectedTaskId: taskId, detail: null, detailError: null, detailLoading: false })
        },
        async loadTaskDetail(taskId) {
          const snap = state.snapshot
          const run = snap?.state
          if (!run) return
          const task = run.tasks.find((entry) => entry.id === taskId)
          if (!task) return
          if (state.detail && state.detail.id === taskId) return
          const request = ++detailRequestSeq
          set({ detailLoading: true, detailError: null })
          try {
            const value = await apiPost('taskDetail', {
              sessionId: state.activeSessionId,
              swarmId: run.id,
              taskId,
            })
            if (request === detailRequestSeq && state.selectedTaskId === taskId) {
              set({ detail: value.task, detailLoading: false, detailError: null })
            }
          } catch (error) {
            if (request === detailRequestSeq && state.selectedTaskId === taskId) {
              set({ detailLoading: false, detailError: error.message })
            }
          }
        },
      }
      return store
    }

    const store = createStore()

    function useStore() {
      return useSyncExternalStore(store.subscribe, store.getState, store.getState)
    }

    // -----------------------------------------------------------------------
    // Formatting helpers
    // -----------------------------------------------------------------------

    function fmtInt(value) {
      const number = Number(value)
      return Number.isFinite(number) ? Math.round(number).toLocaleString() : '0'
    }

    function fmtCompactTokens(value) {
      const number = Number(value) || 0
      if (number >= 1000000) return `${(number / 1000000).toFixed(2)}M`
      if (number >= 1000) return `${(number / 1000).toFixed(1)}k`
      return String(Math.round(number))
    }

    function fmtClock(ms) {
      const total = Math.max(0, Math.ceil(ms / 1000))
      const minutes = Math.floor(total / 60)
      const seconds = total % 60
      return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
    }

    function fmtDate(ts) {
      if (!ts) return '—'
      try {
        return new Date(ts).toLocaleString()
      } catch {
        return '—'
      }
    }

    function tierName(t, tier) {
      return t(TIER_NAME_KEYS[tier] || tier)
    }

    function tierDesc(t, tier) {
      return t(TIER_DESC_KEYS[tier] || 'tier.balance.desc')
    }

    function planTitle(t, candidate) {
      if (!candidate) return ''
      if (candidate.degraded) return t('plan.fallbackName')
      return `${t(PLAN_KIND_KEYS[candidate.kind] || candidate.kind)}: ${candidate.title}`
    }

    function riskLabel(t, risk) {
      return t(`risk.${risk}`)
    }

    function shortText(value, max = 96) {
      const flat = String(value || '').replace(/\s+/g, ' ').trim()
      return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
    }

    function fmtTimeOfDay(ts) {
      if (!Number.isFinite(ts) || ts <= 0) return ''
      try {
        return new Date(ts).toLocaleTimeString([], {
          hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
        })
      } catch {
        return ''
      }
    }

    function formatElapsed(start, now, end) {
      if (!Number.isFinite(start) || start <= 0) return '—'
      const to = Number.isFinite(end) && end > 0 ? end : now
      const seconds = Math.max(0, Math.round((to - start) / 1000))
      const hours = Math.floor(seconds / 3600)
      const minutes = Math.floor((seconds % 3600) / 60)
      const rest = seconds % 60
      return hours > 0
        ? `${hours}:${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
        : `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
    }

    function runPhaseKey(run) {
      if (!run) return 'queued'
      if (run.status === 'evaluating') return 'planning'
      if (run.status === 'summarizing') return 'summarizing'
      if (run.status === 'completed') return 'completed'
      if (run.status === 'cancelled') return 'cancelled'
      if (run.status === 'failed') return 'failed'
      if (run.counts.validating > 0) return 'verifying'
      if (run.counts.running > 0) return 'running'
      if (run.counts.queued > 0 || run.counts.sleeping > 0) return 'queued'
      return 'finishing'
    }

    function phaseHintKey(run) {
      return `mission.${runPhaseKey(run)}Hint`
    }

    function filterTasksBy(tasks, filter) {
      if (filter === 'active') return tasks.filter((task) => task.status === 'running' || task.status === 'validating')
      if (filter === 'waiting') return tasks.filter((task) => task.status === 'queued' || task.status === 'sleeping')
      if (filter === 'done') return tasks.filter((task) => task.status === 'completed')
      if (filter === 'issues') return tasks.filter((task) => task.status === 'failed')
      return tasks
    }

    function buildActivity(t, run) {
      if (!run) return []
      const events = []
      const push = (at, kind, title, detail = '', taskId = null) => {
        if (!Number.isFinite(at) || at <= 0) return
        events.push({
          key: `${kind}-${at}-${taskId || 'run'}-${events.length}`,
          at,
          kind,
          title,
          detail,
          taskId,
        })
      }
      if (run.startedAt) push(run.startedAt, 'info', t('event.runStarted'))
      if (run.evalFinishedAt) {
        if (run.degradedEvaluation) {
          push(run.evalFinishedAt, 'warning', t('event.evalDegraded'), shortText(run.evalError || '', 110))
        } else {
          const selected = (run.candidates || []).find((candidate) => candidate.id === run.selectedCandidateId)
          push(run.evalFinishedAt, 'plan', t('event.planSelected'), selected ? planTitle(t, selected) : '')
        }
      }
      for (const task of run.tasks || []) {
        if (task.startedAt) {
          const attempt = task.attempts > 1 ? ` · ${t('event.attempts', { n: task.attempts })}` : ''
          push(task.startedAt, 'running', t('event.agentStarted'), `${task.title}${attempt}`, task.id)
        }
        if (task.validation && task.validation.reviewedAt) {
          const risk = riskLabel(t, task.validation.hallucinationRisk)
          push(task.validation.reviewedAt, 'info', t('event.validationDone'), `${task.title} · ${t('task.validatorRisk')} ${risk}`, task.id)
        }
        if (task.finishedAt) {
          const failed = task.status === 'failed'
          const attempt = task.attempts > 1 ? ` · ${t('event.attempts', { n: task.attempts })}` : ''
          const reason = failed && task.error ? ` — ${shortText(task.error, 80)}` : ''
          push(
            task.finishedAt,
            failed ? (task.canceled ? 'muted' : 'error') : 'success',
            failed ? t('event.agentFailed') : t('event.agentCompleted'),
            `${task.title}${reason}${attempt}`,
            task.id,
          )
        }
      }
      for (const alert of run.alerts || []) {
        if (alert.code === 'stress-test') continue
        push(
          alert.at,
          alert.level === 'error' ? 'error' : 'warning',
          t('event.alert'),
          shortText(alert.message || '', 130),
        )
      }
      if (run.summaryAt) {
        push(
          run.summaryAt,
          run.summaryFallback ? 'warning' : 'success',
          run.summaryFallback ? t('event.summaryFallback') : t('event.summaryReady'),
        )
      }
      if (run.finishedAt) {
        push(
          run.finishedAt,
          run.status === 'completed' ? 'success' : 'muted',
          t('event.runFinished'),
          t(`phase.${runPhaseKey(run)}`),
        )
      }
      return events.sort((left, right) => right.at - left.at || left.key.localeCompare(right.key))
    }

    function parsePreferenceEstimate(pending, tier, xqcValidator) {
      const costs = pending?.estimates?.tiers
      if (!costs) return null
      if (tier === 'xqc') {
        const value = xqcValidator ? costs.xqc?.on : costs.xqc?.off
        return Number.isFinite(value) ? value : null
      }
      return Number.isFinite(costs[tier]) ? costs[tier] : null
    }

    // -----------------------------------------------------------------------
    // Icons and small shared hooks
    // -----------------------------------------------------------------------

    function IconSwarm() {
      return h('svg', {
        className: 'swrm-icon', width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
      },
      h('circle', { cx: 12, cy: 12, r: 2.6 }),
      h('circle', { cx: 5, cy: 5, r: 1.7 }),
      h('circle', { cx: 19, cy: 5, r: 1.7 }),
      h('circle', { cx: 5, cy: 19, r: 1.7 }),
      h('circle', { cx: 19, cy: 19, r: 1.7 }),
      h('path', { d: 'M6.2 6.2 10.1 10.1M17.8 6.2 13.9 10.1M6.2 17.8 10.1 13.9M17.8 17.8 13.9 13.9' }))
    }

    function IconClose() {
      return h('svg', {
        width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: 2, strokeLinecap: 'round', 'aria-hidden': true,
      }, h('path', { d: 'M5 5l14 14M19 5 5 19' }))
    }

    function useNow(active, interval = 1000) {
      const [now, setNow] = useState(() => Date.now())
      useEffect(() => {
        if (!active) return undefined
        setNow(Date.now())
        const timer = setInterval(() => setNow(Date.now()), interval)
        return () => clearInterval(timer)
      }, [active, interval])
      return now
    }

    function Switch({ checked, onChange, label, disabled = false }) {
      return h('button', {
        type: 'button',
        role: 'switch',
        'aria-checked': checked,
        'aria-label': label,
        disabled,
        className: `swrm-switch${checked ? ' is-on' : ''}`,
        onClick: () => {
          if (!disabled) onChange(!checked)
        },
      }, h('span', { className: 'swrm-switch-knob', 'aria-hidden': true }))
    }

    function Spinner() {
      return h('span', { className: 'swrm-spinner', 'aria-hidden': true })
    }

    function StatusDot({ status }) {
      return h('span', { className: 'swrm-dot', 'data-status': status, 'aria-hidden': true })
    }

    // -----------------------------------------------------------------------
    // Composer button
    // -----------------------------------------------------------------------

    function SwarmButton({ sessionId, t, useInput, inputActions }) {
      const state = useStore()
      const draft = useInput((input) => (input && typeof input.draft === 'string' ? input.draft : ''))
      const draftTokenRef = useRef({ sessionId, token: state.draftClearToken })
      const preparingRef = useRef(false)
      useEffect(() => {
        if (!sessionId) return undefined
        store.bindSession(sessionId)
        return () => store.unbindSession(sessionId)
      }, [sessionId])
      useEffect(() => {
        if (draftTokenRef.current.sessionId !== sessionId) {
          draftTokenRef.current = { sessionId, token: state.draftClearToken }
          return
        }
        if (state.draftClearToken <= draftTokenRef.current.token) return
        draftTokenRef.current = { sessionId, token: state.draftClearToken }
        if (state.activeSessionId !== sessionId) return
        try {
          inputActions?.setDraft?.('')
          inputActions?.persistDraft?.()
        } catch {
          // Clearing a consumed composer draft is a convenience, never a blocker.
        }
      }, [state.draftClearToken, state.activeSessionId, sessionId, inputActions])
      const active = Boolean(state.snapshot && state.snapshot.active)
      const pending = Boolean(state.snapshot && state.snapshot.pending)
      const expanded = state.activeSessionId === sessionId && state.drawerOpen
      const draftText = typeof draft === 'string' ? draft.trim() : ''
      const invokeFromDraft = !active && !pending && draftText.length > 0
      const primaryLabel = invokeFromDraft
        ? t('trigger.smart')
        : expanded ? t('drawer.collapse') : t('openPanel')
      const label = [primaryLabel, active ? t('trigger.busy') : '', pending ? t('trigger.pending') : '']
        .filter(Boolean).join(' — ')
      const openOrInvoke = async () => {
        if (!sessionId || state.activeSessionId !== sessionId) return
        if (active || pending) {
          if (state.drawerOpen) store.closeDrawer()
          else store.openDrawer()
          return
        }
        if (invokeFromDraft) {
          if (preparingRef.current) return
          preparingRef.current = true
          store.openDrawer()
          try {
            await store.preparePending(draftText)
          } finally {
            preparingRef.current = false
          }
          return
        }
        if (state.drawerOpen) {
          store.closeDrawer()
          return
        }
        store.openDrawer()
      }
      return h('button', {
        type: 'button',
        className: 'swrm-trigger',
        'data-active': active ? 'true' : 'false',
        title: primaryLabel,
        'aria-label': label,
        'aria-haspopup': 'dialog',
        'aria-expanded': expanded,
        'aria-controls': expanded ? 'swrm-drawer' : undefined,
        onClick: openOrInvoke,
      },
      h(IconSwarm),
      h('span', { className: 'swrm-trigger-label' }, t('brand')),
      active ? h('span', { className: 'swrm-trigger-dot', title: t('trigger.busy'), 'aria-hidden': true }) : null,
      pending ? h('span', { className: 'swrm-trigger-pending', title: t('trigger.pending'), 'aria-hidden': true }, '!') : null)
    }

    // -----------------------------------------------------------------------
    // In-conversation live dock (conversation.input.dock)
    // -----------------------------------------------------------------------

    function RunDockView({ t, snapshot, now, dismissedRunId = null, onOpen, onDismiss }) {
      const run = snapshot && snapshot.state ? snapshot.state : null
      const active = Boolean(run && snapshot.active)
      const pending = Boolean(snapshot && snapshot.pending)
      if (!run || pending) return null
      const terminal = !active
      if (terminal && dismissedRunId === run.id) return null
      const events = buildActivity(t, run)
      const latest = events[0]
      const phase = runPhaseKey(run)
      const counts = run.counts
      const pieces = []
      if (counts.running > 0) pieces.push(t('dock.running', { n: counts.running }))
      if (counts.validating > 0) pieces.push(t('dock.reviewing', { n: counts.validating }))
      if (counts.queued > 0) pieces.push(t('dock.queued', { n: counts.queued }))
      if (counts.sleeping > 0) pieces.push(t('dock.sleeping', { n: counts.sleeping }))
      if (counts.total > 0) pieces.push(t('dock.done', { done: counts.completed, total: counts.total }))
      const attentionCount = (run.alerts || []).filter((alert) => alert.code !== 'stress-test').length
        + (run.tasks || []).filter((task) => task.status === 'failed' && !task.canceled).length
      const percent = counts.total > 0 ? Math.min(100, Math.round((counts.settled / counts.total) * 100)) : 0
      const openTab = active ? 'run' : 'output'
      const subtitle = latest
        ? `${latest.title}${latest.detail ? ` · ${shortText(latest.detail, 70)}` : ''}`
        : t(phaseHintKey(run))
      return h('section', {
        className: `swrm-live-dock is-${active ? 'active' : run.status}`,
        'aria-label': t('brand'),
      },
      h('button', {
        type: 'button',
        className: 'swrm-live-dock-main',
        onClick: () => onOpen(openTab),
        'aria-label': `${t('brand')} — ${t(`phase.${phase}`)} — ${t('dock.open')}`,
      },
      h('span', { className: 'swrm-live-dock-icon', 'aria-hidden': true },
        active
          ? ((run.status === 'evaluating' || run.status === 'summarizing') ? h(Spinner) : h(IconSwarm))
          : h(StatusDot, { status: run.status })),
      h('span', { className: 'swrm-live-dock-copy' },
        h('span', { className: 'swrm-live-dock-line' },
          h('span', { className: 'swrm-live-dock-kicker' }, t('brand')),
          h('span', { className: `swrm-live-dock-phase is-${run.status}` }, t(`phase.${phase}`)),
          h('span', { className: 'swrm-mode-chip swrm-live-dock-tier' }, tierName(t, run.mode)),
          attentionCount > 0
            ? h('span', { className: 'swrm-live-dock-attention' }, t('dock.attention', { n: attentionCount }))
            : null),
        h('span', { className: 'swrm-live-dock-sub' },
          pieces.length > 0 ? `${pieces.join(' · ')} — ${subtitle}` : subtitle),
        counts.total > 0
          ? h('span', {
            className: 'swrm-live-dock-bar',
            role: 'progressbar',
            'aria-valuemin': 0,
            'aria-valuemax': 100,
            'aria-valuenow': percent,
          }, h('span', { style: { width: `${percent}%` } }))
          : null),
      h('span', { className: 'swrm-live-dock-time' }, formatElapsed(run.startedAt, now, run.finishedAt))),
      h('div', { className: 'swrm-live-dock-actions' },
        h('button', {
          type: 'button',
          className: 'swrm-btn swrm-btn-small swrm-btn-secondary',
          onClick: () => onOpen(openTab),
        }, active ? t('dock.open') : t('dock.output')),
        terminal
          ? h('button', {
            type: 'button',
            className: 'swrm-icon-btn swrm-live-dock-close',
            'aria-label': t('dock.dismiss'),
            title: t('dock.dismiss'),
            onClick: () => onDismiss(run.id),
          }, h(IconClose))
          : null))
    }

    function LiveRunDock({ session, t }) {
      const state = useStore()
      const sessionId = session && session.id
      const snapshot = state.snapshot && state.snapshot.sessionId === sessionId ? state.snapshot : null
      const run = snapshot && snapshot.state ? snapshot.state : null
      const active = Boolean(run && snapshot.active)
      const now = useNow(active)
      const [dismissedRunId, setDismissedRunId] = useState(null)
      useEffect(() => {
        if (!sessionId) return undefined
        store.bindSession(sessionId)
        return () => store.unbindSession(sessionId)
      }, [sessionId])
      useEffect(() => {
        if (!run) return
        // A new run or a rerun of a dismissed run must bring the dock back.
        if (active || run.id !== dismissedRunId) setDismissedRunId(null)
      }, [run && run.id, active])
      return h(RunDockView, {
        t,
        snapshot,
        now,
        dismissedRunId,
        onOpen: (tab) => {
          store.setTab(tab)
          store.openDrawer()
        },
        onDismiss: (runId) => setDismissedRunId(runId),
      })
    }

    // -----------------------------------------------------------------------
    // Automatic confirmation modal
    // -----------------------------------------------------------------------

    function ConfirmModal({ t, snapshot, pending, prefs }) {
      const modalRef = useRef(null)
      const busyRef = useRef(false)
      const effective = store.effective()
      const preferred = effective.preferredTier
      const storedPreferred = prefs && prefs.preferredTier ? prefs.preferredTier : null
      const recommended = snapshot && snapshot.defaultTier ? snapshot.defaultTier : 'balance'
      const [xqcOn, setXqcOn] = useState(effective.xqcValidator)
      const [summaryMode, setSummaryMode] = useState(effective.summaryMode)
      const [budget, setBudget] = useState('')
      const [busy, setBusy] = useState(false)
      const caps = store.tierCaps()
      const updateXqc = (next) => {
        setXqcOn(next)
        store.setXqcValidatorDefault(next)
      }
      const updateSummary = (next) => {
        setSummaryMode(next)
        store.setSummaryModeDefault(next)
      }
      const choose = async (mode) => {
        if (busyRef.current) return
        let budgetLimit = null
        if (budget.trim()) {
          budgetLimit = Number(budget)
          if (!Number.isFinite(budgetLimit) || budgetLimit <= 0) {
            store.showError(t('launcher.budgetInvalid'))
            return
          }
        }
        busyRef.current = true
        setBusy(true)
        try {
          await store.confirmPending(pending.id, mode, {
            xqcValidator: xqcOn,
            summaryMode,
            budgetLimit,
          })
        } finally {
          busyRef.current = false
          setBusy(false)
        }
      }
      const cancel = async () => {
        if (busyRef.current) return
        busyRef.current = true
        setBusy(true)
        try {
          await store.cancelPending(pending.id)
        } finally {
          busyRef.current = false
          setBusy(false)
        }
      }

      useEffect(() => {
        const previousFocus = document.activeElement
        const modal = modalRef.current
        const focusables = () => {
          if (!modal) return []
          return [...modal.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])')]
        }
        const raf = requestAnimationFrame(() => {
          const node = modal && modal.querySelector(`[data-mode="${preferred}"]`)
          if (node) node.focus()
          else if (focusables()[0]) focusables()[0].focus()
        })
        const onKeyDown = (event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            cancel()
            return
          }
          if (event.key !== 'Tab') return
          const list = focusables()
          if (list.length === 0) return
          const current = list.indexOf(document.activeElement)
          if (event.shiftKey) {
            if (current <= 0) {
              event.preventDefault()
              list[list.length - 1].focus()
            }
          } else if (current === list.length - 1 || current === -1) {
            event.preventDefault()
            list[0].focus()
          }
        }
        document.addEventListener('keydown', onKeyDown, true)
        return () => {
          cancelAnimationFrame(raf)
          document.removeEventListener('keydown', onKeyDown, true)
          if (previousFocus && typeof previousFocus.focus === 'function') previousFocus.focus()
        }
        // The modal identity and preferred tier are the only inputs that should
        // re-run focus setup.
      }, [pending.id, preferred])

      const estimateLabel = (tier) => {
        const value = parsePreferenceEstimate(pending, tier, xqcOn)
        const amount = value === null ? '—' : fmtCompactTokens(value)
        if (tier === 'xqc') {
          return t(xqcOn ? 'modal.estimateXqcOn' : 'modal.estimateXqcOff', { tokens: amount })
        }
        return `${t('modal.estimateLabel')} ≈ ${amount}`
      }

      return h('div', {
        className: 'swrm-modal-backdrop',
        role: 'presentation',
        onMouseDown: (event) => {
          if (event.target === event.currentTarget && !busyRef.current) void cancel()
        },
      },
      h('section', {
        ref: modalRef,
        className: 'swrm-modal',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': 'swrm-confirm-title',
        'aria-busy': busy,
      },
      h('div', { className: 'swrm-modal-kicker' }, t('brand')),
      h('h2', { id: 'swrm-confirm-title', className: 'swrm-modal-title' }, t('modal.title')),
      h('p', { className: 'swrm-modal-subtitle' }, t('modal.subtitle')),
      Number.isFinite(snapshot.nativeSubagentLimit) && snapshot.nativeSubagentLimit < 64
        ? h('div', { className: 'swrm-alert is-warning' }, t('modal.nativeWarning', { limit: snapshot.nativeSubagentLimit }))
        : null,
      h('div', { className: 'swrm-modal-task' },
        h('div', { className: 'swrm-field-label' }, t('modal.task')),
        h('div', { className: 'swrm-preview' }, pending.taskPreview || '—')),
      h('div', { className: 'swrm-advanced' },
        h('div', { className: 'swrm-switch-row' },
          h('div', null,
            h('div', { className: 'swrm-field-label' }, t('modal.xqcValidatorLabel')),
            h('div', { className: 'swrm-field-hint' }, t('modal.xqcValidatorHint'))),
          h(Switch, {
            checked: xqcOn,
            onChange: updateXqc,
            disabled: busy,
            label: t('modal.xqcValidatorLabel'),
          })),
        h('div', { className: 'swrm-advanced-grid' },
          h('div', { className: 'swrm-field' },
            h('span', { className: 'swrm-field-label' }, t('modal.summaryModeLabel')),
            h('div', { className: 'swrm-pill-group swrm-pill-group-start' },
              ['strict', 'compensating'].map((mode) => h('button', {
                key: mode,
                type: 'button',
                className: `swrm-pill-btn${summaryMode === mode ? ' is-active' : ''}`,
                'aria-pressed': summaryMode === mode,
                disabled: busy,
                onClick: () => updateSummary(mode),
              }, t(SUMMARY_NAME_KEYS[mode]))))),
          h('label', { className: 'swrm-field' },
            h('span', { className: 'swrm-field-label' }, t('modal.budgetLabel')),
            h('input', {
              className: 'swrm-input',
              type: 'number',
              min: 1,
              step: 'any',
              inputMode: 'numeric',
              value: budget,
              maxLength: 12,
              disabled: busy,
              placeholder: t('drawer.budgetPlaceholder'),
              'aria-label': t('modal.budgetLabel'),
              onChange: (event) => setBudget(event.target.value),
            }),
            h('span', { className: 'swrm-field-hint' }, t('modal.budgetHint'))))),
      h('div', { className: 'swrm-tier-grid' },
        TIER_IDS.map((tier) => h('button', {
          key: tier,
          type: 'button',
          className: `swrm-tier-card${tier === preferred ? ' is-preferred' : ''}${tier === 'xqc' ? ' is-xqc' : ''}`,
          'data-mode': tier,
          disabled: busy,
          'aria-describedby': tier === 'xqc' ? 'swrm-xqc-warning' : undefined,
          onClick: () => choose(tier),
        },
        h('span', { className: 'swrm-tier-head' },
          h('span', { className: 'swrm-tier-name' }, tierName(t, tier)),
          h('span', { className: 'swrm-tier-badges' },
            tier === recommended ? h('span', { className: 'swrm-badge is-recommended' }, t('tier.recommended')) : null,
            storedPreferred === tier ? h('span', { className: 'swrm-badge is-preferred' }, t('tier.preferred')) : null)),
        h('span', { className: 'swrm-tier-cap' }, t('tier.cap', { cap: caps[tier] })),
        h('span', { className: 'swrm-tier-desc' }, tierDesc(t, tier)),
        tier === 'xqc'
          ? h('span', { className: 'swrm-tier-validator' }, t('tier.validatorNote', { state: t(xqcOn ? 'on' : 'off') }))
          : null,
        h('span', { className: 'swrm-tier-estimate' }, estimateLabel(tier)))))
        ,
      h('div', { id: 'swrm-xqc-warning', className: 'swrm-xqc-warning', role: 'note' },
        h('strong', null, 'XQC'),
        h('span', null, ` ${t('modal.xqcWarning')}`)),
      h('p', { className: 'swrm-fineprint' }, t('modal.estimateNote')),
      h('div', { className: 'swrm-modal-footer' },
        h('button', { type: 'button', className: 'swrm-btn swrm-btn-ghost', disabled: busy, onClick: cancel }, t('modal.cancel')),
        h('span', { className: 'swrm-fineprint' }, t('modal.cancelHint')))))
    }

    function ErrorToast({ t, message }) {
      const text = message && message.startsWith('errors.') ? t(message) : message
      return h('div', { className: 'swrm-toast', role: 'alert' },
        h('div', { className: 'swrm-toast-head' },
          h('span', { className: 'swrm-toast-title' }, t('error')),
          h('button', {
            type: 'button',
            className: 'swrm-icon-btn',
            'aria-label': t('close'),
            onClick: () => store.dismissError(),
          }, h(IconClose))),
        h('div', { className: 'swrm-toast-body' }, text))
    }

    // -----------------------------------------------------------------------
    // Side panel shell
    // -----------------------------------------------------------------------

    function Drawer({ t, state, snapshot }) {
      const closeRef = useRef(null)
      useEffect(() => {
        closeRef.current?.focus?.()
      }, [])
      const connectionLabel = state.connection === 'reconnecting'
        ? t('drawer.connection.reconnecting')
        : state.connection === 'offline'
          ? t('drawer.connection.offline')
          : ''
      const tabs = ['run', 'plan', 'output', 'history', 'prefs']
      const run = snapshot && snapshot.state ? snapshot.state : null
      const tabBadge = (tab) => {
        if (tab === 'run' && snapshot && snapshot.active) return { dot: true }
        if (tab === 'output' && run && run.counts && run.counts.completed > 0) {
          return { count: run.counts.completed }
        }
        if (tab === 'history' && snapshot && snapshot.history && snapshot.history.length > 0) {
          return { count: snapshot.history.length }
        }
        return null
      }
      return h('aside', {
        id: 'swrm-drawer',
        className: 'swrm-drawer',
        role: 'dialog',
        'aria-label': t('drawer.title'),
      },
      h('header', { className: 'swrm-drawer-head' },
        h('div', { className: 'swrm-drawer-heading' },
          h('div', { className: 'swrm-drawer-title' }, h(IconSwarm), h('span', null, t('drawer.title'))),
          h('div', { className: 'swrm-drawer-sub' }, t('drawer.subtitle')),
          h('div', { className: 'swrm-drawer-warning', title: t('drawer.switchWarning') }, t('drawer.switchWarning'))),
        h('button', {
          ref: closeRef,
          type: 'button',
          className: 'swrm-btn swrm-btn-small swrm-btn-secondary swrm-collapse',
          'aria-label': t('drawer.collapse'),
          title: t('drawer.collapse'),
          onClick: () => store.closeDrawer(),
        }, h(IconClose), h('span', null, t('drawer.collapse')))),
      connectionLabel
        ? h('div', { className: 'swrm-conn-banner', role: 'status' }, connectionLabel)
        : null,
      h('div', { className: 'swrm-tabs', role: 'tablist', 'aria-label': t('brand') },
        tabs.map((tab) => h('button', {
          key: tab,
          type: 'button',
          role: 'tab',
          'aria-selected': state.tab === tab,
          className: `swrm-tab${state.tab === tab ? ' is-active' : ''}`,
          onClick: () => store.setTab(tab),
        },
        h('span', { className: 'swrm-tab-label' }, t(`tab.${tab}`)),
        tabBadge(tab)?.dot ? h('span', { className: 'swrm-tab-dot', 'aria-hidden': true }) : null,
        tabBadge(tab)?.count
          ? h('span', { className: 'swrm-tab-count', 'aria-hidden': true },
            tabBadge(tab).count > 99 ? '99+' : String(tabBadge(tab).count))
          : null))),
      h('div', { className: 'swrm-body' },
        !snapshot
          ? h('div', { className: 'swrm-empty' }, h(Spinner), h('span', null, t('loading')))
          : state.tab === 'run'
            ? h(RunTab, { key: run ? run.id : 'idle', t, snapshot, ui: state })
            : state.tab === 'plan'
              ? h(PlanTab, { t, snapshot, ui: state })
              : state.tab === 'output'
                ? h(OutputTab, { t, snapshot, ui: state })
                : state.tab === 'history'
                  ? h(HistoryTab, { t, snapshot })
                  : h(PrefsTab, { t, snapshot, ui: state })))
    }

    // -----------------------------------------------------------------------
    // Run tab
    // -----------------------------------------------------------------------

    function sortTasksForList(tasks) {
      const priority = { running: 0, validating: 1, sleeping: 2, queued: 3, failed: 4, completed: 5 }
      return [...tasks].sort((left, right) => {
        const diff = (priority[left.status] ?? 9) - (priority[right.status] ?? 9)
        return diff !== 0 ? diff : 0
      })
    }

    function phaseLabel(t, task) {
      if (task.phase === 'starting') return t('task.phase.starting')
      if (task.phase === 'generating') return t('task.phase.generating')
      if (task.phase === 'cancelling') return t('task.phase.cancelling')
      return t(`task.status.${task.status}`)
    }

    function flagsText(t, validation) {
      if (!validation) return ''
      return [
        `${t('task.validatorOffTopic')}:${validation.offTopic ? t('yes') : t('no')}`,
        `${t('task.validatorRisk')}:${riskLabel(t, validation.hallucinationRisk)}`,
        `${t('task.validatorFormat')}:${validation.formatOk ? t('format.ok') : t('format.issue')}`,
      ].join(' · ')
    }

    function taskMeta(t, task, now) {
      if (task.status === 'sleeping') {
        const sleep = task.sleep || {}
        if (sleep.paused || !sleep.retryAt) {
          return t('task.sleepingPaused', { reason: sleep.reason || t('unknown') })
        }
        return t('task.sleeping', {
          time: fmtClock(sleep.retryAt - now),
          reason: sleep.reason || t('unknown'),
        })
      }
      if (task.status === 'queued') {
        return task.dependsOn && task.dependsOn.length > 0
          ? t('task.deps', { deps: task.dependsOn.join(', ') })
          : t('task.status.queued')
      }
      if (task.status === 'running') return phaseLabel(t, task)
      if (task.status === 'validating') return t('task.status.validating')
      if (task.status === 'completed') {
        return flagsText(t, task.validation) || t('task.status.completed')
      }
      if (task.status === 'failed') {
        return task.canceled
          ? (task.error || t('task.cancel'))
          : `${task.error || t('task.status.failed')}${task.attempts > 1 ? ` · ${t('task.retryCount', { attempt: task.attempts })}` : ''}`
      }
      return ''
    }

    function StressTestCard({ t, nativeLimit, disabled = false }) {
      const [busy, setBusy] = useState(false)
      const limitKnown = Number.isFinite(nativeLimit)
      const limitLow = limitKnown && nativeLimit < 64
      const blocked = disabled || limitLow || busy
      const start = async () => {
        if (blocked) return
        if (!window.confirm(t('stress.confirm'))) return
        setBusy(true)
        try {
          await store.startStressTest()
        } finally {
          setBusy(false)
        }
      }
      return h('section', { className: 'swrm-card swrm-stress-card' },
        h('div', { className: 'swrm-card-head' },
          h('div', { className: 'swrm-card-title' }, t('stress.title'))),
        h('p', { className: 'swrm-note' }, t('stress.desc')),
        h('p', { className: 'swrm-fineprint' }, t('stress.cost')),
        limitLow
          ? h('div', { className: 'swrm-alert is-warning' }, t('stress.nativeLow', { limit: nativeLimit }))
          : null,
        disabled ? h('p', { className: 'swrm-fineprint' }, t('stress.busy')) : null,
        h('div', { className: 'swrm-guide-foot' },
          h('button', {
            type: 'button',
            className: 'swrm-btn swrm-btn-small swrm-btn-secondary',
            disabled: blocked,
            onClick: () => { void start() },
          }, busy ? t('busy') : t('stress.start'))))
    }

    function StatusCard({ t, snapshot, run }) {
      const now = useNow(Boolean(run && snapshot.active), 1000)
      const selectedCandidate = (run.candidates || []).find((candidate) => candidate.id === run.selectedCandidateId)
      const phase = runPhaseKey(run)
      const total = run.counts.total
      const settled = run.counts.settled
      const percent = total > 0 ? Math.min(100, Math.round((settled / total) * 100)) : 0
      const emergency = () => {
        if (window.confirm(t('run.emergencyConfirm'))) void store.emergencyStop(run.id)
      }
      const stats = [
        { key: 'active', label: t('mission.active'), value: `${run.activeWorkers} / ${run.targetConcurrency}` },
        { key: 'done', label: t('mission.completed'), value: `${run.counts.completed} / ${total}` },
        { key: 'tokens', label: t('mission.tokens'), value: fmtCompactTokens(run.tokens.total.total) },
        { key: 'elapsed', label: t('mission.elapsed'), value: formatElapsed(run.startedAt, now, run.finishedAt) },
      ]
      return h('section', { className: `swrm-card swrm-mission is-${run.status}` },
        h('div', { className: 'swrm-mission-top' },
          h('div', { className: 'swrm-mission-heading' },
            h('div', { className: 'swrm-mission-kicker' }, t('mission.kicker')),
            h('div', { className: 'swrm-mission-status' },
              h('span', { className: `swrm-status-pill is-${run.status}` },
                (run.status === 'evaluating' || run.status === 'summarizing') ? h(Spinner) : h(StatusDot, { status: run.status }),
                t(`phase.${phase}`)),
              h('span', { className: 'swrm-mode-chip' }, tierName(t, run.mode)),
              h('span', { className: 'swrm-mode-chip' }, t(`summary.${run.summaryMode}`)),
              run.mode === 'xqc'
                ? h('span', { className: 'swrm-mode-chip' }, run.validatorEnabled ? t('mission.validatorOn') : t('mission.validatorOff'))
                : null,
              run.stressTest ? h('span', { className: 'swrm-mode-chip swrm-stress-chip' }, t('stress.badge')) : null,
              run.budgetHalted ? h('span', { className: 'swrm-status-pill is-failed' }, t('run.budgetHalted')) : null)),
          snapshot.active
            ? h('button', {
              type: 'button',
              className: 'swrm-btn swrm-btn-danger swrm-btn-small swrm-mission-stop',
              onClick: emergency,
            }, t('run.emergency'))
            : run.summary
              ? h('button', {
                type: 'button',
                className: 'swrm-btn swrm-btn-primary swrm-btn-small swrm-mission-stop',
                onClick: () => store.setTab('output'),
              }, t('dock.output'))
              : null),
        h('div', { className: 'swrm-mission-task', title: run.taskPreview }, run.taskPreview),
        h('div', { className: 'swrm-mission-hint-row' },
          h('p', { className: 'swrm-mission-hint' }, t(phaseHintKey(run))),
          selectedCandidate
            ? h('span', { className: 'swrm-mission-plan' }, `${t('mission.currentPlan')} · ${shortText(planTitle(t, selectedCandidate), 52)}`)
            : null),
        h('div', { className: 'swrm-mission-stats' },
          stats.map((stat) => h('div', { key: stat.key, className: 'swrm-mission-stat' },
            h('span', { className: 'swrm-mission-stat-label' }, stat.label),
            h('span', { className: 'swrm-mission-stat-value' }, stat.value)))),
        total > 0
          ? h('div', { className: 'swrm-mission-progress-wrap' },
            h('div', { className: 'swrm-progress-meta' },
              h('span', null, t('run.progress', { settled, total })),
              h('span', null, `${percent}%`)),
            h('div', {
              className: 'swrm-progress swrm-mission-progress',
              role: 'progressbar',
              'aria-valuemin': 0,
              'aria-valuemax': 100,
              'aria-valuenow': percent,
            }, h('span', { style: { width: `${percent}%` } })))
          : (run.status === 'evaluating' || run.status === 'summarizing')
            ? h('div', { className: 'swrm-progress is-indeterminate swrm-mission-progress', role: 'progressbar' }, h('span', null))
            : null)
    }

    function AttentionStrip({ t, run, taskById, onSelect }) {
      const items = []
      for (const alert of run.alerts || []) {
        if (alert.code === 'stress-test') continue
        items.push({
          key: `alert-${alert.code}`,
          kind: alert.level === 'error' ? 'error' : 'warning',
          title: t('attention.alert'),
          text: alert.message || '',
        })
      }
      for (const task of run.tasks || []) {
        if (task.status !== 'failed' || task.canceled) continue
        items.push({
          key: `task-${task.id}`,
          kind: 'error',
          title: `${t('attention.taskFailed')} · ${task.title}`,
          text: task.error || '',
          taskId: task.id,
        })
      }
      if (items.length === 0) return null
      const shown = items.slice(0, 3)
      const canRerun = (task) => Boolean(task && task.status === 'failed'
        && (run.status === 'running' || run.status === 'completed'))
      return h('section', { className: 'swrm-attention', 'aria-label': t('attention.title') },
        h('div', { className: 'swrm-attention-head' },
          h('span', { className: 'swrm-attention-dot', 'aria-hidden': true }, '!'),
          h('span', { className: 'swrm-attention-title' }, t('attention.title')),
          h('span', { className: 'swrm-attention-count' }, String(items.length))),
        h('div', { className: 'swrm-attention-list' },
          shown.map((item) => h('div', { key: item.key, className: `swrm-attention-item is-${item.kind}` },
            h('div', { className: 'swrm-attention-copy' },
              h('div', { className: 'swrm-attention-item-title' }, item.title),
              item.text ? h('div', { className: 'swrm-attention-text' }, shortText(item.text, 150)) : null),
            h('div', { className: 'swrm-attention-actions' },
              item.taskId
                ? h('button', {
                  type: 'button',
                  className: 'swrm-mini-btn',
                  onClick: () => onSelect(item.taskId),
                }, t('attention.open'))
                : null,
              item.taskId && canRerun(taskById.get(item.taskId))
                ? h('button', {
                  type: 'button',
                  className: 'swrm-mini-btn is-primary',
                  onClick: () => { void store.rerunTask(run.id, item.taskId) },
                }, t('task.rerun'))
                : null)))),
        items.length > shown.length
          ? h('div', { className: 'swrm-attention-more' }, t('attention.more', { n: items.length - shown.length }))
          : null)
    }

    function ArtifactsRail({ t, run, onOpenPlan, onOpenOutput }) {
      const selected = (run.candidates || []).find((candidate) => candidate.id === run.selectedCandidateId)
      const summary = run.summary
      const total = run.counts.total
      const completed = run.counts.completed
      return h('section', { className: 'swrm-artifacts', 'aria-label': t('artifacts.title') },
        h('div', { className: 'swrm-section-head' },
          h('div', { className: 'swrm-card-title' }, t('artifacts.title')),
          h('span', { className: 'swrm-count-note' }, t('output.kicker'))),
        h('div', { className: 'swrm-artifact-grid' },
          h('button', { type: 'button', className: 'swrm-artifact', onClick: onOpenPlan },
            h('span', { className: 'swrm-artifact-kicker' }, 'PLAN'),
            h('span', { className: 'swrm-artifact-title' },
              selected ? shortText(planTitle(t, selected), 42) : t('artifacts.plan')),
            h('span', { className: 'swrm-artifact-meta' },
              selected ? t('artifacts.planMeta', { n: selected.subtasks.length }) : t('artifacts.planPending')),
            h('span', { className: 'swrm-artifact-arrow', 'aria-hidden': true }, '→')),
          h('button', { type: 'button', className: 'swrm-artifact', onClick: onOpenOutput },
            h('span', { className: 'swrm-artifact-kicker' }, 'WALKTHROUGH'),
            h('span', { className: 'swrm-artifact-title' }, t('artifacts.summary')),
            h('span', { className: 'swrm-artifact-meta' },
              summary ? t('artifacts.summaryMeta', { completed, total }) : t('artifacts.summaryPending')),
            h('span', { className: 'swrm-artifact-arrow', 'aria-hidden': true }, '→'))))
    }

    function LiveAgents({ t, run, tasks, now, ui, onSelect, onShowAll }) {
      const active = tasks
        .filter((task) => task.status === 'running' || task.status === 'validating' || task.status === 'sleeping')
        .sort((left, right) => {
          const priority = { running: 0, validating: 1, sleeping: 2 }
          return (priority[left.status] - priority[right.status]) || ((left.startedAt || 0) - (right.startedAt || 0))
        })
      const selected = active.find((task) => task.id === ui.selectedTaskId)
      let shown = active.slice(0, 4)
      if (selected && !shown.some((task) => task.id === selected.id)) {
        shown = [...shown.slice(0, 3), selected]
      }
      const streams = ui.streams || {}
      const activeNow = run.counts.running + run.counts.validating
      const emptyText = run.status === 'evaluating'
        ? t('live.planning')
        : run.status === 'summarizing'
          ? t('live.summarizing')
          : ['completed', 'cancelled', 'failed'].includes(run.status)
            ? t('live.ended')
            : run.counts.queued > 0 || run.counts.sleeping > 0
              ? t('mission.queuedHint')
              : t('live.empty')
      return h('section', { className: 'swrm-section swrm-live' },
        h('div', { className: 'swrm-section-head' },
          h('div', { className: 'swrm-live-title-wrap' },
            h('div', { className: 'swrm-card-title' }, t('live.title')),
            activeNow > 0 ? h('span', { className: 'swrm-live-pulse', 'aria-hidden': true }) : null,
            h('span', { className: 'swrm-count-note' }, active.length > 0
              ? t('dock.done', { done: run.counts.settled, total: run.counts.total })
              : '')),
          active.length > 4
            ? h('button', {
              type: 'button',
              className: 'swrm-mini-btn',
              onClick: onShowAll,
            }, t('live.showAll', { n: active.length }))
            : null),
        shown.length === 0
          ? h('div', { className: 'swrm-live-empty' },
            (run.status === 'evaluating' || run.status === 'summarizing') ? h(Spinner) : null,
            h('span', null, emptyText))
          : h('div', { className: 'swrm-live-grid' }, shown.map((task) => {
            const stream = streams[task.id]
            const selectedTask = task.id === ui.selectedTaskId
            const elapsed = formatElapsed(task.startedAt, now)
            const liveText = stream ? (stream.text || stream.reasoning || '') : ''
            const streamLine = task.status === 'sleeping'
              ? (task.sleep && task.sleep.retryAt && !task.sleep.paused
                ? t('live.retrying', { time: fmtClock(task.sleep.retryAt - now) })
                : (task.sleep?.reason || t('task.status.sleeping')))
              : task.status === 'validating'
                ? t('live.preReview')
                : liveText
                  ? shortText(liveText.slice(-220), 160)
                  : (run.mode === 'turbo' || run.mode === 'xqc') ? t('live.waiting') : t('live.noStream')
            return h('button', {
              key: task.id,
              type: 'button',
              className: `swrm-live-card${selectedTask ? ' is-selected' : ''}`,
              'aria-pressed': selectedTask,
              onClick: () => onSelect(task.id),
            },
            h('span', { className: 'swrm-live-top' },
              h('span', { className: 'swrm-live-state' }, h(StatusDot, { status: task.status }), h('span', null, phaseLabel(t, task))),
              h('span', { className: 'swrm-live-elapsed' }, elapsed)),
            h('span', { className: 'swrm-live-name' }, task.title),
            h('span', { className: 'swrm-live-stream' }, streamLine),
            h('span', { className: 'swrm-live-foot' },
              h('span', null, task.attempts > 1 ? t('live.attempt', { n: task.attempts }) : t(`task.status.${task.status}`)),
              h('span', null, fmtCompactTokens(task.tokens?.total || 0))))
          })))
    }

    function ActivityStream({ t, run, events, expanded, onToggle, onSelect }) {
      const visible = expanded ? events : events.slice(0, 6)
      const renderBody = (event) => h(React.Fragment, null,
        h('div', { className: 'swrm-event-top' },
          h('span', { className: 'swrm-event-title' }, event.title),
          h('time', { className: 'swrm-event-time' }, fmtTimeOfDay(event.at))),
        event.detail ? h('div', { className: 'swrm-event-detail' }, event.detail) : null)
      return h('section', { className: 'swrm-section swrm-activity' },
        h('div', { className: 'swrm-section-head' },
          h('div', { className: 'swrm-card-title' }, t('activity.title')),
          h('span', { className: 'swrm-count-note' }, t('activity.latest'))),
        events.length === 0
          ? h('p', { className: 'swrm-note' }, t('activity.empty'))
          : h(React.Fragment, null,
            h('ol', { className: 'swrm-event-list' }, visible.map((event) => h('li', {
              key: event.key,
              className: `swrm-event is-${event.kind}${event.taskId ? ' is-clickable' : ''}`,
            },
            h('span', { className: 'swrm-event-rail', 'aria-hidden': true }, h('span', { className: 'swrm-event-dot' })),
            event.taskId
              ? h('button', {
                type: 'button',
                className: 'swrm-event-body is-button',
                onClick: () => onSelect(event.taskId),
              }, renderBody(event))
              : h('div', { className: 'swrm-event-body' }, renderBody(event))))),
            events.length > 6
              ? h('button', {
                type: 'button',
                className: 'swrm-mini-btn swrm-activity-toggle',
                onClick: onToggle,
              }, expanded ? t('activity.less') : t('activity.more', { n: events.length }))
              : null))
    }

    function HealthFold({ t, run, open, onToggle }) {
      const metrics = run.metrics || {}
      const level = metrics.level || 'healthy'
      const sampled = Number.isFinite(metrics.sampledAt) && metrics.sampledAt > 0
      const errors = metrics.errorStats
      const summary = sampled
        ? t('health.summary', {
          heap: Math.round((metrics.heapRatio || 0) * 100),
          loop: Number(metrics.eventLoopP99Ms || 0).toFixed(1),
          rate: Math.round((errors?.errorRate || 0) * 100),
        })
        : t('metrics.waiting')
      return h('section', { className: `swrm-fold swrm-health${open ? ' is-open' : ''}` },
        h('button', {
          type: 'button',
          className: 'swrm-fold-head',
          'aria-expanded': open,
          onClick: onToggle,
        },
        h('span', { className: 'swrm-fold-chevron', 'aria-hidden': true }, open ? '▾' : '▸'),
        h('span', { className: 'swrm-fold-title' }, t('health.title')),
        h('span', { className: `swrm-level is-${level}` }, t(`metrics.level.${level}`))),
        h('div', { className: 'swrm-fold-summary' }, summary),
        open ? h('div', { className: 'swrm-fold-body' }, h(MetricsCard, { t, run })) : null)
    }

    function RunControls({ t, run, open, onToggle }) {
      const [budgetDraft, setBudgetDraft] = useState(run.budgetLimit ? String(run.budgetLimit) : '')
      useEffect(() => {
        setBudgetDraft(run.budgetLimit ? String(run.budgetLimit) : '')
      }, [run.id, run.budgetLimit])
      const runningNow = run.counts.running + run.counts.validating
      const validatorDisabled = ['completed', 'cancelled', 'failed', 'summarizing'].includes(run.status)
      const canEditBudget = !run.terminated && ['evaluating', 'running', 'completed'].includes(run.status)
      const budgetHaltedLive = run.budgetHalted && ['evaluating', 'running'].includes(run.status)
      const canSwitchTier = !run.terminated && run.status === 'running' && !run.budgetHalted
      const canSwitchSummary = !run.terminated && ['evaluating', 'running'].includes(run.status)
      const changeTier = (mode) => {
        if (!canSwitchTier || mode === run.mode) return
        if (window.confirm(t('run.changeTierConfirm'))) void store.switchTier(run.id, mode)
      }
      const applyBudget = () => {
        const raw = budgetDraft.trim()
        const limit = raw === '' ? null : Number(raw)
        if (limit !== null && (!Number.isFinite(limit) || limit <= 0)) {
          store.showError(t('launcher.budgetInvalid'))
          return
        }
        void store.setBudget(run.id, limit)
      }
      const summaryLine = [
        tierName(t, run.mode),
        t(SUMMARY_NAME_KEYS[run.summaryMode] || 'summary.strict'),
        run.budgetLimit ? `${t('run.budget')} ${fmtInt(run.budgetLimit)}` : t('run.budgetNone'),
        run.mode === 'xqc' ? (run.validatorEnabled ? t('mission.validatorOn') : t('mission.validatorOff')) : '',
      ].filter(Boolean).join(' · ')
      return h('section', { className: `swrm-fold swrm-controls${open ? ' is-open' : ''}` },
        h('button', {
          type: 'button',
          className: 'swrm-fold-head',
          'aria-expanded': open,
          onClick: onToggle,
        },
        h('span', { className: 'swrm-fold-chevron', 'aria-hidden': true }, open ? '▾' : '▸'),
        h('span', { className: 'swrm-fold-title' }, summaryLine),
        h('span', { className: 'swrm-fold-meta' }, t('controls.title'))),
        open ? h('div', { className: 'swrm-fold-body' },
          h('p', { className: 'swrm-fineprint' }, t('controls.hint')),
          run.mode === 'xqc'
            ? h('div', { className: 'swrm-switch-row' },
              h('div', null,
                h('div', { className: 'swrm-field-label' }, t('run.validatorSwitch')),
                h('div', { className: 'swrm-field-hint' },
                  run.validatorBroken ? t('run.validatorBroken') : t('run.validatorOnHint'))),
              h(Switch, {
                checked: Boolean(run.validatorEnabled),
                onChange: (next) => void store.setValidator(run.id, next),
                label: t('run.validatorSwitch'),
                disabled: validatorDisabled,
              }))
            : null,
          h('div', { className: 'swrm-policy-controls' },
            h('div', { className: 'swrm-policy-group' },
              h('span', { className: 'swrm-field-label' }, t('run.changeTier')),
              h('div', { className: 'swrm-pill-group swrm-pill-group-start' },
                TIER_IDS.map((mode) => h('button', {
                  key: mode,
                  type: 'button',
                  className: `swrm-pill-btn${run.mode === mode ? ' is-active' : ''}`,
                  'aria-pressed': run.mode === mode,
                  disabled: !canSwitchTier,
                  title: canSwitchTier ? t('run.changeTier') : t('run.tierDisabledHint'),
                  onClick: () => changeTier(mode),
                }, tierName(t, mode))))),
            h('div', { className: 'swrm-policy-group' },
              h('span', { className: 'swrm-field-label' }, t('run.summaryModeLabel')),
              h('div', { className: 'swrm-pill-group swrm-pill-group-start' },
                ['strict', 'compensating'].map((mode) => h('button', {
                  key: mode,
                  type: 'button',
                  className: `swrm-pill-btn${run.summaryMode === mode ? ' is-active' : ''}`,
                  'aria-pressed': run.summaryMode === mode,
                  disabled: !canSwitchSummary,
                  title: canSwitchSummary ? t('run.setSummaryMode') : t('run.summaryModeLocked'),
                  onClick: () => {
                    if (canSwitchSummary && mode !== run.summaryMode) void store.setRunSummaryMode(run.id, mode)
                  },
                }, t(SUMMARY_NAME_KEYS[mode])))))),
          run.nativeLimit < run.cap
            ? h('div', { className: 'swrm-alert is-warning' }, t('run.nativeClamp', { native: run.nativeLimit, cap: run.effectiveCap }))
            : null,
          h('div', { className: 'swrm-budget-row' },
            h('div', { className: 'swrm-budget-readout' },
              h('span', { className: 'swrm-kv-label' }, t('run.budget')),
              h('span', { className: 'swrm-kv-value' },
                run.budgetLimit
                  ? t('run.budgetValue', { total: fmtInt(run.tokens.total.total), limit: fmtInt(run.budgetLimit) })
                  : t('run.budgetNone'))),
            canEditBudget
              ? h('div', { className: 'swrm-budget-controls' },
                h('input', {
                  className: 'swrm-input swrm-budget-input',
                  type: 'number',
                  min: 1,
                  step: 'any',
                  inputMode: 'numeric',
                  value: budgetDraft,
                  'aria-label': t('run.budgetInputLabel'),
                  placeholder: t('drawer.budgetPlaceholder'),
                  onChange: (event) => setBudgetDraft(event.target.value),
                  onKeyDown: (event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      applyBudget()
                    }
                  },
                }),
                h('button', {
                  type: 'button',
                  className: 'swrm-btn swrm-btn-small swrm-btn-secondary',
                  onClick: applyBudget,
                }, t('run.setBudget')))
              : null),
          run.budgetHalted && !run.terminated
            ? h('p', { className: 'swrm-fineprint swrm-budget-hint' },
              t(budgetHaltedLive ? 'run.budgetRaiseHint' : 'run.budgetRerunHint'))
            : null,
          h('div', { className: 'swrm-control-kv-grid' },
            h('div', { className: 'swrm-kv' },
              h('span', { className: 'swrm-kv-label' }, t('history.peak')),
              h('span', { className: 'swrm-kv-value' }, fmtInt(run.peakActive))),
            h('div', { className: 'swrm-kv' },
              h('span', { className: 'swrm-kv-label' }, t('run.concurrencyLabel')),
              h('span', { className: 'swrm-kv-value' }, `${runningNow} / ${run.targetConcurrency} / ${run.effectiveCap}`)),
            h('div', { className: 'swrm-kv' },
              h('span', { className: 'swrm-kv-label' }, t('run.breaker')),
              h('span', { className: `swrm-kv-value is-${run.circuitBreaker?.state || 'closed'}` },
                t(`run.breaker.${run.circuitBreaker?.state || 'closed'}`)))))
        : null)
    }

    function OutputTab({ t, snapshot, ui }) {
      const run = snapshot.state
      if (!run) {
        return h('div', { className: 'swrm-empty swrm-empty-card' }, t('output.empty'))
      }
      const tasks = run.tasks || []
      const reports = tasks.filter((task) => task.status === 'completed')
      const selectedReport = reports.find((task) => task.id === ui.selectedTaskId) || null
      const total = run.counts.total
      const completed = run.counts.completed
      const waiting = run.status === 'evaluating' || run.status === 'running' || run.status === 'summarizing'
      return h('div', { className: 'swrm-stack swrm-output' },
        h('section', { className: 'swrm-card swrm-output-hero' },
          h('div', { className: 'swrm-output-top' },
            h('div', null,
              h('div', { className: 'swrm-mission-kicker' }, t('output.kicker')),
              h('div', { className: 'swrm-output-title' }, h(IconSwarm), h('span', null, t('output.title')))),
            h('div', { className: 'swrm-card-actions' },
              h('button', {
                type: 'button',
                className: 'swrm-btn swrm-btn-small swrm-btn-secondary',
                onClick: () => store.setTab('run'),
              }, t('output.backToRun')),
              h('button', {
                type: 'button',
                className: 'swrm-btn swrm-btn-small swrm-btn-secondary',
                onClick: () => store.setTab('plan'),
              }, t('output.plan')))),
          h('div', { className: 'swrm-output-task', title: run.taskPreview }, run.taskPreview),
          h('div', { className: 'swrm-output-meta' },
            h('span', { className: `swrm-status-pill is-${run.status}` }, t(`phase.${runPhaseKey(run)}`)),
            h('span', { className: 'swrm-mode-chip' }, tierName(t, run.mode)),
            h('span', { className: 'swrm-mode-chip' }, t(`summary.${run.summaryMode}`)),
            h('span', { className: 'swrm-count-note' }, t('artifacts.summaryMeta', { completed, total })))),
        run.summary
          ? h(SummaryCard, { t, run })
          : h('section', { className: 'swrm-card swrm-output-waiting' },
            h('div', { className: 'swrm-card-head' },
              waiting ? h(Spinner) : null,
              h('div', { className: 'swrm-card-title' }, t('output.waiting'))),
            h('p', { className: 'swrm-note' },
              run.status === 'summarizing'
                ? t('output.summarizingHint')
                : waiting
                  ? t('output.waitingHint')
                  : t('output.completedNoSummary'))),
        h('section', { className: 'swrm-section swrm-output-reports' },
          h('div', { className: 'swrm-section-head' },
            h('div', { className: 'swrm-card-title' }, t('output.reports')),
            h('span', { className: 'swrm-count-note' }, t('output.reportsMeta', { n: reports.length }))),
          h('p', { className: 'swrm-note' }, t('output.reportsHint')),
          reports.length > 0
            ? h(React.Fragment, null,
              h(VirtualTaskList, {
                t,
                run,
                tasks: reports,
                now: Date.now(),
                selectedTaskId: ui.selectedTaskId,
              }),
              selectedReport
                ? h('div', { id: 'swrm-agent-detail' }, h(TaskDetail, { t, run, task: selectedReport, ui }))
                : null)
            : h('div', { className: 'swrm-board-empty' }, t('output.noReports'))))
    }

    function RunTab({ t, snapshot, ui }) {
      const run = snapshot.state
      const tasks = run ? run.tasks || [] : []
      const now = useNow(Boolean(run && snapshot.active), 1000)
      const [filter, setFilter] = useState('all')
      const [activityExpanded, setActivityExpanded] = useState(false)
      const [controlsOpen, setControlsOpen] = useState(() => Boolean(run
        && (run.budgetHalted || run.validatorBroken || run.circuitBreaker?.state === 'open')))
      const [healthOpen, setHealthOpen] = useState(() => Boolean(run
        && (run.staticFallback || ['alert', 'emergency'].includes(run.metrics?.level))))
      const criticalControls = Boolean(run
        && (run.budgetHalted || run.validatorBroken || run.circuitBreaker?.state === 'open'))
      useEffect(() => {
        if (criticalControls) setControlsOpen(true)
      }, [criticalControls, run && run.id])
      const orderedTasks = useMemo(() => sortTasksForList(tasks), [run && run.id, tasks])
      const selectedTask = run && ui.selectedTaskId
        ? tasks.find((task) => task.id === ui.selectedTaskId) || null
        : null
      const events = useMemo(() => buildActivity(t, run), [
        run && run.id,
        run && run.status,
        run && run.evalFinishedAt,
        run && run.finishedAt,
        run && run.summaryAt,
        run && run.selectedCandidateId,
        run && run.degradedEvaluation,
        run && run.alerts,
        run && run.tasks,
        t,
      ])
      const filteredTasks = useMemo(() => filterTasksBy(orderedTasks, filter), [orderedTasks, filter])
      const taskById = useMemo(() => new Map(tasks.map((task) => [task.id, task])), [tasks])
      const isTerminal = Boolean(run && ['completed', 'cancelled', 'failed'].includes(run.status))

      if (!run) {
        return h('div', { className: 'swrm-stack' },
          h('section', { className: 'swrm-card swrm-guide' },
            h('div', { className: 'swrm-card-head' },
              h('div', { className: 'swrm-card-title' }, t('guide.title'))),
            h('p', { className: 'swrm-note' }, t('guide.body')),
            h('ol', { className: 'swrm-guide-steps' },
              h('li', null, t('guide.step1')),
              h('li', null, t('guide.step2')),
              h('li', null, t('guide.step3'))),
            h('p', { className: 'swrm-fineprint' }, t('guide.draftTip')),
            h('div', { className: 'swrm-guide-foot' },
              h('button', {
                type: 'button',
                className: 'swrm-btn swrm-btn-small swrm-btn-primary',
                onClick: () => void store.preparePending(),
              }, t('guide.useLatest')),
              h('button', {
                type: 'button',
                className: 'swrm-btn swrm-btn-small swrm-btn-secondary',
                onClick: () => store.setTab('prefs'),
              }, t('guide.openPrefs')))),
          h(StressTestCard, {
            t,
            nativeLimit: snapshot.nativeSubagentLimit,
            disabled: Boolean(snapshot.pending || snapshot.active),
          }))
      }

      const focusTask = (taskId, toggle = false) => {
        if (toggle && ui.selectedTaskId === taskId) {
          store.selectTask(null)
          return
        }
        store.selectTask(taskId)
        if (typeof document !== 'undefined') {
          setTimeout(() => {
            document.getElementById('swrm-agent-detail')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
          }, 60)
        }
      }
      const showAllActive = () => {
        setFilter('active')
        if (typeof document !== 'undefined') {
          setTimeout(() => {
            document.getElementById('swrm-board')?.scrollIntoView({ block: 'start', behavior: 'smooth' })
          }, 40)
        }
      }
      const filterCounts = {
        all: tasks.length,
        active: filterTasksBy(tasks, 'active').length,
        waiting: filterTasksBy(tasks, 'waiting').length,
        done: filterTasksBy(tasks, 'done').length,
        issues: filterTasksBy(tasks, 'issues').length,
      }
      const filters = [
        ['all', 'board.filter.all'],
        ['active', 'board.filter.active'],
        ['waiting', 'board.filter.waiting'],
        ['done', 'board.filter.done'],
        ['issues', 'board.filter.issues'],
      ]

      return h('div', { className: 'swrm-stack swrm-mission-stack' },
        h(StatusCard, { t, snapshot, run }),
        h(AttentionStrip, { t, run, taskById, onSelect: (taskId) => focusTask(taskId) }),
        h(RunControls, {
          t,
          run,
          open: controlsOpen,
          onToggle: () => setControlsOpen((value) => !value),
        }),
        h(LiveAgents, {
          t,
          run,
          tasks,
          now,
          ui,
          onSelect: (taskId) => focusTask(taskId, true),
          onShowAll: showAllActive,
        }),
        h(ActivityStream, {
          t,
          run,
          events,
          expanded: activityExpanded,
          onToggle: () => setActivityExpanded((value) => !value),
          onSelect: (taskId) => focusTask(taskId),
        }),
        h(ArtifactsRail, {
          t,
          run,
          onOpenPlan: () => store.setTab('plan'),
          onOpenOutput: () => store.setTab('output'),
        }),
        tasks.length > 0
          ? h('section', { className: 'swrm-section swrm-board', id: 'swrm-board' },
            h('div', { className: 'swrm-section-head' },
              h('div', { className: 'swrm-card-title' }, t('board.title')),
              h('span', { className: 'swrm-count-note' }, `${filteredTasks.length} / ${tasks.length}`)),
            h('div', { className: 'swrm-filter-bar', role: 'tablist', 'aria-label': t('board.title') },
              filters.map(([key, labelKey]) => h('button', {
                key,
                type: 'button',
                role: 'tab',
                'aria-selected': filter === key,
                className: `swrm-filter-chip${filter === key ? ' is-active' : ''}`,
                onClick: () => setFilter(key),
              }, h('span', null, t(labelKey)), h('span', { className: 'swrm-filter-count' }, String(filterCounts[key]))))),
            filteredTasks.length > 0
              ? h(VirtualTaskList, {
                t,
                run,
                tasks: filteredTasks,
                now,
                selectedTaskId: ui.selectedTaskId,
              })
              : h('div', { className: 'swrm-board-empty' }, t('board.empty')),
            selectedTask
              ? h('div', { id: 'swrm-agent-detail' }, h(TaskDetail, { t, run, task: selectedTask, ui }))
              : null)
          : null,
        h(HealthFold, {
          t,
          run,
          open: healthOpen,
          onToggle: () => setHealthOpen((value) => !value),
        }),
        isTerminal
          ? h('div', { className: 'swrm-terminal' },
            h('p', { className: 'swrm-note' }, t('terminal.nextHint')),
            h('p', { className: 'swrm-fineprint' }, t('terminal.nextTip')),
            h('div', { className: 'swrm-terminal-actions' },
              run.summary
                ? h('button', {
                  type: 'button',
                  className: 'swrm-btn swrm-btn-small swrm-btn-primary',
                  onClick: () => store.setTab('output'),
                }, t('dock.output'))
                : null,
              h('button', {
                type: 'button',
                className: 'swrm-btn swrm-btn-small swrm-btn-secondary',
                onClick: () => void store.preparePending(),
              }, t('guide.useLatest'))))
          : null)
    }

    function MetricCell({ label, value, level }) {
      return h('div', { className: 'swrm-metric-cell' },
        h('span', { className: 'swrm-metric-label' }, label),
        h('span', { className: 'swrm-metric-value' }, value),
        level ? h('span', { className: `swrm-level is-${level}` }, level) : null)
    }

    function MetricsCard({ t, run }) {
      const metrics = run.metrics || {}
      if (!Number.isFinite(metrics.sampledAt) || metrics.sampledAt <= 0) {
        return h('section', { className: 'swrm-card' },
          h('div', { className: 'swrm-card-head' },
            h('div', { className: 'swrm-card-title' }, t('run.metricsTitle'))),
          h('p', { className: 'swrm-note' }, t('metrics.waiting')))
      }
      const heapPercent = Math.round((metrics.heapRatio || 0) * 100)
      const heapUsed = Math.round((metrics.heapUsed || 0) / 1048576)
      const heapLimit = Math.round((metrics.heapLimit || 0) / 1048576)
      const errors = metrics.errorStats
      const levelKey = `metrics.level.${metrics.level || 'healthy'}`
      const errorValue = errors && errors.total > 0
        ? t('metrics.errorValue', {
          rate: Math.round((errors.errorRate || 0) * 100),
          rate429: Math.round((errors.rate429 || 0) * 100),
          errors: errors.errors,
          total: errors.total,
        })
        : t('metrics.noErrors')
      const errorLevel = metrics.errorLevel || 'healthy'
      const streamingPaused = Boolean(run.streamingPaused)
      return h('section', { className: 'swrm-card' },
        h('div', { className: 'swrm-card-head' },
          h('div', { className: 'swrm-card-title' }, t('run.metricsTitle')),
          h('span', { className: `swrm-level is-${metrics.level || 'healthy'}` }, t(levelKey))),
        h('div', { className: 'swrm-metrics-grid' },
          h(MetricCell, {
            label: t('metrics.heap'),
            value: t('metrics.heapValue', { percent: heapPercent, used: heapUsed, limit: heapLimit }),
            level: t(`metrics.level.${metrics.memoryLevel || 'healthy'}`),
          }),
          h(MetricCell, {
            label: t('metrics.loop'),
            value: t('metrics.loopValue', { ms: Number(metrics.eventLoopP99Ms || 0).toFixed(1) }),
            level: t(`metrics.level.${metrics.eventLoopLevel || 'healthy'}`),
          }),
          h(MetricCell, {
            label: t('metrics.errorWindow'),
            value: errorValue,
            level: t(`metrics.level.${errorLevel}`),
          })),
        streamingPaused ? h('div', { className: 'swrm-alert is-warning' }, t('metrics.streamingPaused')) : null,
        run.staticFallback ? h('div', { className: 'swrm-alert is-warning' }, t('run.staticFallback')) : null)
    }

    function AlertList({ t, alerts }) {
      return h('section', { className: 'swrm-alerts', 'aria-label': t('alerts.label') },
        alerts.map((alert) => h('div', { key: alert.code, className: `swrm-alert is-${alert.level || 'warning'}`, role: 'status' },
          h('span', { className: 'swrm-alert-tag' }, alert.level === 'error' ? '!' : 'i'),
          h('span', null, alert.message))))
    }

    function inlineMarkdown(text) {
      const nodes = []
      const pattern = /(\*\*[^*]+\*\*|`[^`]+`)/g
      let last = 0
      let match
      while ((match = pattern.exec(text)) !== null) {
        if (match.index > last) nodes.push(text.slice(last, match.index))
        const token = match[0]
        if (token.startsWith('**')) {
          nodes.push(h('strong', { key: `b-${match.index}` }, token.slice(2, -2)))
        } else {
          nodes.push(h('code', { key: `c-${match.index}`, className: 'swrm-md-inline-code' }, token.slice(1, -1)))
        }
        last = pattern.lastIndex
      }
      if (last < text.length) nodes.push(text.slice(last))
      return nodes
    }

    function MarkdownView({ text }) {
      const lines = String(text || '').replace(/\r\n/g, '\n').split('\n')
      const blocks = []
      let list = null
      let index = 0
      const flushList = () => {
        if (!list) return
        blocks.push(h(list.type, { key: `list-${index++}`, className: 'swrm-md-list' },
          list.items.map((item, itemIndex) => h('li', { key: itemIndex }, inlineMarkdown(item)))))
        list = null
      }
      let lineIndex = 0
      while (lineIndex < lines.length) {
        const raw = lines[lineIndex]
        const line = raw.trim()
        if (/^```/.test(line)) {
          flushList()
          const code = []
          lineIndex += 1
          while (lineIndex < lines.length && !/^```/.test(lines[lineIndex].trim())) {
            code.push(lines[lineIndex])
            lineIndex += 1
          }
          lineIndex += 1
          blocks.push(h('pre', { key: `code-${index++}`, className: 'swrm-md-code' }, code.join('\n')))
          continue
        }
        const heading = /^(#{1,4})\s+(.*)$/.exec(line)
        if (heading) {
          flushList()
          blocks.push(h('div', {
            key: `h-${index++}`,
            className: `swrm-md-h is-h${Math.min(4, heading[1].length)}`,
          }, inlineMarkdown(heading[2])))
          lineIndex += 1
          continue
        }
        const bullet = /^\s*[-*]\s+(.*)$/.exec(raw)
        if (bullet) {
          if (!list || list.type !== 'ul') {
            flushList()
            list = { type: 'ul', items: [] }
          }
          list.items.push(bullet[1])
          lineIndex += 1
          continue
        }
        const ordered = /^\s*\d+[.)]\s+(.*)$/.exec(raw)
        if (ordered) {
          if (!list || list.type !== 'ol') {
            flushList()
            list = { type: 'ol', items: [] }
          }
          list.items.push(ordered[1])
          lineIndex += 1
          continue
        }
        if (!line) {
          flushList()
          lineIndex += 1
          continue
        }
        flushList()
        const paragraph = []
        while (lineIndex < lines.length) {
          const candidate = lines[lineIndex]
          const trimmed = candidate.trim()
          if (!trimmed || /^(#{1,4})\s+/.test(trimmed) || /^```/.test(trimmed)
            || /^\s*[-*]\s+/.test(candidate) || /^\s*\d+[.)]\s+/.test(candidate)) break
          paragraph.push(trimmed)
          lineIndex += 1
        }
        blocks.push(h('p', { key: `p-${index++}`, className: 'swrm-md-p' }, inlineMarkdown(paragraph.join(' '))))
      }
      flushList()
      return h('div', { className: 'swrm-md' }, blocks)
    }

    function SummaryCard({ t, run }) {
      const [copied, setCopied] = useState(false)
      const copy = async () => {
        try {
          await navigator.clipboard.writeText(run.summary || '')
          setCopied(true)
          setTimeout(() => setCopied(false), 1600)
        } catch (error) {
          store.showError(t('prefs.copyFailed'))
        }
      }
      return h('section', { className: 'swrm-card swrm-summary', 'aria-label': t('run.finalSummary') },
        h('div', { className: 'swrm-card-head' },
          h('div', { className: 'swrm-card-title' }, t('run.finalSummary')),
          h('div', { className: 'swrm-card-actions' },
            run.summaryFallback ? h('span', { className: 'swrm-badge is-warning' }, t('run.summaryFallback')) : null,
            h('button', { type: 'button', className: 'swrm-btn swrm-btn-small swrm-btn-secondary', onClick: copy }, copied ? t('copied') : t('copy')))),
        run.summaryError ? h('p', { className: 'swrm-note' }, t('run.summaryError', { error: run.summaryError })) : null,
        h('div', { className: 'swrm-summary-body' }, h(MarkdownView, { text: run.summary || '' })))
    }

    function VirtualTaskList({ t, run, tasks, now, selectedTaskId }) {
      const ROW = 64
      const MAX_HEIGHT = 304
      const [scrollTop, setScrollTop] = useState(0)
      const listRef = useRef(null)
      const height = Math.min(MAX_HEIGHT, Math.max(ROW, tasks.length * ROW))
      const effectiveScroll = Math.min(scrollTop, Math.max(0, tasks.length * ROW - height))
      const start = Math.max(0, Math.floor(effectiveScroll / ROW) - 2)
      const count = Math.ceil(height / ROW) + 5
      const visible = tasks.slice(start, start + count)
      const moveSelection = (index) => {
        if (index < 0 || index >= tasks.length) return
        const rowTop = index * ROW
        let nextScroll = effectiveScroll
        if (rowTop < effectiveScroll) nextScroll = rowTop
        else if (rowTop + ROW > effectiveScroll + height) nextScroll = rowTop + ROW - height
        nextScroll = Math.max(0, Math.min(nextScroll, Math.max(0, tasks.length * ROW - height)))
        if (nextScroll !== scrollTop) setScrollTop(nextScroll)
        if (listRef.current) listRef.current.scrollTop = nextScroll
        store.selectTask(tasks[index].id)
      }
      const onKeyDown = (event) => {
        const currentIndex = tasks.findIndex((task) => task.id === selectedTaskId)
        if (event.key === 'ArrowDown') {
          event.preventDefault()
          moveSelection(currentIndex < 0 ? 0 : Math.min(tasks.length - 1, currentIndex + 1))
        } else if (event.key === 'ArrowUp') {
          event.preventDefault()
          moveSelection(currentIndex < 0 ? tasks.length - 1 : Math.max(0, currentIndex - 1))
        } else if (event.key === 'Home') {
          event.preventDefault()
          moveSelection(0)
        } else if (event.key === 'End') {
          event.preventDefault()
          moveSelection(tasks.length - 1)
        } else if (event.key === 'PageDown') {
          event.preventDefault()
          moveSelection(Math.min(tasks.length - 1, Math.max(0, currentIndex) + 4))
        } else if (event.key === 'PageUp') {
          event.preventDefault()
          moveSelection(Math.max(0, (currentIndex < 0 ? tasks.length : currentIndex) - 4))
        }
      }
      return h('div', {
        ref: listRef,
        className: 'swrm-vlist',
        style: { height: `${height}px` },
        role: 'list',
        tabIndex: 0,
        'aria-label': t('task.listTitle'),
        onScroll: (event) => setScrollTop(event.currentTarget.scrollTop),
        onKeyDown,
      },
      h('div', { className: 'swrm-vlist-inner', style: { height: `${tasks.length * ROW}px` } },
        visible.map((task, index) => h(TaskRow, {
          key: task.id,
          t,
          run,
          task,
          now,
          top: (start + index) * ROW,
          selected: selectedTaskId === task.id,
          index: start + index,
          total: tasks.length,
        }))))
    }

    function TaskRow({ t, run, task, now, top, selected, index, total }) {
      const canRerun = task.status === 'failed' && (run.status === 'running' || run.status === 'completed')
      const select = () => store.selectTask(selected ? null : task.id)
      return h('div', {
        className: `swrm-task-row${selected ? ' is-selected' : ''}`,
        'data-status': task.status,
        style: { top: `${top}px` },
        role: 'listitem',
        'aria-setsize': total,
        'aria-posinset': index + 1,
        'aria-current': selected ? 'true' : undefined,
        tabIndex: -1,
        onClick: select,
        onKeyDown: (event) => {
          if (event.target !== event.currentTarget) return
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            select()
          }
        },
      },
      h(StatusDot, { status: task.status }),
      h('div', { className: 'swrm-task-main' },
        h('div', { className: 'swrm-task-title' }, task.title),
        h('div', { className: 'swrm-task-meta' }, taskMeta(t, task, now))),
      h('div', { className: 'swrm-task-side' },
        task.status === 'sleeping' ? h('span', { className: 'swrm-task-time' }, task.sleep && task.sleep.retryAt && !task.sleep.paused ? fmtClock(task.sleep.retryAt - now) : '—') : null,
        canRerun
          ? h('button', {
            type: 'button',
            className: 'swrm-mini-btn',
            onClick: (event) => {
              event.stopPropagation()
              void store.rerunTask(run.id, task.id)
            },
          }, t('task.rerun'))
          : null))
    }

    function ValidationView({ t, run, task, annotation, pending }) {
      if (annotation) {
        const notes = [
          ...(annotation.hallucinationNotes || []).map((note) => `${t('task.validatorRisk')}: ${note}`),
          ...(annotation.formatNotes || []).map((note) => `${t('task.validatorFormat')}: ${note}`),
        ]
        return h('div', { className: 'swrm-validation' },
          h('div', { className: 'swrm-validation-head' },
            h('div', { className: 'swrm-field-label' }, t('detail.validationTitle')),
            h('span', { className: 'swrm-fineprint' }, t('detail.confidence', { value: Number(annotation.confidence || 0).toFixed(2) }))),
          h('div', { className: 'swrm-flag-row' },
            h('span', { className: `swrm-flag${annotation.offTopic ? ' is-bad' : ' is-good'}` }, `${t('task.validatorOffTopic')}: ${annotation.offTopic ? t('yes') : t('no')}`),
            h('span', { className: `swrm-flag is-risk-${annotation.hallucinationRisk}` }, `${t('task.validatorRisk')}: ${riskLabel(t, annotation.hallucinationRisk)}`),
            h('span', { className: `swrm-flag${annotation.formatOk ? ' is-good' : ' is-bad'}` }, `${t('task.validatorFormat')}: ${annotation.formatOk ? t('format.ok') : t('format.issue')}`)),
          annotation.offTopicNote ? h('p', { className: 'swrm-note' }, `${t('detail.offTopic', { value: annotation.offTopic ? t('yes') : t('no') })} — ${annotation.offTopicNote}`) : null,
          annotation.overall ? h('p', { className: 'swrm-note' }, `${t('detail.overall')}: ${annotation.overall}`) : null,
          notes.length > 0
            ? h('ul', { className: 'swrm-note-list' }, notes.map((note, index) => h('li', { key: index }, note)))
            : null,
          annotation.conflictHints && annotation.conflictHints.length > 0
            ? h('p', { className: 'swrm-note' }, `${t('detail.conflicts')}: ${annotation.conflictHints.join('; ')}`)
            : null,
          h('p', { className: 'swrm-fineprint' }, t('detail.validationHint')))
      }
      if (pending) {
        return h('div', { className: 'swrm-validation is-pending' },
          h(Spinner), h('span', null, t('detail.validationPending')))
      }
      if (run.mode === 'xqc') {
        return h('div', { className: 'swrm-note' },
          run.validatorEnabled ? t('detail.noValidation') : t('detail.validatorOff'))
      }
      return null
    }

    function TaskDetail({ t, run, task, ui }) {
      const detail = ui.detail && ui.detail.id === task.id ? ui.detail : null
      const live = ui.streams[task.id]
      const validation = task.validation || (detail && detail.validation) || null
      const canRerun = task.status === 'failed' && (run.status === 'running' || run.status === 'completed')
      const cancel = () => {
        if (window.confirm(t('task.cancelConfirm'))) void store.cancelTask(run.id, task.id)
      }

      useEffect(() => {
        if (task.status === 'completed' || task.status === 'failed' || task.status === 'validating') {
          void store.loadTaskDetail(task.id)
        }
      }, [run.id, task.id, task.status, task.attempts])

      const isLoadingDetail = !detail && !ui.detailError && (
        task.status === 'completed' || task.status === 'failed' || task.status === 'validating'
      )
      const streamsThisTier = run.mode === 'turbo' || run.mode === 'xqc'
      const annotation = validation
        ? { ...validation, __pending: false }
        : null
      const actions = []
      if (run.status === 'running') {
        if (task.status === 'running' || task.status === 'validating' || task.status === 'queued') {
          actions.push(h('button', {
            key: 'cancel',
            type: 'button',
            className: 'swrm-btn swrm-btn-small swrm-btn-secondary',
            onClick: cancel,
          }, t('task.cancel')))
        }
        if (task.status === 'sleeping') {
          actions.push(h('button', {
            key: 'wake',
            type: 'button',
            className: 'swrm-btn swrm-btn-small swrm-btn-secondary',
            onClick: () => void store.wakeTask(run.id, task.id),
          }, t('task.wake')))
          actions.push(h('button', {
            key: 'cancel',
            type: 'button',
            className: 'swrm-btn swrm-btn-small swrm-btn-secondary',
            onClick: cancel,
          }, t('task.cancel')))
        }
      }
      if (canRerun) {
        actions.push(h('button', {
          key: 'rerun',
          type: 'button',
          className: 'swrm-btn swrm-btn-small swrm-btn-primary',
          onClick: () => void store.rerunTask(run.id, task.id),
        }, t('task.rerun')))
      }

      const resultSection = () => {
        if (task.status === 'running') {
          if (!streamsThisTier) {
            return h('p', { className: 'swrm-note' }, t('detail.noStream'))
          }
          const blocks = []
          if (run.streamingPaused) blocks.push(h('div', { key: 'paused', className: 'swrm-alert is-warning' }, t('detail.streamingPaused')))
          if (live && live.reasoning) {
            blocks.push(h('div', { key: 'reasoning', className: 'swrm-stream-block' },
              h('div', { className: 'swrm-field-label' }, t('detail.reasoning')),
              h('pre', { className: 'swrm-pre swrm-stream-pre' }, live.reasoning)))
          }
          if (live && live.text) {
            blocks.push(h('div', { key: 'output', className: 'swrm-stream-block' },
              h('div', { className: 'swrm-field-label' }, t('detail.output')),
              h('pre', { className: 'swrm-pre swrm-stream-pre' }, live.text)))
          }
          if ((!live || (!live.reasoning && !live.text)) && !run.streamingPaused) {
            blocks.push(h('p', { key: 'waiting', className: 'swrm-note' }, t('detail.waiting')))
          }
          if (live && live.truncated) blocks.push(h('p', { key: 'truncated', className: 'swrm-note' }, t('detail.streamTruncated')))
          return h(React.Fragment, null, blocks)
        }
        if (isLoadingDetail) {
          return h('div', { className: 'swrm-inline-loading' }, h(Spinner), h('span', null, t('detail.loading')))
        }
        if (ui.detailError) {
          const errorText = ui.detailError.startsWith('errors.') ? t(ui.detailError) : ui.detailError
          return h('div', { className: 'swrm-alert is-error swrm-alert-inline' },
            h('span', null, errorText),
            h('button', {
              type: 'button',
              className: 'swrm-btn swrm-btn-small swrm-btn-secondary',
              onClick: () => void store.loadTaskDetail(task.id),
            }, t('task.retryFetch')))
        }
        if (!detail) {
          return h('p', { className: 'swrm-note' }, t('detail.noResult'))
        }
        const blocks = []
        if (detail.result) {
          blocks.push(h('div', { key: 'result', className: 'swrm-stream-block' },
            h('div', { className: 'swrm-field-label' }, t('detail.workerResult')),
            h('pre', { className: 'swrm-pre' }, detail.result)))
        } else if (task.status === 'completed') {
          blocks.push(h('p', { key: 'no-result', className: 'swrm-note' }, t('detail.noResult')))
        }
        if (detail.resultTruncated) {
          blocks.push(h('p', { key: 'truncated', className: 'swrm-note' }, t('detail.resultTruncated')))
        }
        return h(React.Fragment, null, blocks)
      }

      const validationBlock = () => {
        if (run.mode !== 'xqc' && !validation) return null
        return h(ValidationView, {
          t,
          run,
          task,
          annotation: validation,
          pending: task.status === 'validating' && !validation,
        })
      }

      return h('section', { className: 'swrm-detail', 'aria-label': t('detail.title') },
        h('div', { className: 'swrm-detail-head' },
          h('div', null,
            h('div', { className: 'swrm-detail-kicker' }, t('detail.title')),
            h('div', { className: 'swrm-detail-title' }, task.title)),
          h('div', { className: 'swrm-detail-head-actions' },
            actions,
            h('button', {
              type: 'button',
              className: 'swrm-icon-btn',
              'aria-label': t('detail.close'),
              title: t('detail.close'),
              onClick: () => store.selectTask(null),
            }, h(IconClose)))),
        h('div', { className: 'swrm-detail-meta' },
          h('span', { className: `swrm-status-pill is-${task.status}` }, t(`task.status.${task.status}`)),
          h('span', null, task.id),
          h('span', null, t('detail.attempts', { attempts: task.attempts })),
          h('span', null, t('task.estimated', { tokens: fmtInt(task.estimatedTokens) }))),
        task.error ? h('div', { className: 'swrm-alert is-error' }, t('detail.error', { error: task.error })) : null,
        resultSection(),
        validationBlock())
    }

    // -----------------------------------------------------------------------
    // Plans tab
    // -----------------------------------------------------------------------

    function ScoreRow({ t, label, value }) {
      const number = Number(value)
      const valid = Number.isFinite(number)
      const percent = valid ? Math.max(0, Math.min(100, number)) : 0
      return h('div', { className: 'swrm-score-row' },
        h('span', { className: 'swrm-score-label' }, label),
        h('span', { className: 'swrm-score-track' }, h('span', { className: 'swrm-score-fill', style: { width: `${percent}%` } })),
        h('span', { className: 'swrm-score-value' }, valid ? number.toFixed(1) : '—'))
    }

    function PlanEditor({ t, editing, initial, onSubmit, onCancel }) {
      const [title, setTitle] = useState(initial && initial.title ? initial.title : '')
      const [description, setDescription] = useState(initial && initial.description ? initial.description : '')
      const [dependsOn, setDependsOn] = useState(initial && initial.dependsOn ? initial.dependsOn.join(', ') : '')
      const [estimate, setEstimate] = useState(initial && initial.estimatedTokens ? String(initial.estimatedTokens) : '')
      const [busy, setBusy] = useState(false)
      const submit = async (event) => {
        event.preventDefault()
        if (busy) return
        const deps = dependsOn.split(/[\s,，]+/).map((entry) => entry.trim()).filter(Boolean)
        let estimatedTokens = Number(estimate)
        if (!Number.isFinite(estimatedTokens) || estimatedTokens <= 0) estimatedTokens = 0
        setBusy(true)
        try {
          const ok = await onSubmit({
            title: title.trim(),
            description: description.trim(),
            dependsOn: deps,
            estimatedTokens,
          })
          if (ok) {
            setTitle('')
            setDescription('')
            setDependsOn('')
            setEstimate('')
          }
        } finally {
          setBusy(false)
        }
      }
      return h('form', { className: 'swrm-plan-editor', onSubmit: submit },
        h('div', { className: 'swrm-card-head' },
          h('div', { className: 'swrm-card-title' }, t(editing ? 'plan.editor.edit' : 'plan.editor.new'))),
        h('p', { className: 'swrm-note' }, t(editing ? 'plan.editHint' : 'plan.createHint')),
        h('label', { className: 'swrm-field' },
          h('span', { className: 'swrm-field-label' }, t('plan.field.title')),
          h('input', {
            className: 'swrm-input',
            type: 'text',
            value: title,
            maxLength: 200,
            placeholder: t('plan.field.title'),
            onChange: (event) => setTitle(event.target.value),
          })),
        h('label', { className: 'swrm-field' },
          h('span', { className: 'swrm-field-label' }, t('plan.field.description')),
          h('textarea', {
            className: 'swrm-textarea',
            value: description,
            rows: 4,
            maxLength: 4000,
            placeholder: t('plan.field.description'),
            onChange: (event) => setDescription(event.target.value),
          })),
        h('label', { className: 'swrm-field' },
          h('span', { className: 'swrm-field-label' }, t('plan.field.dependencies')),
          h('input', {
            className: 'swrm-input',
            type: 'text',
            value: dependsOn,
            placeholder: 'task-1, task-2',
            onChange: (event) => setDependsOn(event.target.value),
          }),
          h('span', { className: 'swrm-field-hint' }, t('plan.field.dependenciesHint'))),
        h('label', { className: 'swrm-field' },
          h('span', { className: 'swrm-field-label' }, t('plan.field.estimate')),
          h('input', {
            className: 'swrm-input',
            type: 'number',
            min: 0,
            step: 'any',
            value: estimate,
            placeholder: '1000',
            onChange: (event) => setEstimate(event.target.value),
          })),
        h('div', { className: 'swrm-plan-editor-actions' },
          h('button', {
            type: 'submit',
            className: 'swrm-btn swrm-btn-primary swrm-btn-small',
            disabled: busy || !title.trim() || !description.trim(),
          }, t('plan.save')),
          h('button', {
            type: 'button',
            className: 'swrm-btn swrm-btn-secondary swrm-btn-small',
            disabled: busy,
            onClick: onCancel,
          }, t('cancel'))))
    }

    function PlanTab({ t, snapshot, ui }) {
      const run = snapshot.state
      const [editor, setEditor] = useState(null)

      useEffect(() => {
        setEditor(null)
      }, [run && run.id, run && run.selectedCandidateId])

      if (!run) {
        return h('div', { className: 'swrm-empty swrm-empty-card' }, t('plan.empty'))
      }
      if (run.status === 'evaluating') {
        return h('div', { className: 'swrm-empty swrm-empty-card' }, h(Spinner), h('span', null, t('plan.evaluating')))
      }
      if ((run.candidates || []).length === 0) {
        return h('div', { className: 'swrm-empty swrm-empty-card' }, t('plan.noPlanEnded'))
      }

      const caps = store.tierCaps()
      const selected = run.candidates.find((candidate) => candidate.id === run.selectedCandidateId) || null
      const tasksById = new Map((run.tasks || []).map((task) => [task.id, task]))
      const canMutate = run.status === 'running' && !run.budgetHalted
      const maxSubtasks = snapshot.limits && snapshot.limits.maxSubtasks ? snapshot.limits.maxSubtasks : 128

      const saveEditor = async (payload) => {
        if (!editor) return false
        const result = editor.mode === 'edit'
          ? await store.updateTask(run.id, editor.taskId, payload)
          : await store.addTask(run.id, payload)
        if (result) setEditor(null)
        return Boolean(result)
      }

      const deleteSubtask = async (subtask) => {
        if (!window.confirm(t('plan.deleteConfirm'))) return
        await store.deleteTask(run.id, subtask.id)
      }

      return h('div', { className: 'swrm-stack' },
        h('section', { className: 'swrm-card' },
          h('div', { className: 'swrm-card-head' },
            h('div', { className: 'swrm-card-title' }, t('plan.title')),
            h('span', { className: 'swrm-mode-chip' }, t('run.modeLine', { mode: tierName(t, run.mode), cap: caps[run.mode] || run.cap }))),
          run.degradedEvaluation
            ? h('div', { className: 'swrm-alert is-warning' }, t('plan.degraded'))
            : null,
          h('p', { className: 'swrm-note' }, t('plan.selectedReason', { reason: run.selectedReason || '—' })),
          h('div', { className: 'swrm-plan-list' },
            run.candidates.map((candidate) => {
              const isSelected = candidate.id === run.selectedCandidateId
              const scores = candidate.scores
              const canSwitch = !isSelected && !candidate.degraded && run.status === 'running' && !run.budgetHalted
              return h('article', {
                key: candidate.id,
                className: `swrm-plan-card${isSelected ? ' is-selected' : ''}${candidate.degraded ? ' is-degraded' : ''}`,
              },
              h('div', { className: 'swrm-plan-card-head' },
                h('div', { className: 'swrm-plan-card-title' }, planTitle(t, candidate)),
                h('div', { className: 'swrm-plan-badges' },
                  isSelected ? h('span', { className: 'swrm-badge is-selected' }, t('plan.selected')) : null,
                  candidate.degraded ? h('span', { className: 'swrm-badge is-warning' }, t('plan.kind.fallback')) : null,
                  candidate.edited ? h('span', { className: 'swrm-badge' }, t('plan.edited')) : null)),
              candidate.summary ? h('p', { className: 'swrm-note' }, candidate.summary) : null,
              scores && !scores.degraded && Number.isFinite(Number(scores.total))
                ? h('div', { className: 'swrm-scores' },
                  h(ScoreRow, { t, label: t('plan.scores.cost'), value: scores.cost }),
                  h(ScoreRow, { t, label: t('plan.scores.parallel'), value: scores.parallel }),
                  h(ScoreRow, { t, label: t('plan.scores.risk'), value: scores.risk }),
                  h(ScoreRow, { t, label: t('plan.scores.total'), value: scores.total }))
                : h('p', { className: 'swrm-fineprint' }, t('plan.scoreUnavailable')),
              h('div', { className: 'swrm-plan-meta' },
                h('span', null, t('plan.tasksCount', { n: candidate.subtasks.length })),
                h('span', null, t('plan.estimated', { tokens: fmtCompactTokens(candidate.estimatedTotalTokens) })),
                h('span', null, t('plan.recommendedConcurrency', { n: candidate.recommendedConcurrency }))),
              candidate.dependencyNotes
                ? h('p', { className: 'swrm-fineprint' }, t('plan.depsNotes', { notes: candidate.dependencyNotes }))
                : null,
              !isSelected
                ? h('div', { className: 'swrm-plan-switch' },
                  h('button', {
                    type: 'button',
                    className: 'swrm-btn swrm-btn-small swrm-btn-secondary',
                    disabled: !canSwitch,
                    title: canSwitch ? t('plan.select') : t('plan.switchInactive'),
                    onClick: () => {
                      if (!window.confirm(t('plan.switchConfirm'))) return
                      void store.switchPlan(run.id, candidate.id)
                    },
                  }, t('plan.select')))
                : null)
            }))),
        selected
          ? h('section', { className: 'swrm-card' },
            h('div', { className: 'swrm-card-head' },
              h('div', { className: 'swrm-card-title' }, t('plan.subtasks')),
              canMutate
                ? h('button', {
                  type: 'button',
                  className: 'swrm-btn swrm-btn-small swrm-btn-secondary',
                  disabled: Boolean(editor) || selected.subtasks.length >= maxSubtasks,
                  onClick: () => setEditor({ mode: 'add', taskId: null }),
                }, t('plan.add'))
                : null),
            h('p', { className: 'swrm-note' }, canMutate ? t('plan.subtasksHint') : t('plan.unavailableRunning')),
            h('div', { className: 'swrm-plan-subtasks' },
              selected.subtasks.map((subtask) => {
                const task = tasksById.get(subtask.id)
                const status = task ? task.status : 'queued'
                const locked = !canMutate || status === 'running' || status === 'validating' || status === 'completed'
                return h('div', { key: subtask.id, className: 'swrm-plan-task' },
                  h(StatusDot, { status }),
                  h('div', { className: 'swrm-plan-task-main' },
                    h('div', { className: 'swrm-plan-task-title' }, subtask.title),
                    h('div', { className: 'swrm-task-meta' },
                      `${subtask.id} · ${t(`task.status.${status}`)} · ${subtask.dependsOn.length > 0 ? t('task.deps', { deps: subtask.dependsOn.join(', ') }) : t('plan.dependencyNone')}`)),
                  h('div', { className: 'swrm-plan-task-actions' },
                    h('button', {
                      type: 'button',
                      className: 'swrm-mini-btn',
                      disabled: locked,
                      onClick: () => setEditor({
                        mode: 'edit',
                        taskId: subtask.id,
                        initial: subtask,
                      }),
                    }, t('edit')),
                    h('button', {
                      type: 'button',
                      className: 'swrm-mini-btn is-danger',
                      disabled: locked || selected.subtasks.length <= 1,
                      onClick: () => void deleteSubtask(subtask),
                    }, t('delete'))))
              })),
            editor
              ? h(PlanEditor, {
                key: `${editor.mode}:${editor.taskId || 'new'}:${editor.initial ? editor.initial.title : ''}`,
                t,
                editing: editor.mode === 'edit',
                initial: editor.initial || null,
                onSubmit: saveEditor,
                onCancel: () => setEditor(null),
              })
              : null)
          : null)
    }

    // -----------------------------------------------------------------------
    // History tab
    // -----------------------------------------------------------------------

    function HistoryTab({ t, snapshot }) {
      const history = snapshot.history || []
      if (history.length === 0) {
        return h('div', { className: 'swrm-empty swrm-empty-card' }, t('history.empty'))
      }
      return h('div', { className: 'swrm-stack' },
        h('div', { className: 'swrm-section-head' },
          h('div', { className: 'swrm-card-title' }, t('history.title'))),
        history.map((record) => h('article', { key: record.id, className: 'swrm-card swrm-history-card' },
          h('div', { className: 'swrm-plan-card-head' },
            h('div', { className: 'swrm-plan-card-title' },
              h('span', { className: 'swrm-mode-chip' }, tierName(t, record.mode)),
              h('span', { className: `swrm-status-pill is-${record.status}` }, t(STATUS_KEYS[record.status] || record.status))),
            h('span', { className: 'swrm-fineprint' }, fmtDate(record.finishedAt))),
          h('div', { className: 'swrm-history-grid' },
            h('div', null, h('span', { className: 'swrm-metric-label' }, t('history.peak')), h('strong', null, fmtInt(record.peakActive))),
            h('div', null, h('span', { className: 'swrm-metric-label' }, t('history.total')), h('strong', null, fmtInt(record.totalTokens))),
            h('div', null, h('span', { className: 'swrm-metric-label' }, t('history.status')), h('strong', null, `${record.completedCount}/${record.taskCount}`)),
            record.mode === 'xqc'
              ? h('div', null, h('span', { className: 'swrm-metric-label' }, t('history.validator')), h('strong', null, record.validatorEnabled ? t('history.validatorOn') : t('history.validatorOff')))
              : null),
          record.budgetHalted || record.degradedEvaluation
            ? h('div', { className: 'swrm-flag-row' },
              record.budgetHalted ? h('span', { className: 'swrm-flag is-bad' }, t('history.budgetHalted')) : null,
              record.degradedEvaluation ? h('span', { className: 'swrm-flag is-bad' }, t('history.degraded')) : null)
            : null,
          record.summaryPreview
            ? h('div', { className: 'swrm-history-summary' },
              h('div', { className: 'swrm-field-label' }, t('history.summaryPreview')),
              h('p', { className: 'swrm-note' }, record.summaryPreview))
            : null,
          h('div', { className: 'swrm-history-failed' },
            h('div', { className: 'swrm-field-label' }, t('history.failed')),
            record.failedTasks && record.failedTasks.length > 0
              ? h('ul', { className: 'swrm-note-list' }, record.failedTasks.map((failed, index) => h('li', { key: index }, `${failed.title}: ${failed.error}`)))
              : h('p', { className: 'swrm-note' }, t('history.none'))))))
    }

    // -----------------------------------------------------------------------
    // Preferences and debug logs
    // -----------------------------------------------------------------------

    function PrefRow({ label, hint, children }) {
      return h('div', { className: 'swrm-pref-row' },
        h('div', { className: 'swrm-pref-copy' },
          h('div', { className: 'swrm-field-label' }, label),
          hint ? h('div', { className: 'swrm-field-hint' }, hint) : null),
        h('div', { className: 'swrm-pref-control' }, children))
    }

    function PrefsTab({ t, snapshot }) {
      const state = useStore()
      const current = state.snapshot || snapshot
      const run = current ? current.state : null
      const prefs = store.effective()
      const [copied, setCopied] = useState(false)
      const logs = run && Array.isArray(run.debugLogs) ? run.debugLogs : []
      const nativeLimit = run && run.nativeLimit
        ? run.nativeLimit
        : (current && Number.isFinite(current.nativeSubagentLimit) ? current.nativeSubagentLimit : null)
      const copyLogs = async () => {
        const text = logs.slice(-120).map((entry) => {
          const stamp = entry.at ? new Date(entry.at).toLocaleString() : ''
          return `[${stamp}] ${String(entry.level || 'debug').toUpperCase()} ${entry.message}${entry.detail ? `\n${entry.detail}` : ''}`
        }).join('\n')
        try {
          await navigator.clipboard.writeText(text)
          setCopied(true)
          setTimeout(() => setCopied(false), 1600)
        } catch {
          store.showError(t('prefs.copyFailed'))
        }
      }
      return h('div', { className: 'swrm-stack' },
        h('section', { className: 'swrm-card' },
          h('div', { className: 'swrm-card-head' },
            h('div', { className: 'swrm-card-title' }, t('prefs.title'))),
          h('div', { className: 'swrm-pref-list' },
            h(PrefRow, { label: t('prefs.autoSuggest'), hint: t('prefs.autoSuggestHint') },
              h(Switch, {
                checked: prefs.autoSuggest,
                onChange: (next) => store.setAutoSuggest(next),
                label: t('prefs.autoSuggest'),
              })),
            h(PrefRow, { label: t('prefs.preferredTier'), hint: t('prefs.preferredTierHint') },
              h('div', { className: 'swrm-pill-group' },
                TIER_IDS.map((tier) => h('button', {
                  key: tier,
                  type: 'button',
                  className: `swrm-pill-btn${prefs.preferredTier === tier ? ' is-active' : ''}`,
                  'aria-pressed': prefs.preferredTier === tier,
                  onClick: () => store.setPreferredTier(tier),
                }, tierName(t, tier))))),
            h(PrefRow, { label: t('prefs.xqcDefault'), hint: t('prefs.xqcDefaultHint') },
              h(Switch, {
                checked: prefs.xqcValidator,
                onChange: (next) => store.setXqcValidatorDefault(next),
                label: t('prefs.xqcDefault'),
              })),
            h(PrefRow, { label: t('prefs.summaryDefault'), hint: t('prefs.summaryDefaultHint') },
              h('div', { className: 'swrm-pill-group' },
                ['strict', 'compensating'].map((mode) => h('button', {
                  key: mode,
                  type: 'button',
                  className: `swrm-pill-btn${prefs.summaryMode === mode ? ' is-active' : ''}`,
                  'aria-pressed': prefs.summaryMode === mode,
                  onClick: () => store.setSummaryModeDefault(mode),
                }, t(SUMMARY_NAME_KEYS[mode]))))),
            h(PrefRow, { label: t('prefs.debug'), hint: t('prefs.debugHint') },
              h(Switch, {
                checked: prefs.debug,
                onChange: (next) => store.setDebug(next),
                label: t('prefs.debug'),
              })),
            h(PrefRow, { label: t('prefs.nativeLimit'), hint: t('prefs.nativeLimitHint') },
              h('strong', { className: 'swrm-native-limit' },
                Number.isFinite(nativeLimit) ? t('prefs.nativeLimitValue', { limit: nativeLimit }) : t('prefs.nativeNone'))))),
        h('p', { className: 'swrm-fineprint' }, t('prefs.localOnly')),
        h(StressTestCard, {
          t,
          nativeLimit: nativeLimit,
          disabled: Boolean(current && (current.active || current.pending)),
        }),
        prefs.debug
          ? h('section', { className: 'swrm-card' },
            h('div', { className: 'swrm-card-head' },
              h('div', { className: 'swrm-card-title' }, t('prefs.logs', { n: logs.length })),
              h('button', {
                type: 'button',
                className: 'swrm-btn swrm-btn-small swrm-btn-secondary',
                disabled: logs.length === 0,
                onClick: copyLogs,
              }, copied ? t('copied') : t('prefs.copyLogs'))),
            h('p', { className: 'swrm-note' }, t('prefs.logsHint')),
            logs.length === 0
              ? h('p', { className: 'swrm-note' }, t('prefs.logsEmpty'))
              : h('div', { className: 'swrm-log-list' },
                logs.slice(-60).reverse().map((entry, index) => h('div', { key: `${entry.at || 0}-${index}`, className: `swrm-log-entry is-${entry.level || 'debug'}` },
                  h('div', { className: 'swrm-log-meta' },
                    h('span', { className: 'swrm-log-level' }, String(entry.level || 'debug').toUpperCase()),
                    h('span', null, entry.at ? new Date(entry.at).toLocaleTimeString() : ''),
                    h('span', { className: 'swrm-log-message' }, entry.message)),
                  entry.detail ? h('pre', { className: 'swrm-pre swrm-log-detail' }, entry.detail) : null)))
            )
          : null)
    }

    // -----------------------------------------------------------------------
    // Overlay, theme-token styles, and client registration
    // -----------------------------------------------------------------------

    const CSS = `
      .swrm-icon { flex: none; display: inline-block; vertical-align: -2px; }
      .swrm-trigger {
        display: inline-flex; align-items: center; gap: 5px; height: 28px; padding: 0 8px;
        border: none; border-radius: var(--dsw-radius-sm, 8px); outline: none; background: transparent;
        color: var(--dsw-alias-label-secondary); font: inherit; font-size: 13px; font-weight: 500;
        white-space: nowrap; cursor: pointer; max-width: 150px;
      }
      .swrm-trigger:hover, .swrm-trigger[data-active="true"] {
        background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent);
        color: var(--dsw-alias-brand-primary);
      }
      .swrm-trigger:focus-visible, .swrm-btn:focus-visible, .swrm-icon-btn:focus-visible,
      .swrm-mini-btn:focus-visible, .swrm-pill-btn:focus-visible, .swrm-tab:focus-visible,
      .swrm-tier-card:focus-visible, .swrm-task-row:focus-visible, .swrm-switch:focus-visible {
        box-shadow: 0 0 0 2px var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
      }
      .swrm-trigger-label { overflow: hidden; text-overflow: ellipsis; }
      .swrm-trigger-dot {
        width: 7px; height: 7px; flex: none; border-radius: 50%;
        background: var(--dsw-alias-state-success-primary); animation: swrm-pulse 1.6s ease-in-out infinite;
      }
      .swrm-trigger-pending {
        width: 16px; height: 16px; flex: none; display: inline-flex; align-items: center; justify-content: center;
        border-radius: 50%; font-size: 11px; font-weight: 700;
        color: var(--dsw-alias-bg-base); background: var(--dsw-alias-state-warn-primary);
      }
      @keyframes swrm-pulse { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: .45; transform: scale(.82); } }
      @keyframes swrm-spin { to { transform: rotate(360deg); } }
      @keyframes swrm-slide { from { transform: translateX(-100%); } to { transform: translateX(360%); } }
      .swrm-spinner {
        width: 13px; height: 13px; flex: none; display: inline-block; border-radius: 50%;
        border: 2px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 25%, transparent);
        border-top-color: var(--dsw-alias-brand-primary); animation: swrm-spin .8s linear infinite;
      }
      .swrm-dot { width: 8px; height: 8px; flex: none; display: inline-block; border-radius: 50%; background: var(--dsw-alias-state-idle-primary); }
      .swrm-dot[data-status="running"], .swrm-dot[data-status="queued"] { background: var(--dsw-alias-brand-primary); }
      .swrm-dot[data-status="validating"], .swrm-dot[data-status="sleeping"] { background: var(--dsw-alias-state-warn-primary); }
      .swrm-dot[data-status="completed"] { background: var(--dsw-alias-state-success-primary); }
      .swrm-dot[data-status="failed"] { background: var(--dsw-alias-state-error-primary); }

      .swrm-modal-backdrop {
        position: fixed; inset: 0; z-index: 10000; box-sizing: border-box;
        padding: max(24px, var(--dsh-frame-overlay-top, 24px)) 24px;
        display: flex; align-items: center; justify-content: center; overflow: auto;
      }
      .swrm-modal-backdrop::before {
        content: ''; position: fixed; inset: var(--dsh-frame-chrome-top, 0px) 0 0; z-index: 0; pointer-events: none;
        background: color-mix(in srgb, var(--dsw-alias-bg-overlay) 78%, transparent);
        backdrop-filter: blur(3px);
      }
      .swrm-modal {
        position: relative; z-index: 1;
        width: min(780px, 100%); max-height: 100%; overflow: auto; box-sizing: border-box; padding: 24px;
        border: 1px solid var(--dsw-alias-border-l1); border-radius: 16px;
        background: var(--dsw-alias-bg-overlay); color: var(--dsw-alias-label-primary);
        box-shadow: 0 18px 60px color-mix(in srgb, var(--dsw-alias-label-primary) 22%, transparent);
        font-size: 13px; line-height: 1.5;
      }
      .swrm-modal-kicker { color: var(--dsw-alias-brand-primary); font-size: 12px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; }
      .swrm-modal-title { margin: 6px 0 6px; font-size: 20px; line-height: 1.35; font-weight: 650; }
      .swrm-modal-subtitle { margin: 0 0 14px; color: var(--dsw-alias-label-secondary); font-size: 13px; }
      .swrm-modal-task { margin-bottom: 14px; }
      .swrm-preview {
        margin-top: 4px; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l1);
        background: var(--dsw-alias-bg-base); font-size: 12.5px; line-height: 1.55; color: var(--dsw-alias-label-secondary);
        white-space: pre-wrap; word-break: break-word;
      }
      .swrm-field-label { display: block; font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-secondary); }
      .swrm-field-hint, .swrm-fineprint { display: block; font-size: 11.5px; line-height: 1.45; color: var(--dsw-alias-label-secondary); opacity: .85; }
      .swrm-tier-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
      .swrm-tier-grid-compact { gap: 8px; }
      .swrm-tier-card {
        display: flex; flex-direction: column; align-items: stretch; gap: 4px; text-align: left;
        padding: 12px 12px 11px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px;
        background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font: inherit; cursor: pointer;
        transition: border-color .12s ease, background .12s ease;
      }
      .swrm-tier-card:hover { border-color: var(--dsw-alias-brand-primary); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 6%, var(--dsw-alias-bg-base)); }
      .swrm-tier-card.is-preferred { border-color: var(--dsw-alias-brand-primary); box-shadow: 0 0 0 1px var(--dsw-alias-brand-primary) inset; }
      .swrm-tier-card.is-xqc { border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 52%, var(--dsw-alias-border-l1)); }
      .swrm-tier-grid-compact .swrm-tier-card { padding: 9px 10px; gap: 2px; }
      .swrm-tier-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
      .swrm-tier-name { font-size: 14px; font-weight: 650; }
      .swrm-tier-badges { display: inline-flex; align-items: center; gap: 4px; flex-wrap: wrap; justify-content: flex-end; }
      .swrm-badge {
        display: inline-flex; align-items: center; padding: 1px 6px; border-radius: 999px; font-size: 10.5px; font-weight: 600;
        border: 1px solid var(--dsw-alias-border-l1); color: var(--dsw-alias-label-secondary); white-space: nowrap;
      }
      .swrm-badge.is-recommended { color: var(--dsw-alias-brand-primary); border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 45%, transparent); }
      .swrm-badge.is-preferred { color: var(--dsw-alias-state-success-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 45%, transparent); }
      .swrm-badge.is-selected { color: var(--dsw-alias-brand-primary); border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 45%, transparent); }
      .swrm-badge.is-warning { color: var(--dsw-alias-state-warn-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 45%, transparent); }
      .swrm-tier-cap { font-size: 11.5px; font-weight: 600; color: var(--dsw-alias-brand-primary); }
      .swrm-tier-desc { font-size: 12px; line-height: 1.4; color: var(--dsw-alias-label-secondary); }
      .swrm-tier-validator { font-size: 11px; line-height: 1.4; color: var(--dsw-alias-label-secondary); opacity: .9; }
      .swrm-tier-estimate { margin-top: 2px; font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-primary); }
      .swrm-xqc-warning {
        margin-top: 12px; padding: 10px 12px; border-radius: 10px; font-size: 12px; line-height: 1.5;
        color: var(--dsw-alias-state-error-primary);
        background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 9%, transparent);
        border: 1px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 34%, transparent);
      }
      .swrm-modal-footer { display: flex; align-items: center; gap: 12px; margin-top: 16px; flex-wrap: wrap; }

      .swrm-btn {
        display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 32px; padding: 0 12px;
        border-radius: 8px; border: 1px solid transparent; background: transparent; color: var(--dsw-alias-label-primary);
        font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; white-space: nowrap; outline: none;
      }
      .swrm-btn:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-label-primary) 7%, transparent); }
      .swrm-btn:disabled { opacity: .48; cursor: default; }
      .swrm-btn-small { height: 28px; padding: 0 9px; font-size: 12px; border-radius: 7px; }
      .swrm-btn-primary { background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-bg-base); }
      .swrm-btn-primary:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 86%, var(--dsw-alias-label-primary)); }
      .swrm-btn-secondary { border-color: var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); }
      .swrm-btn-ghost { border-color: var(--dsw-alias-border-l2); color: var(--dsw-alias-label-primary); }
      .swrm-btn-danger {
        color: var(--dsw-alias-state-error-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 45%, transparent);
        background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, transparent);
      }
      .swrm-icon-btn {
        width: 28px; height: 28px; flex: none; display: inline-flex; align-items: center; justify-content: center;
        border: none; border-radius: 7px; background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer; outline: none;
      }
      .swrm-icon-btn:hover { color: var(--dsw-alias-label-primary); background: color-mix(in srgb, var(--dsw-alias-label-primary) 8%, transparent); }
      .swrm-switch {
        position: relative; width: 36px; height: 21px; flex: none; padding: 0; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l2);
        background: var(--dsw-alias-bg-layer-2); cursor: pointer; outline: none; transition: background .12s ease, border-color .12s ease;
      }
      .swrm-switch.is-on { background: var(--dsw-alias-brand-primary); border-color: var(--dsw-alias-brand-primary); }
      .swrm-switch:disabled { opacity: .45; cursor: default; }
      .swrm-switch-knob {
        position: absolute; top: 2px; left: 2px; width: 15px; height: 15px; border-radius: 50%;
        background: var(--dsw-alias-bg-base); box-shadow: 0 1px 2px color-mix(in srgb, var(--dsw-alias-label-primary) 25%, transparent);
        transition: transform .12s ease;
      }
      .swrm-switch.is-on .swrm-switch-knob { transform: translateX(15px); }

      .swrm-drawer {
        position: fixed; top: var(--dsh-frame-chrome-top, var(--dsh-frame-top-clearance, 0px)); right: 0; bottom: 0; z-index: 9500;
        width: min(560px, 100vw);
        display: flex; flex-direction: column; box-sizing: border-box;
        background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary);
        border-left: 1px solid var(--dsw-alias-border-l1);
        box-shadow: -12px 0 40px color-mix(in srgb, var(--dsw-alias-label-primary) 18%, transparent);
        font-size: 13px; line-height: 1.45;
      }
      .swrm-drawer-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; padding: 14px 16px 10px; border-bottom: 1px solid var(--dsw-alias-border-l1); }
      .swrm-collapse { flex: none; }
      .swrm-drawer-heading { min-width: 0; }
      .swrm-drawer-title { display: flex; align-items: center; gap: 6px; font-size: 16px; font-weight: 650; }
      .swrm-drawer-sub { margin-top: 2px; font-size: 12px; color: var(--dsw-alias-label-secondary); }
      .swrm-conn-banner {
        padding: 6px 16px; font-size: 12px; color: var(--dsw-alias-state-warn-primary);
        background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 9%, transparent);
        border-bottom: 1px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary) 24%, transparent);
      }
      .swrm-tabs { display: flex; align-items: stretch; gap: 2px; padding: 0 12px; border-bottom: 1px solid var(--dsw-alias-border-l1); }
      .swrm-tab {
        height: 38px; padding: 0 10px; border: none; border-bottom: 2px solid transparent; background: transparent; color: var(--dsw-alias-label-secondary);
        font: inherit; font-size: 13px; font-weight: 500; cursor: pointer; outline: none;
      }
      .swrm-tab:hover { color: var(--dsw-alias-label-primary); }
      .swrm-tab.is-active { color: var(--dsw-alias-brand-primary); border-bottom-color: var(--dsw-alias-brand-primary); font-weight: 600; }
      .swrm-tab { display: inline-flex; align-items: center; gap: 5px; }
      .swrm-tab-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--dsw-alias-state-success-primary); animation: swrm-pulse 1.6s ease-in-out infinite; }
      .swrm-tab-count {
        min-width: 16px; height: 16px; padding: 0 4px; box-sizing: border-box; border-radius: 999px;
        display: inline-flex; align-items: center; justify-content: center;
        font-size: 10px; font-weight: 650; font-variant-numeric: tabular-nums;
        color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-layer-2);
      }
      .swrm-tab.is-active .swrm-tab-count { color: var(--dsw-alias-brand-primary); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent); }
      .swrm-body { flex: 1; min-height: 0; overflow-y: auto; padding: 14px 14px 28px; }
      .swrm-stack { display: flex; flex-direction: column; gap: 12px; }
      .swrm-empty { display: flex; align-items: center; justify-content: center; gap: 8px; padding: 28px 14px; color: var(--dsw-alias-label-secondary); font-size: 13px; text-align: center; }
      .swrm-empty-card { border: 1px dashed var(--dsw-alias-border-l2); border-radius: 12px; }
      .swrm-card {
        display: flex; flex-direction: column; gap: 9px; box-sizing: border-box; padding: 13px;
        border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; background: var(--dsw-alias-bg-base);
      }
      .swrm-status-card { background: color-mix(in srgb, var(--dsw-alias-bg-layer-2) 52%, var(--dsw-alias-bg-base)); }
      .swrm-status-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
      .swrm-status-left { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0; }
      .swrm-status-pill {
        display: inline-flex; align-items: center; gap: 5px; padding: 2px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 650;
        color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l1); white-space: nowrap;
      }
      .swrm-status-pill.is-running, .swrm-status-pill.is-evaluating, .swrm-status-pill.is-summarizing { color: var(--dsw-alias-brand-primary); border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 40%, transparent); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 9%, transparent); }
      .swrm-status-pill.is-completed { color: var(--dsw-alias-state-success-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 40%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 9%, transparent); }
      .swrm-status-pill.is-failed, .swrm-status-pill.is-cancelled { color: var(--dsw-alias-state-error-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 40%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, transparent); }
      .swrm-status-pill.is-validating, .swrm-status-pill.is-sleeping { color: var(--dsw-alias-state-warn-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 40%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 9%, transparent); }
      .swrm-mode-chip {
        display: inline-flex; align-items: center; max-width: 100%; padding: 2px 8px; border-radius: 999px;
        border: 1px solid var(--dsw-alias-border-l1); color: var(--dsw-alias-label-secondary); font-size: 11.5px;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      .swrm-switch-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 8px 0; border-top: 1px solid var(--dsw-alias-border-l1); border-bottom: 1px solid var(--dsw-alias-border-l1); }
      .swrm-kv { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
      .swrm-kv-label { font-size: 12px; color: var(--dsw-alias-label-secondary); }
      .swrm-kv-value { font-size: 12.5px; font-weight: 500; text-align: right; }
      .swrm-kv-value.is-open { color: var(--dsw-alias-state-error-primary); }
      .swrm-kv-value.is-half-open { color: var(--dsw-alias-state-warn-primary); }
      .swrm-budget-row { display: flex; flex-direction: column; gap: 6px; padding-top: 8px; border-top: 1px solid var(--dsw-alias-border-l1); }
      .swrm-budget-readout { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
      .swrm-budget-controls { display: flex; align-items: center; justify-content: flex-end; gap: 6px; }
      .swrm-budget-input { width: 135px; height: 28px; padding: 4px 7px; font-size: 12px; }
      .swrm-count-grid { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 6px; }
      .swrm-count-cell { display: flex; flex-direction: column; gap: 2px; padding: 7px 8px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 9px; min-width: 0; background: var(--dsw-alias-bg-base); }
      .swrm-count-label { font-size: 10.5px; color: var(--dsw-alias-label-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .swrm-count-value { display: flex; align-items: center; gap: 5px; font-size: 15px; font-weight: 650; }
      .swrm-count-note { font-size: 11.5px; color: var(--dsw-alias-label-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 55%; }
      .swrm-progress-wrap { display: flex; flex-direction: column; gap: 4px; }
      .swrm-progress-meta { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 11.5px; color: var(--dsw-alias-label-secondary); }
      .swrm-progress { position: relative; height: 6px; overflow: hidden; border-radius: 999px; background: var(--dsw-alias-bg-layer-2); }
      .swrm-progress > span { display: block; height: 100%; border-radius: inherit; background: var(--dsw-alias-brand-primary); transition: width .2s ease; }
      .swrm-progress.is-indeterminate > span { width: 32%; animation: swrm-slide 1.2s ease-in-out infinite; }
      .swrm-token-grid { display: flex; flex-direction: column; gap: 3px; padding-top: 8px; border-top: 1px solid var(--dsw-alias-border-l1); }
      .swrm-token-main { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
      .swrm-token-total { font-size: 15px; font-weight: 650; }
      .swrm-token-breakdown { font-size: 11.5px; color: var(--dsw-alias-label-secondary); }
      .swrm-token-meta { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; font-size: 11.5px; color: var(--dsw-alias-label-secondary); }
      .swrm-alerts { display: flex; flex-direction: column; gap: 6px; }
      .swrm-alert {
        display: flex; align-items: flex-start; gap: 7px; padding: 8px 10px; border-radius: 9px; font-size: 12px; line-height: 1.45;
        border: 1px solid var(--dsw-alias-border-l1); color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base);
      }
      .swrm-alert.is-warning { color: var(--dsw-alias-state-warn-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 34%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 8%, transparent); }
      .swrm-alert.is-error { color: var(--dsw-alias-state-error-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 34%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, transparent); }
      .swrm-alert-tag { width: 15px; height: 15px; flex: none; display: inline-flex; align-items: center; justify-content: center; border-radius: 50%; font-size: 10px; font-weight: 700; color: currentColor; border: 1px solid currentColor; margin-top: 1px; }
      .swrm-card-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
      .swrm-card-title { font-size: 13.5px; font-weight: 650; }
      .swrm-card-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
      .swrm-progress-card { gap: 7px; }
      .swrm-progress-card .swrm-card-head { justify-content: flex-start; }
      .swrm-note { margin: 0; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-secondary); }
      .swrm-summary { border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 32%, var(--dsw-alias-border-l1)); }
      .swrm-summary-body { max-height: 420px; overflow: auto; font-size: 12.5px; line-height: 1.6; overflow-wrap: anywhere; }
      .swrm-md { display: flex; flex-direction: column; gap: 7px; }
      .swrm-md-h { font-weight: 650; line-height: 1.4; color: var(--dsw-alias-label-primary); }
      .swrm-md-h.is-h1 { font-size: 16px; }
      .swrm-md-h.is-h2 { font-size: 14px; margin-top: 3px; padding-bottom: 4px; border-bottom: 1px solid var(--dsw-alias-border-l1); }
      .swrm-md-h.is-h3 { font-size: 13px; }
      .swrm-md-h.is-h4 { font-size: 12.5px; color: var(--dsw-alias-label-secondary); }
      .swrm-md-p { margin: 0; color: var(--dsw-alias-label-primary); }
      .swrm-md-list { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 3px; color: var(--dsw-alias-label-primary); }
      .swrm-md-code {
        margin: 0; padding: 9px 10px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px;
        background: var(--dsw-alias-bg-layer-1); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 11.8px; line-height: 1.55; white-space: pre-wrap; overflow: auto; max-height: 260px;
      }
      .swrm-md-inline-code {
        padding: 1px 4px; border-radius: 4px; background: var(--dsw-alias-bg-layer-2);
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11.5px;
      }
      .swrm-metrics-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
      .swrm-metric-cell { display: flex; flex-direction: column; align-items: flex-start; gap: 3px; padding: 8px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 9px; min-width: 0; background: var(--dsw-alias-bg-base); }
      .swrm-metric-label { font-size: 11px; color: var(--dsw-alias-label-secondary); }
      .swrm-metric-value { font-size: 12px; font-weight: 600; line-height: 1.35; word-break: break-word; }
      .swrm-level { display: inline-flex; align-items: center; padding: 1px 6px; border-radius: 999px; font-size: 10.5px; font-weight: 600; border: 1px solid currentColor; }
      .swrm-level.is-healthy { color: var(--dsw-alias-state-success-primary); }
      .swrm-level.is-caution { color: var(--dsw-alias-state-warn-primary); }
      .swrm-level.is-alert, .swrm-level.is-emergency { color: var(--dsw-alias-state-error-primary); }
      .swrm-section { display: flex; flex-direction: column; gap: 7px; }
      .swrm-section-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
      .swrm-vlist {
        position: relative; overflow-y: auto; overscroll-behavior: contain; border: 1px solid var(--dsw-alias-border-l1);
        border-radius: 10px; background: var(--dsw-alias-bg-base); box-sizing: border-box;
      }
      .swrm-vlist-inner { position: relative; }
      .swrm-task-row {
        position: absolute; left: 0; right: 0; height: 64px; box-sizing: border-box; display: flex; align-items: center; gap: 8px;
        padding: 0 10px; border-bottom: 1px solid var(--dsw-alias-border-l1); cursor: pointer; outline: none;
      }
      .swrm-task-row:hover { background: color-mix(in srgb, var(--dsw-alias-label-primary) 5%, transparent); }
      .swrm-task-row.is-selected { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent); }
      .swrm-task-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
      .swrm-task-title { font-size: 13px; font-weight: 550; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .swrm-task-meta { font-size: 11.5px; color: var(--dsw-alias-label-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .swrm-task-side { display: flex; align-items: center; gap: 5px; flex: none; }
      .swrm-task-time { font-size: 11.5px; font-variant-numeric: tabular-nums; color: var(--dsw-alias-state-warn-primary); }
      .swrm-mini-btn {
        height: 24px; padding: 0 7px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 6px; background: transparent;
        color: var(--dsw-alias-label-secondary); font: inherit; font-size: 11.5px; cursor: pointer; outline: none; white-space: nowrap;
      }
      .swrm-mini-btn:hover:not(:disabled) { color: var(--dsw-alias-brand-primary); border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 40%, transparent); }
      .swrm-mini-btn.is-danger:hover:not(:disabled) { color: var(--dsw-alias-state-error-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 40%, transparent); }
      .swrm-mini-btn:disabled { opacity: .4; cursor: default; }
      .swrm-terminal { display: flex; flex-direction: column; gap: 5px; }
      .swrm-terminal-actions { display: flex; align-items: center; gap: 8px; }
      .swrm-detail {
        display: flex; flex-direction: column; gap: 9px; padding: 12px; border: 1px solid var(--dsw-alias-border-l2);
        border-radius: 12px; background: var(--dsw-alias-bg-base);
      }
      .swrm-detail-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
      .swrm-detail-kicker { font-size: 11px; color: var(--dsw-alias-label-secondary); letter-spacing: .04em; text-transform: uppercase; }
      .swrm-detail-title { font-size: 14px; font-weight: 650; line-height: 1.4; }
      .swrm-detail-head-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
      .swrm-detail-meta { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 11.5px; color: var(--dsw-alias-label-secondary); }
      .swrm-inline-loading { display: flex; align-items: center; gap: 7px; font-size: 12px; color: var(--dsw-alias-label-secondary); }
      .swrm-stream-block { display: flex; flex-direction: column; gap: 4px; }
      .swrm-pre {
        margin: 0; padding: 9px 10px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; background: var(--dsw-alias-bg-layer-1);
        color: var(--dsw-alias-label-primary); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 11.8px; line-height: 1.55; white-space: pre-wrap; word-break: break-word; max-height: 340px; overflow: auto;
      }
      .swrm-stream-pre { max-height: 220px; }
      .swrm-validation {
        display: flex; flex-direction: column; gap: 6px; padding: 10px; border-radius: 10px;
        border: 1px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 30%, var(--dsw-alias-border-l1));
        background: color-mix(in srgb, var(--dsw-alias-brand-primary) 4%, var(--dsw-alias-bg-base));
      }
      .swrm-validation.is-pending { flex-direction: row; align-items: center; font-size: 12px; color: var(--dsw-alias-label-secondary); }
      .swrm-validation-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
      .swrm-flag-row { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
      .swrm-flag { display: inline-flex; align-items: center; padding: 1px 6px; border-radius: 999px; font-size: 10.5px; font-weight: 600; border: 1px solid var(--dsw-alias-border-l1); color: var(--dsw-alias-label-secondary); }
      .swrm-flag.is-good { color: var(--dsw-alias-state-success-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 40%, transparent); }
      .swrm-flag.is-bad { color: var(--dsw-alias-state-error-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 40%, transparent); }
      .swrm-flag.is-risk-low { color: var(--dsw-alias-state-success-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 40%, transparent); }
      .swrm-flag.is-risk-medium { color: var(--dsw-alias-state-warn-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 40%, transparent); }
      .swrm-flag.is-risk-high { color: var(--dsw-alias-state-error-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 40%, transparent); }
      .swrm-note-list { margin: 0; padding-left: 17px; display: flex; flex-direction: column; gap: 2px; font-size: 12px; line-height: 1.45; color: var(--dsw-alias-label-secondary); }

      .swrm-launcher { display: flex; flex-direction: column; gap: 10px; padding: 13px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; background: var(--dsw-alias-bg-base); }
      .swrm-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
      .swrm-input, .swrm-textarea, .swrm-select {
        width: 100%; box-sizing: border-box; padding: 7px 9px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px;
        background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; line-height: 1.45; outline: none;
      }
      .swrm-textarea { resize: vertical; min-height: 82px; }
      .swrm-select { appearance: auto; }
      .swrm-input:focus-visible, .swrm-textarea:focus-visible, .swrm-select:focus-visible { border-color: var(--dsw-alias-brand-primary); box-shadow: 0 0 0 2px var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); }
      .swrm-input::placeholder, .swrm-textarea::placeholder { color: var(--dsw-alias-label-secondary); opacity: .62; }
      .swrm-launch-foot { display: flex; justify-content: flex-end; padding-top: 2px; }
      .swrm-plan-list { display: flex; flex-direction: column; gap: 10px; }
      .swrm-plan-card { display: flex; flex-direction: column; gap: 7px; padding: 11px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 11px; background: var(--dsw-alias-bg-base); }
      .swrm-plan-card.is-selected { border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 50%, var(--dsw-alias-border-l1)); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 4%, var(--dsw-alias-bg-base)); }
      .swrm-plan-card.is-degraded { border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 42%, var(--dsw-alias-border-l1)); }
      .swrm-plan-card-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
      .swrm-plan-card-title { display: flex; flex-direction: column; gap: 2px; font-size: 13px; font-weight: 650; line-height: 1.4; min-width: 0; }
      .swrm-plan-badges { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
      .swrm-scores { display: flex; flex-direction: column; gap: 4px; }
      .swrm-score-row { display: grid; grid-template-columns: 64px 1fr 36px; align-items: center; gap: 7px; font-size: 11px; }
      .swrm-score-label { color: var(--dsw-alias-label-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .swrm-score-track { height: 5px; overflow: hidden; border-radius: 999px; background: var(--dsw-alias-bg-layer-2); }
      .swrm-score-fill { display: block; height: 100%; border-radius: inherit; background: var(--dsw-alias-brand-primary); }
      .swrm-score-value { font-variant-numeric: tabular-nums; text-align: right; color: var(--dsw-alias-label-primary); font-weight: 600; }
      .swrm-plan-meta { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 11.5px; color: var(--dsw-alias-label-secondary); }
      .swrm-plan-switch { display: flex; justify-content: flex-end; }
      .swrm-plan-subtasks { display: flex; flex-direction: column; max-height: 280px; overflow-y: auto; border: 1px solid var(--dsw-alias-border-l1); border-radius: 9px; background: var(--dsw-alias-bg-base); }
      .swrm-plan-task { display: flex; align-items: flex-start; gap: 8px; padding: 8px 9px; border-bottom: 1px solid var(--dsw-alias-border-l1); }
      .swrm-plan-task:last-child { border-bottom: none; }
      .swrm-plan-task-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
      .swrm-plan-task-title { font-size: 12.5px; font-weight: 550; line-height: 1.4; overflow-wrap: anywhere; }
      .swrm-plan-task-actions { display: flex; align-items: center; gap: 4px; flex: none; }
      .swrm-plan-editor { display: flex; flex-direction: column; gap: 8px; padding-top: 4px; border-top: 1px dashed var(--dsw-alias-border-l2); }
      .swrm-plan-editor-actions { display: flex; justify-content: flex-end; gap: 6px; }

      .swrm-history-card { gap: 8px; }
      .swrm-history-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px 12px; }
      .swrm-history-grid > div { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
      .swrm-history-grid strong { font-size: 12.5px; font-weight: 600; overflow-wrap: anywhere; }
      .swrm-history-failed { display: flex; flex-direction: column; gap: 3px; }
      .swrm-pref-list { display: flex; flex-direction: column; }
      .swrm-pref-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 10px 0; border-top: 1px solid var(--dsw-alias-border-l1); }
      .swrm-pref-row:first-child { border-top: none; padding-top: 0; }
      .swrm-pref-copy { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
      .swrm-pref-control { flex: none; display: flex; align-items: center; max-width: 62%; justify-content: flex-end; }
      .swrm-pill-group { display: inline-flex; align-items: center; gap: 4px; flex-wrap: wrap; justify-content: flex-end; }
      .swrm-pill-btn {
        height: 26px; padding: 0 9px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 999px; background: transparent;
        color: var(--dsw-alias-label-secondary); font: inherit; font-size: 12px; cursor: pointer; outline: none; white-space: nowrap;
      }
      .swrm-pill-btn.is-active { color: var(--dsw-alias-brand-primary); border-color: var(--dsw-alias-brand-primary); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent); font-weight: 600; }
      .swrm-native-limit { font-size: 13px; font-weight: 600; }
      .swrm-log-list { display: flex; flex-direction: column; gap: 6px; max-height: 320px; overflow-y: auto; padding: 8px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 9px; background: var(--dsw-alias-bg-base); }
      .swrm-log-entry { padding-left: 8px; border-left: 2px solid var(--dsw-alias-border-l2); font-size: 11.5px; }
      .swrm-log-entry.is-warning { border-left-color: var(--dsw-alias-state-warn-primary); }
      .swrm-log-entry.is-error, .swrm-log-entry.is-fatal { border-left-color: var(--dsw-alias-state-error-primary); }
      .swrm-log-meta { display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap; color: var(--dsw-alias-label-secondary); }
      .swrm-log-level { font-weight: 700; letter-spacing: .04em; }
      .swrm-log-message { color: var(--dsw-alias-label-primary); font-weight: 500; overflow-wrap: anywhere; }
      .swrm-log-detail { margin-top: 4px; max-height: 160px; font-size: 11px; }
      .swrm-toast {
        position: fixed; top: max(18px, var(--dsh-frame-overlay-top, 18px)); right: 18px; z-index: 11000; width: min(420px, calc(100vw - 36px)); box-sizing: border-box;
        padding: 11px 12px; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l1);
        border-left: 3px solid var(--dsw-alias-state-error-primary); background: var(--dsw-alias-bg-overlay);
        color: var(--dsw-alias-label-primary); box-shadow: 0 12px 36px color-mix(in srgb, var(--dsw-alias-label-primary) 20%, transparent);
        font-size: 12.5px; line-height: 1.45;
      }
      .swrm-toast-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 4px; }
      .swrm-toast-title { font-weight: 650; color: var(--dsw-alias-state-error-primary); }
      .swrm-toast-body { white-space: pre-wrap; word-break: break-word; }
      .swrm-guide { gap: 8px; }
      .swrm-guide-steps { margin: 0; padding-left: 18px; font-size: 12px; line-height: 1.55; color: var(--dsw-alias-label-secondary); display: flex; flex-direction: column; gap: 4px; }
      .swrm-guide-foot { margin-top: 2px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; justify-content: flex-start; }
      .swrm-drawer-warning {
        margin-top: 4px; max-width: 100%; font-size: 11px; line-height: 1.4;
        color: var(--dsw-alias-state-warn-primary); opacity: .95;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      .swrm-policy-controls { display: flex; align-items: flex-start; gap: 10px 16px; flex-wrap: wrap; padding-top: 8px; border-top: 1px solid var(--dsw-alias-border-l1); }
      .swrm-policy-group { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
      .swrm-advanced { display: flex; flex-direction: column; gap: 8px; margin-bottom: 12px; padding: 10px 12px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; background: var(--dsw-alias-bg-base); }
      .swrm-advanced .swrm-switch-row { border: none; padding: 0; }
      .swrm-advanced-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
      .swrm-pill-group-start { justify-content: flex-start; }
      .swrm-pill-btn:disabled, .swrm-tier-card:disabled { opacity: .5; cursor: default; }
      .swrm-vlist:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: 1px; }
      .swrm-task-row:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: -2px; }
      .swrm-alert-inline { justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
      .swrm-history-summary { display: flex; flex-direction: column; gap: 2px; }
      .swrm-stress-card { border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 35%, var(--dsw-alias-border-l1)); }
      .swrm-stress-chip { color: var(--dsw-alias-state-warn-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 45%, transparent); }

      /* ---- Mission control runtime ---- */
      .swrm-mission {
        position: relative; gap: 11px; padding: 16px; border-radius: 16px; overflow: hidden;
        border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 26%, var(--dsw-alias-border-l1));
        background:
          radial-gradient(120% 140% at 100% 0%, color-mix(in srgb, var(--dsw-alias-brand-primary) 16%, transparent) 0%, transparent 56%),
          linear-gradient(150deg, color-mix(in srgb, var(--dsw-alias-bg-layer-2) 66%, var(--dsw-alias-bg-base)), var(--dsw-alias-bg-base));
        box-shadow: 0 10px 28px color-mix(in srgb, var(--dsw-alias-label-primary) 7%, transparent);
      }
      .swrm-mission.is-completed { border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 30%, var(--dsw-alias-border-l1)); }
      .swrm-mission.is-failed, .swrm-mission.is-cancelled { border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 28%, var(--dsw-alias-border-l1)); }
      .swrm-mission-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
      .swrm-mission-heading { min-width: 0; }
      .swrm-mission-kicker {
        font-size: 10px; font-weight: 700; letter-spacing: .12em; text-transform: uppercase;
        color: var(--dsw-alias-brand-primary);
      }
      .swrm-mission-status { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 6px; }
      .swrm-mission-stop { flex: none; }
      .swrm-mission-task {
        font-size: 15px; line-height: 1.45; font-weight: 650; letter-spacing: -.01em;
        display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere;
      }
      .swrm-mission-hint-row { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
      .swrm-mission-hint { margin: 0; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-secondary); }
      .swrm-mission-plan {
        font-size: 11.5px; color: var(--dsw-alias-label-secondary);
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      .swrm-mission-stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
      .swrm-mission-stat {
        display: flex; flex-direction: column; gap: 2px; min-width: 0; padding: 8px 9px;
        border: 1px solid color-mix(in srgb, var(--dsw-alias-border-l1) 72%, transparent);
        border-radius: 10px; background: color-mix(in srgb, var(--dsw-alias-bg-base) 70%, transparent);
      }
      .swrm-mission-stat-label {
        font-size: 10.5px; color: var(--dsw-alias-label-secondary);
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      .swrm-mission-stat-value {
        font-size: 14px; font-weight: 650; font-variant-numeric: tabular-nums;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      .swrm-mission-progress-wrap { display: flex; flex-direction: column; gap: 4px; }
      .swrm-mission-progress { height: 5px; }

      .swrm-attention {
        display: flex; flex-direction: column; gap: 8px; padding: 10px 11px; border-radius: 14px;
        border: 1px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary) 34%, var(--dsw-alias-border-l1));
        background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 6%, var(--dsw-alias-bg-base));
      }
      .swrm-attention-head { display: flex; align-items: center; gap: 6px; }
      .swrm-attention-dot {
        width: 18px; height: 18px; flex: none; display: inline-flex; align-items: center; justify-content: center;
        border-radius: 50%; font-size: 11px; font-weight: 700;
        color: var(--dsw-alias-bg-base); background: var(--dsw-alias-state-warn-primary);
      }
      .swrm-attention-title { font-size: 12.5px; font-weight: 650; color: var(--dsw-alias-state-warn-primary); }
      .swrm-attention-count {
        margin-left: auto; min-width: 18px; height: 18px; padding: 0 5px; box-sizing: border-box;
        display: inline-flex; align-items: center; justify-content: center; border-radius: 999px;
        font-size: 10px; font-weight: 650; color: var(--dsw-alias-state-warn-primary);
        background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, transparent);
      }
      .swrm-attention-list { display: flex; flex-direction: column; gap: 6px; }
      .swrm-attention-item {
        display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; padding: 8px 9px;
        border: 1px solid color-mix(in srgb, var(--dsw-alias-border-l1) 72%, transparent); border-radius: 10px;
        background: color-mix(in srgb, var(--dsw-alias-bg-base) 84%, transparent);
      }
      .swrm-attention-item.is-error { border-left: 2px solid var(--dsw-alias-state-error-primary); }
      .swrm-attention-item.is-warning { border-left: 2px solid var(--dsw-alias-state-warn-primary); }
      .swrm-attention-copy { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
      .swrm-attention-item-title { font-size: 12px; font-weight: 600; line-height: 1.4; overflow-wrap: anywhere; }
      .swrm-attention-text { font-size: 11.5px; line-height: 1.45; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
      .swrm-attention-actions { display: flex; align-items: center; gap: 5px; flex: none; flex-wrap: wrap; justify-content: flex-end; }
      .swrm-attention-more { padding-left: 4px; font-size: 11px; color: var(--dsw-alias-label-secondary); }
      .swrm-mini-btn.is-primary {
        color: var(--dsw-alias-brand-primary);
        border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 45%, transparent);
        background: color-mix(in srgb, var(--dsw-alias-brand-primary) 8%, transparent);
      }

      .swrm-artifacts { display: flex; flex-direction: column; gap: 7px; }
      .swrm-artifact-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
      .swrm-artifact {
        position: relative; display: flex; flex-direction: column; align-items: flex-start; gap: 3px; min-width: 0;
        padding: 10px 24px 11px 11px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px;
        background: color-mix(in srgb, var(--dsw-alias-bg-layer-2) 34%, var(--dsw-alias-bg-base));
        color: var(--dsw-alias-label-primary); font: inherit; text-align: left; cursor: pointer; outline: none;
        transition: border-color .14s ease, background .14s ease, transform .14s ease;
      }
      .swrm-artifact:hover {
        border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 46%, var(--dsw-alias-border-l1));
        background: color-mix(in srgb, var(--dsw-alias-brand-primary) 5%, var(--dsw-alias-bg-base));
        transform: translateY(-1px);
      }
      .swrm-artifact:focus-visible { box-shadow: 0 0 0 2px var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); }
      .swrm-artifact-kicker { font-size: 9.5px; font-weight: 700; letter-spacing: .1em; color: var(--dsw-alias-brand-primary); }
      .swrm-artifact-title {
        font-size: 12.5px; line-height: 1.35; font-weight: 650; overflow-wrap: anywhere;
        display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
      }
      .swrm-artifact-meta { font-size: 11px; line-height: 1.4; color: var(--dsw-alias-label-secondary); }
      .swrm-artifact-arrow { position: absolute; top: 10px; right: 10px; font-size: 12px; color: var(--dsw-alias-label-secondary); }

      .swrm-live { gap: 8px; }
      .swrm-live-title-wrap { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0; }
      .swrm-live-pulse {
        width: 7px; height: 7px; flex: none; border-radius: 50%; background: var(--dsw-alias-state-success-primary);
        animation: swrm-ping 1.8s ease-out infinite;
      }
      @keyframes swrm-ping {
        0% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--dsw-alias-state-success-primary) 55%, transparent); }
        70% { box-shadow: 0 0 0 6px transparent; }
        100% { box-shadow: 0 0 0 0 transparent; }
      }
      .swrm-live-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
      .swrm-live-card {
        display: flex; flex-direction: column; align-items: stretch; gap: 5px; min-width: 0; padding: 10px 11px;
        border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; background: var(--dsw-alias-bg-base);
        color: var(--dsw-alias-label-primary); font: inherit; text-align: left; cursor: pointer; outline: none;
        transition: border-color .14s ease, background .14s ease, box-shadow .14s ease;
      }
      .swrm-live-card:hover { border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 40%, var(--dsw-alias-border-l1)); }
      .swrm-live-card.is-selected {
        border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 62%, var(--dsw-alias-border-l1));
        background: color-mix(in srgb, var(--dsw-alias-brand-primary) 5%, var(--dsw-alias-bg-base));
        box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--dsw-alias-brand-primary) 20%, transparent);
      }
      .swrm-live-card:focus-visible { box-shadow: 0 0 0 2px var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); }
      .swrm-live-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
      .swrm-live-state { display: inline-flex; align-items: center; gap: 5px; min-width: 0; font-size: 10.5px; font-weight: 600; color: var(--dsw-alias-label-secondary); }
      .swrm-live-elapsed { flex: none; font-size: 10.5px; font-variant-numeric: tabular-nums; color: var(--dsw-alias-label-secondary); }
      .swrm-live-name {
        font-size: 12.5px; font-weight: 600; line-height: 1.35; overflow-wrap: anywhere;
        display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
      }
      .swrm-live-stream {
        min-height: 32px; font-size: 11.2px; line-height: 1.45; color: var(--dsw-alias-label-secondary);
        display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere;
      }
      .swrm-live-foot {
        display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-top: auto;
        font-size: 10px; color: var(--dsw-alias-label-secondary); opacity: .9;
      }
      .swrm-live-empty {
        display: flex; align-items: center; gap: 8px; padding: 12px; border-radius: 11px;
        border: 1px dashed var(--dsw-alias-border-l2); background: color-mix(in srgb, var(--dsw-alias-bg-base) 65%, transparent);
        color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.45;
      }

      .swrm-activity { gap: 8px; }
      .swrm-event-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
      .swrm-event { position: relative; display: flex; gap: 8px; padding: 5px 0; }
      .swrm-event-rail { position: relative; width: 9px; flex: none; display: flex; justify-content: center; padding-top: 5px; }
      .swrm-event-rail::after { content: ''; position: absolute; top: 14px; bottom: -8px; width: 1px; background: var(--dsw-alias-border-l1); }
      .swrm-event:last-child .swrm-event-rail::after { display: none; }
      .swrm-event-dot {
        position: relative; z-index: 1; width: 7px; height: 7px; border-radius: 50%;
        background: var(--dsw-alias-label-secondary);
        box-shadow: 0 0 0 2px var(--dsw-alias-bg-layer-1);
      }
      .swrm-event.is-success .swrm-event-dot { background: var(--dsw-alias-state-success-primary); }
      .swrm-event.is-error .swrm-event-dot { background: var(--dsw-alias-state-error-primary); }
      .swrm-event.is-warning .swrm-event-dot { background: var(--dsw-alias-state-warn-primary); }
      .swrm-event.is-running .swrm-event-dot, .swrm-event.is-plan .swrm-event-dot { background: var(--dsw-alias-brand-primary); }
      .swrm-event-body {
        flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; padding: 0;
        border: none; background: transparent; color: inherit; font: inherit; text-align: left;
      }
      .swrm-event-body.is-button { cursor: pointer; border-radius: 7px; }
      .swrm-event-body.is-button:hover .swrm-event-title { color: var(--dsw-alias-brand-primary); }
      .swrm-event-body.is-button:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: 2px; }
      .swrm-event-top { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
      .swrm-event-title { font-size: 12px; font-weight: 600; line-height: 1.4; }
      .swrm-event-time { flex: none; font-size: 10px; font-variant-numeric: tabular-nums; color: var(--dsw-alias-label-secondary); }
      .swrm-event-detail {
        font-size: 11.5px; line-height: 1.45; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere;
        display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
      }
      .swrm-activity-toggle { align-self: flex-start; margin-top: 2px; }

      .swrm-filter-bar { display: flex; align-items: center; gap: 5px; overflow-x: auto; padding-bottom: 2px; scrollbar-width: none; }
      .swrm-filter-bar::-webkit-scrollbar { display: none; }
      .swrm-filter-chip {
        flex: none; display: inline-flex; align-items: center; gap: 5px; height: 26px; padding: 0 9px;
        border: 1px solid var(--dsw-alias-border-l1); border-radius: 999px; background: transparent;
        color: var(--dsw-alias-label-secondary); font: inherit; font-size: 11.5px; cursor: pointer; outline: none; white-space: nowrap;
      }
      .swrm-filter-chip:hover { color: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-border-l2); }
      .swrm-filter-chip.is-active {
        color: var(--dsw-alias-brand-primary); border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 50%, transparent);
        background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent); font-weight: 600;
      }
      .swrm-filter-chip:focus-visible { box-shadow: 0 0 0 2px var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); }
      .swrm-filter-count { font-size: 10px; font-variant-numeric: tabular-nums; opacity: .8; }
      .swrm-board-empty {
        padding: 14px; border: 1px dashed var(--dsw-alias-border-l2); border-radius: 11px;
        color: var(--dsw-alias-label-secondary); font-size: 12px; text-align: center;
      }

      .swrm-fold {
        border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; overflow: hidden;
        background: color-mix(in srgb, var(--dsw-alias-bg-layer-2) 28%, var(--dsw-alias-bg-base));
      }
      .swrm-fold-head {
        width: 100%; box-sizing: border-box; display: flex; align-items: center; gap: 7px; padding: 10px 11px;
        border: none; background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px;
        text-align: left; cursor: pointer; outline: none;
      }
      .swrm-fold-head:hover { background: color-mix(in srgb, var(--dsw-alias-label-primary) 4%, transparent); }
      .swrm-fold-head:focus-visible { box-shadow: inset 0 0 0 2px var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); }
      .swrm-fold-chevron { flex: none; width: 10px; color: var(--dsw-alias-label-secondary); font-size: 11px; }
      .swrm-fold-title { flex: 1; min-width: 0; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .swrm-fold-meta { flex: none; font-size: 10.5px; color: var(--dsw-alias-label-secondary); }
      .swrm-fold-summary { padding: 0 11px 10px 28px; font-size: 11px; line-height: 1.45; color: var(--dsw-alias-label-secondary); }
      .swrm-fold.is-open .swrm-fold-summary { display: none; }
      .swrm-fold.is-open .swrm-health .swrm-fold-summary { display: none; }
      .swrm-fold-body {
        display: flex; flex-direction: column; gap: 10px; padding: 10px 11px 12px;
        border-top: 1px solid color-mix(in srgb, var(--dsw-alias-border-l1) 62%, transparent);
      }
      .swrm-fold-body .swrm-card { padding: 0; border: none; background: transparent; box-shadow: none; }
      .swrm-control-kv-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; padding-top: 8px; border-top: 1px solid var(--dsw-alias-border-l1); }
      .swrm-control-kv-grid .swrm-kv { flex-direction: column; align-items: flex-start; gap: 2px; }
      .swrm-control-kv-grid .swrm-kv-value { text-align: left; font-size: 11.5px; }

      .swrm-output-hero {
        gap: 10px; border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 24%, var(--dsw-alias-border-l1));
        background: linear-gradient(150deg, color-mix(in srgb, var(--dsw-alias-brand-primary) 5%, var(--dsw-alias-bg-base)), var(--dsw-alias-bg-base));
      }
      .swrm-output-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
      .swrm-output-title { display: flex; align-items: center; gap: 7px; margin-top: 3px; font-size: 18px; font-weight: 650; letter-spacing: -.01em; }
      .swrm-output-task {
        font-size: 13px; line-height: 1.45; font-weight: 600; overflow-wrap: anywhere;
        display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
      }
      .swrm-output-meta { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
      .swrm-output-waiting { border-style: dashed; }
      .swrm-output-reports { gap: 8px; }

      .swrm-task-row { padding: 0 10px 0 12px; }
      .swrm-task-row::before {
        content: ''; position: absolute; left: 0; top: 13px; bottom: 13px; width: 3px;
        border-radius: 0 2px 2px 0; background: transparent;
      }
      .swrm-task-row[data-status="running"]::before, .swrm-task-row[data-status="queued"]::before { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 65%, transparent); }
      .swrm-task-row[data-status="validating"]::before, .swrm-task-row[data-status="sleeping"]::before { background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 70%, transparent); }
      .swrm-task-row[data-status="completed"]::before { background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 65%, transparent); }
      .swrm-task-row[data-status="failed"]::before { background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 70%, transparent); }

      /* ---- Live run dock above the composer ---- */
      .swrm-live-dock {
        display: flex; align-items: stretch; gap: 6px; width: 100%; box-sizing: border-box; margin-bottom: 8px;
        padding: 8px 9px 8px 10px; border-radius: 14px; font-size: 12.5px; line-height: 1.4;
        color: var(--dsw-alias-label-primary);
        border: 1px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 26%, var(--dsw-alias-border-l1));
        background: linear-gradient(120deg, color-mix(in srgb, var(--dsw-alias-brand-primary) 9%, var(--dsw-alias-bg-layer-1)), color-mix(in srgb, var(--dsw-alias-bg-layer-2) 50%, var(--dsw-alias-bg-layer-1)));
        box-shadow: 0 6px 20px color-mix(in srgb, var(--dsw-alias-label-primary) 7%, transparent);
      }
      .swrm-live-dock.is-completed {
        border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 30%, var(--dsw-alias-border-l1));
        background: linear-gradient(120deg, color-mix(in srgb, var(--dsw-alias-state-success-primary) 8%, var(--dsw-alias-bg-layer-1)), color-mix(in srgb, var(--dsw-alias-bg-layer-2) 50%, var(--dsw-alias-bg-layer-1)));
      }
      .swrm-live-dock.is-failed, .swrm-live-dock.is-cancelled {
        border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 28%, var(--dsw-alias-border-l1));
      }
      .swrm-live-dock-main {
        flex: 1; min-width: 0; display: flex; align-items: center; gap: 9px; padding: 0; border: none;
        border-radius: 9px; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; outline: none;
      }
      .swrm-live-dock-main:focus-visible { box-shadow: 0 0 0 2px var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); }
      .swrm-live-dock-icon {
        width: 26px; height: 26px; flex: none; display: inline-flex; align-items: center; justify-content: center;
        border-radius: 50%; color: var(--dsw-alias-brand-primary);
        background: color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent);
      }
      .swrm-live-dock.is-completed .swrm-live-dock-icon { color: var(--dsw-alias-state-success-primary); background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 14%, transparent); }
      .swrm-live-dock-icon .swrm-spinner { width: 14px; height: 14px; }
      .swrm-live-dock-copy { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
      .swrm-live-dock-line { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0; }
      .swrm-live-dock-kicker { font-size: 10.5px; font-weight: 700; letter-spacing: .04em; color: var(--dsw-alias-brand-primary); }
      .swrm-live-dock-phase { font-size: 12px; font-weight: 650; }
      .swrm-live-dock-tier { font-size: 10px; padding: 1px 6px; }
      .swrm-live-dock-attention {
        padding: 1px 6px; border-radius: 999px; font-size: 10px; font-weight: 600;
        color: var(--dsw-alias-state-warn-primary);
        border: 1px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary) 40%, transparent);
        background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 9%, transparent);
      }
      .swrm-live-dock-sub { font-size: 11.5px; color: var(--dsw-alias-label-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .swrm-live-dock-bar { display: block; height: 3px; margin-top: 2px; border-radius: 999px; overflow: hidden; background: color-mix(in srgb, var(--dsw-alias-border-l1) 75%, transparent); }
      .swrm-live-dock-bar > span { display: block; height: 100%; border-radius: inherit; background: var(--dsw-alias-brand-primary); transition: width .2s ease; }
      .swrm-live-dock.is-completed .swrm-live-dock-bar > span { background: var(--dsw-alias-state-success-primary); }
      .swrm-live-dock-time { flex: none; align-self: center; font-size: 10.5px; font-variant-numeric: tabular-nums; color: var(--dsw-alias-label-secondary); }
      .swrm-live-dock-actions { display: flex; align-items: center; gap: 2px; flex: none; }
      .swrm-live-dock-actions .swrm-btn { height: 26px; padding: 0 8px; font-size: 11px; }
      .swrm-live-dock-close { width: 24px; height: 24px; }

      @media (max-width: 640px) {
        .swrm-mission-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        .swrm-live-grid { grid-template-columns: 1fr; }
        .swrm-artifact-grid { grid-template-columns: 1fr; }
        .swrm-control-kv-grid { grid-template-columns: 1fr; }
        .swrm-drawer { width: 100vw; }
        .swrm-live-dock { flex-wrap: wrap; }
        .swrm-live-dock-time { display: none; }
      }
      @media (prefers-reduced-motion: reduce) {
        .swrm-live-pulse, .swrm-tab-dot, .swrm-trigger-dot { animation: none; }
        .swrm-artifact, .swrm-live-card, .swrm-progress > span, .swrm-live-dock-bar > span { transition: none; }
      }
      @media (max-width: 560px) {
        .swrm-tier-grid { grid-template-columns: 1fr; }
        .swrm-advanced-grid { grid-template-columns: 1fr; }
        .swrm-count-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
        .swrm-metrics-grid { grid-template-columns: 1fr; }
        .swrm-drawer { width: 100vw; }
      }
    `

    function useNoDocumentPortal() {
      return null
    }

    function Overlay({ t, useDocumentPortal: usePortalProp }) {
      const state = useStore()
      const snapshot = state.snapshot
      const pending = snapshot && snapshot.pending ? snapshot.pending : null
      const Portal = typeof usePortalProp === 'function' ? usePortalProp() : useNoDocumentPortal()
      useEffect(() => {
        if (!state.drawerOpen || pending) return undefined
        const onKeyDown = (event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            store.closeDrawer()
          }
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
      }, [state.drawerOpen, pending && pending.id])
      const content = [
        pending ? h(ConfirmModal, { key: pending.id, t, snapshot, pending, prefs: state.prefs }) : null,
        state.drawerOpen && state.activeSessionId
          ? h(Drawer, { key: 'drawer', t, state, snapshot })
          : null,
        state.error ? h(ErrorToast, { key: 'toast', t, message: state.error }) : null,
      ].filter(Boolean)
      return h(React.Fragment, null,
        h('style', { key: 'style' }, CSS),
        content.length > 0
          ? (Portal ? h(Portal, { key: 'portal' }, ...content) : h(React.Fragment, { key: 'inline' }, ...content))
          : null)
    }

    return {
      inject: ['slots', 'locale', 'layout'],
      apply(ctx) {
        ctx.effect(() => {
          const syncPanel = () => {
            globalPanelOpen = Boolean(ctx.layout?.panelInfo?.getSnapshot?.().activePanelId)
          }
          syncPanel()
          const unsubscribe = ctx.layout?.panelInfo?.subscribe?.(syncPanel)
          return typeof unsubscribe === 'function' ? unsubscribe : () => {}
        }, 'swarm-it: layout panel awareness')
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'swarm-it: dictionaries')
        ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
          name: 'conversation.input.left',
          id: 'swarm-it',
          order: 25,
          locale: NS,
        }, SwarmButton))
        ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
          name: 'conversation.input.dock',
          id: 'swarm-it.live',
          order: 12,
          locale: NS,
        }, LiveRunDock))
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'swarm-it.overlay',
          order: 40,
          locale: NS,
        }, Overlay))
      },
    }
  },
})
