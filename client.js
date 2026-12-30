/**
 * Browser half of the session board bundle.
 *
 * The Host owns the task lifecycle (running → idle = one finished operation);
 * this half polls `session-board/state` for that lifecycle, the notice feed,
 * and the settings. It still reads the shared client tables for the Session
 * catalog, Workspace names, pending interactions, and unread completion marks,
 * so a page keeps working for Sessions the Host does not track yet.
 *
 * Contributions:
 *  - `sidebar.panellist` — the panel icon and its nav row.
 *  - `sidebar.panellist.trailing` — a count (expanded) or dot (collapsed rail)
 *    of Sessions that want attention.
 *  - `main` (`key: session-board`) — the board (remembers last filter tab, defaults to 全部) with
 *    the desktop-pet toggle in its header and a reminder-settings modal.
 *  - `shell.overlay` — reminder cards raised from the Host notice feed, with a
 *    Web Audio chime when the system notification is not sounding.
 *
 * Session rows keep their shipped status dots, so this plugin marks nothing in
 * the list. Blank, subagent, side, and archived Sessions stay hidden.
 */

window.__ModuleLoader__.load({
  id: '@caojianfei/dsh-session-board',
  factory(require) {
    const React = require('react')
    /** Session-menu icons, the same faces the workspace sidebar's menu uses. */
    const primitives = require('@deepseek-ai/dsh-client-ui-primitives/client')
    const {
      IconPinFillRegular,
      IconPinOutlineRegular,
      IconEditOutlineRegular,
      IconMailReadOutlineRegular,
      IconMailUnreadOutlineRegular,
      IconBranchOutlineRegular,
      IconCopyOutlineRegular,
      IconArchiveOutlineRegular,
      IconArchiveOffOutlineRegular,
      IconUnarchiveOutlineRegular,
      IconSearchOutlineRegular,
      IconFolderCloseRegular,
      IconFolderOpenRegular,
      IconPlusOutlineRegular,
      IconSlidersTwoOutlineRegular,
      IconFlatListOutlineRegular,
      IconQueueOutlineRegular,
      IconChevronsUpDownOutlineRegular,
      IconCloseFillRegular,
      IconNewChatOutlineRegular,
      IconEllipsisOutlineRegular,
      IconWorkspaceTreeOutlineRegular,
      IconClockOutlineRegular,
      IconLayersOutlineRegular,
      IconWarningOutlineRegular,
      IconCloseCircleFillRegular,
      IconPlayOutlineRegular,
      StateDot,
      Tooltip,
      HoverCard,
      HoverCardGroup,
      Modal,
      Button,
      Menu,
      Toast,
      MarqueeText,
      useHoverMarquee,
      relativeTime,
    } = primitives
    const h = React.createElement
    const { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } = React

    /** Dictionary namespace and main-panel key share one id. */
    const NS = 'session-board'
    const PANEL_ID = 'session-board'
    /** Reminder cards stay this long, and at most this many stay queued. */
    const REMIND_MS = 9000
    const REMIND_MAX = 3
    /** How often the page asks the Host for lifecycle state and notices. */
    const POLL_MS = 1000

    const zh = {
      'panel': '会话看板',
      'title': '会话看板',
      'subtitle': '跨项目查看每个会话：进行中、待审批、失败或空闲',
      'summary': '{running} 个进行中 · {needs} 个待审批 · {failed} 个失败 · {idle} 个空闲',
      'filter.all': '全部',
      'filter.needs': '待审批',
      'filter.failed': '失败',
      'filter.running': '进行中',
      'filter.recent': '最近',
      'expand.all': '一键展开',
      'collapse.all': '一键收起',
      'tab.recent': '最近',
      'recent.window': '最近 {count} 小时内有活动的会话',
      'empty.recent.title': '最近没有活动的会话',
      'empty.recent.body': '调大设置里的“最近窗口（小时）”可以回看更早的会话。',
      'state.running': '进行中',
      'state.needs': '待审批',
      'kind.approval': '等待批准',
      'kind.question': '等待回答',
      'kind.planReview': '等待审阅计划',
      'kind.other': '等待交互',
      'running.elapsed': '已运行 {duration}',
      'running.spinner': '正在运行',
      'project.unknown': '未归入项目',
      'project.count': '{count} 个会话',
      'project.countOne': '1 个会话',
      'group.expand': '展开项目',
      'group.collapse': '收起项目',
      'empty.title': '还没有会话',
      'empty.body': '新建会话或运行任务后，会话会按项目列在这里。',
      'empty.running.title': '当前没有进行中的会话',
      'empty.running.body': '切换上方筛选可以查看待审批或失败的会话。',
      'empty.filtered': '当前筛选下没有会话。',
      'open': '打开会话：{title}',
      'markRead': '标记已读',
      'badge.count': '{count} 个会话待处理',
      'row.truncated': '空闲 · 输出达上限',
      'row.failed': '执行失败',
      'row.ranAt': '上次完成：{when}',
      'row.pinned': '已置顶',
      'row.menu': '会话操作：{title}',
      'menu.pin': '置顶会话',
      'menu.unpin': '取消置顶',
      'menu.rename': '重命名会话',
      'menu.renameSave': '保存名称',
      'menu.unread': '标为未读',
      'menu.read': '标为已读',
      'menu.fork': '分叉会话',
      'menu.copyId': '复制 sessionId',
      'menu.archive': '归档会话',
      'menu.pinned': '已置顶',
      'menu.unpinned': '已取消置顶',
      'menu.renamed': '已重命名',
      'menu.renameFailed': '重命名失败',
      'menu.markedRead': '已标为已读',
      'menu.markedUnread': '已标为未读',
      'menu.forked': '已分叉会话',
      'menu.copied': '已复制 sessionId',
      'menu.copyFailed': '复制失败',
      'menu.archived': '已归档',
      'menu.failed': '操作失败',
      'reminder.needs': '会话待审批',
      'reminder.done': '会话已完成',
      'reminder.failed': '会话执行失败',
      'reminder.truncated': '会话输出达到上限',
      'reminder.open': '打开会话',
      'reminder.dismiss': '关闭提醒',
      'time.now': '刚刚',
      'time.minutes': '{count} 分钟前',
      'time.hours': '{count} 小时前',
      'time.days': '{count} 天前',
      'time.prompted': '上次提问：{when}',
      'status.offline': '提醒服务未连接，正在重试…',
      'status.stale': '提醒服务未连接，正在重试…当前显示的是上次数据',
      'settings.open': '提醒设置',
      'settings.title': '提醒设置',
      'settings.subtitle': '配置触发提醒的时机、通知渠道与推送参数，保存后立即生效。',
      'settings.close': '收起',
      'settings.advanced': '推送与高级',
      'settings.webhookUrlLabel': 'Webhook 地址',
      'settings.events': '提醒事件',
      'settings.notifyCompleted': '任务完成',
      'settings.notifyFailed': '任务失败或输出达到上限',
      'settings.notifyNeedsHuman': '需要人工处理（工具审批、提问）',
      'settings.channels': '提醒方式与声音',
      'settings.windowsToast': 'Windows 系统通知',
      'settings.windowsToastNote': '即使 DSH 窗口不在前台也能收到；需要 DSH 正在运行。',
      'settings.windowsToastUnavailable': '当前宿主不在 Windows 上，无法使用 Windows 系统通知。',
      'settings.inAppNotification': '应用内通知',
      'settings.inAppNotificationNote': '在 DSH 页面内弹出提醒卡片；与 Windows 系统通知相互独立，可二选一或同时开启。',
      'settings.sound': '提醒音效',
      'settings.soundNote': '开启应用内通知、且 DSH 页面在前台并已点击或输入过时由页面播放提示音；否则由 Windows 系统通知播放系统提示音（需开启 Windows 系统通知）。',
      'board.newSession': '新建会话',
      'board.addWorkspace': '添加工作区',
      'board.batchArchive': '批量归档',
      'board.exitBatch': '退出批量',
      'board.selectAll': '全选',
      'board.selectNone': '取消全选',
      'board.selectedCount': '已选 {count} 个',
      'board.archiveSelected': '归档所选（{count}）',
      'board.selectSession': '选择会话：{title}',
      'board.selectProject': '选择“{title}”的全部会话',
      'board.projectActions': '项目操作：{title}',
      'board.projectBoardMenu': '会话与归档：{title}',
      'board.archiveGroup': '归档此项目的会话…',
      'board.batchArchive.title': '批量归档所选会话？',
      'board.batchArchive.desc': '将归档选中的 {count} 个会话。归档后可在左侧列表的筛选菜单中切换“显示全部（含已归档）”查看和恢复。',
      'board.batchArchive.activeNote': '其中 {active} 个会话仍在运行或有待处理工作，归档前将先停止其运行。',
      'board.batchArchive.confirm': '确认归档',
      'board.batchArchive.done': '已归档 {count} 个会话',
      'board.batchArchive.partial': '已归档 {done} 个，失败 {failed} 个',
      'pet.label': '桌面宠物',
      'pet.hint': '在桌面放一只布偶猫，同步进行中与待审批状态。开关即时生效并记忆；启停期间短暂锁定以防连点。',
      'pet.on': '已开启',
      'pet.off': '已关闭',
      'pet.turningOn': '正在开启…',
      'pet.turningOff': '正在关闭…',
      'pet.unavailable': '仅 Windows 桌面版 DSH 可用',
      'pet.unavailableShort': '仅桌面版可用',
      'pet.readonly': '当前环境不支持在页面内修改',
      'pet.readonlyShort': '只读模式',
      'pet.disconnected': '提醒服务未连接，暂不可切换',
      'pet.disconnectedShort': '服务未连接',
      'pet.connecting': '正在连接提醒服务…',
      'pet.connectingShort': '连接中…',
      'pet.failedShort': '启动失败',
      'pet.retry': '重试开启',
      'pet.failedDetail': '布偶猫启动失败：{error}。开关已恢复关闭，可直接再次开启重试。',
      'pet.timeoutDetail': '等待桌面宠物状态确认超时，页面会继续同步它的最新状态。',
      'pet.saveFailed': '切换失败：{error}',
      'pet.openFailed': '无法打开会话，请在宠物列表中重试。',
      'settings.webhook': 'Webhook 推送（可选）',
      'settings.webhookKind': '消息格式',
      'settings.webhookKindFeishu': '飞书自定义机器人',
      'settings.webhookKindJson': '原始 JSON',
      'settings.webhookPlaceholder': 'https://open.feishu.cn/open-apis/bot/v2/hook/…',
      'settings.language': '提醒文案语言',
      'settings.languageNote': '仅影响系统通知、Webhook 与阻塞明细的文案；页面本身跟随 DSH 界面语言。',
      'settings.languageZh': '简体中文',
      'settings.languageEn': 'English',
      'settings.cooldown': '同类提醒冷却（毫秒）',
      'settings.cooldownHint': '同一会话同一类提醒的最短间隔，0–60000',
      'settings.recent': '最近窗口（小时）',
      'settings.recentHint': '“最近”标签展示该时间范围内有活动的会话，1–168',
      'settings.invalidRecent': '最近窗口必须是 1 到 168 之间的整数小时',
      'settings.save': '保存设置',
      'settings.saving': '正在保存…',
      'settings.saved': '设置已保存',
      'settings.saveFailed': '保存失败：{error}',
      'settings.invalidCooldown': '冷却时间必须是 0 到 60000 之间的整数毫秒',
      'settings.readonly': '当前环境不支持在页面内保存设置，请编辑 profile 配置。',
      'settings.disconnected': '尚未连接到宿主提醒服务，暂时无法保存设置。',
      'takeover.label': '接管左侧工作区',
      'takeover.hint': '开启后，左侧原生工作区由会话看板的工作区列表接管：保留全部工作区管理功能，叠加进行中/待审批/失败状态与快捷筛选。关闭后立即恢复 DSH 原生工作区列表。',
      'takeover.enable': '开启接管左侧工作区',
      'takeover.disable': '关闭接管并恢复原生',
      'takeover.currentOn': '正在接管左侧工作区',
      'takeover.currentOff': '当前为原生工作区列表',
      'sw.section.workspaces': '工作区',
      'sw.section.sessions': '会话',
      'sw.search.sessions': '搜索会话',
      'sw.search.placeholder': '搜索标题、项目或内容…',
      'sw.search.clear': '清空搜索',
      'sw.search.close': '关闭搜索',
      'sw.search.empty': '没有匹配的会话',
      'sw.search.searching': '正在搜索会话内容…',
      'sw.search.more': '结果较多，请补充关键词以缩小范围',
      'sw.view.options': '视图与筛选',
      'sw.view.groupBy': '分组方式',
      'sw.view.group.workspace': '按工作区',
      'sw.view.group.workspace-tree': '工作区树',
      'sw.view.group.flat': '平铺列表',
      'sw.view.orderBy': '排序方式',
      'sw.view.order.updated': '最近更新',
      'sw.view.order.manual': '手动排序',
      'sw.view.archived': '已归档会话',
      'sw.view.archive.default': '隐藏已归档',
      'sw.view.archive.show': '显示全部（含已归档）',
      'sw.view.archive.only': '仅显示已归档',
      'sw.view.boardFilter': '状态筛选',
      'sw.view.nativeReset': '切回原生工作区列表',
      'sw.add.workspace': '添加工作区',
      'sw.add.folder': '选择文件夹作为工作区…',
      'sw.menu.newSession': '新建会话',
      'sw.menu.renameWorkspace': '重命名工作区',
      'sw.menu.deleteWorkspace': '删除工作区',
      'sw.menu.archiveAll': '归档全部会话',
      'sw.menu.expandWorkspace': '展开工作区',
      'sw.menu.collapseWorkspace': '收起工作区',
      'sw.rename.session.title': '重命名会话',
      'sw.rename.workspace.title': '重命名工作区',
      'sw.rename.field': '名称',
      'sw.rename.save': '保存',
      'sw.rename.conflict': '已存在同名工作区：{name}',
      'sw.delete.workspace': '删除工作区',
      'sw.delete.desc': '确定要删除工作区“{name}”吗？仅移除左侧分组，目录中的文件和已有会话记录都会保留（会话移入未分组）。',
      'sw.delete.confirm': '确认删除',
      'sw.cancel': '取消',
      'sw.close': '关闭',
      'sw.unnamed': '未命名',
      'sw.session.new': '新会话',
      'sw.ungrouped': '未分组',
      'sw.defaultWorkspace': '默认工作区',
      'sw.showMore': '展开更多（还有 {count} 个）',
      'sw.showLess': '收起',
      'sw.showArchivedAll': '查看其它会话',
      'sw.empty.title': '还没有会话',
      'sw.empty.body': '添加工作区或点击上方“新会话”开始。',
      'sw.empty.archived': '暂无已归档会话',
      'sw.empty.filtered': '当前筛选下没有会话',
      'sw.row.actions': '会话操作：{title}',
      'sw.ws.actions': '工作区操作：{title}',
      'sw.ws.openFolderHint': '路径：{path}',
      'sw.ws.pinHint': '已置顶',
      'sw.hover.copied': '已复制',
      'sw.hover.copyTitle': '复制完整标题',
      'sw.hover.dir': '目录：{path}',
      'sw.hover.archived': '已归档（恢复后才能打开）',
      'sw.archived.badge': '已归档',
      'sw.state.running': '进行中',
      'sw.state.needs': '待处理',
      'sw.state.failed': '失败',
      'sw.state.idle': '空闲',
      'sw.state.approval': '待审批',
      'sw.state.question': '待回答',
      'sw.state.plan': '待审阅',
      'sw.state.truncated': '输出达上限',
      'sw.pet.settings': '提醒设置',
      'sw.pet.label': '桌面宠物',
      'sw.notice.archivedOpen': '已归档的会话不能直接打开，请先恢复。',
      'sw.notice.actionFailed': '操作失败：{error}',
      'sw.notice.archivedOk': '已归档',
      'sw.notice.archivedAllOk': '已归档 {count} 个会话',
      'sw.notice.wsRenamed': '已重命名工作区',
      'sw.notice.wsDeleted': '已删除工作区',
      'sw.archiveActive.title': '停止任务并归档？',
      'sw.archiveActive.desc': '会话“{title}”仍在运行任务或有待处理的后台工作。确认后会先按停止按钮的方式停止运行，再归档该会话（可在已归档筛选中恢复）。',
      'sw.archiveActive.confirm': '停止并归档',
      'sw.crash.title': '工作区接管组件渲染异常（未影响会话数据）',
      'takeover.saveFailed': '切换失败：{error}',
      'sw.search.errorHint': '内容搜索暂时不可用（已显示匹配的标题与项目结果）',
      'sw.search.retry': '重试内容搜索',
      'sw.time.minutes': '{count}分',
      'sw.time.hours': '{count}时',
      'sw.time.days': '{count}天',
      'sw.restore': '恢复',
      'sw.expandAll': '一键展开',
      'sw.collapseAll': '一键收起',
    }

    const en = {
      'panel': 'Session board',
      'title': 'Session board',
      'subtitle': 'Every Session across projects: running, waiting for approval, failed, or idle',
      'summary': '{running} running · {needs} waiting for approval · {failed} failed · {idle} idle',
      'filter.all': 'All',
      'filter.needs': 'Awaiting approval',
      'filter.failed': 'Failed',
      'filter.running': 'Running',
      'filter.recent': 'Recent',
      'expand.all': 'Expand all',
      'collapse.all': 'Collapse all',
      'tab.recent': 'Recent',
      'recent.window': 'Sessions active within the last {count}h',
      'empty.recent.title': 'No recent Session activity',
      'empty.recent.body': 'Raise “Recent window (hours)” in the settings to look further back.',
      'state.running': 'Running',
      'state.needs': 'Awaiting approval',
      'kind.approval': 'Waiting for approval',
      'kind.question': 'Waiting for an answer',
      'kind.planReview': 'Waiting for plan review',
      'kind.other': 'Waiting for input',
      'running.elapsed': 'Running for {duration}',
      'running.spinner': 'Running',
      'project.unknown': 'No workspace',
      'project.count': '{count} sessions',
      'project.countOne': '1 session',
      'group.expand': 'Expand project',
      'group.collapse': 'Collapse project',
      'empty.title': 'No Sessions yet',
      'empty.body': 'Once you start a Session or run a task, Sessions are listed here by project.',
      'empty.running.title': 'No Sessions are running right now',
      'empty.running.body': 'Use the filters above to see Sessions awaiting approval or failed.',
      'empty.filtered': 'No Session matches this filter.',
      'open': 'Open Session: {title}',
      'markRead': 'Mark as read',
      'badge.count': '{count} sessions need attention',
      'row.truncated': 'Idle · output limit',
      'row.failed': 'Failed',
      'row.ranAt': 'Last finish {when}',
      'row.pinned': 'Pinned',
      'row.menu': 'Session actions: {title}',
      'menu.pin': 'Pin Session',
      'menu.unpin': 'Unpin Session',
      'menu.rename': 'Rename Session',
      'menu.renameSave': 'Save name',
      'menu.unread': 'Mark as unread',
      'menu.read': 'Mark as read',
      'menu.fork': 'Fork Session',
      'menu.copyId': 'Copy Session id',
      'menu.archive': 'Archive Session',
      'menu.pinned': 'Pinned',
      'menu.unpinned': 'Unpinned',
      'menu.renamed': 'Renamed',
      'menu.renameFailed': 'Could not rename',
      'menu.markedRead': 'Marked as read',
      'menu.markedUnread': 'Marked as unread',
      'menu.forked': 'Session forked',
      'menu.copied': 'Session id copied',
      'menu.copyFailed': 'Could not copy',
      'menu.archived': 'Archived',
      'menu.failed': 'Action failed',
      'reminder.needs': 'A Session is waiting for approval',
      'reminder.done': 'A Session finished',
      'reminder.failed': 'A Session failed',
      'reminder.truncated': 'A Session hit its output limit',
      'reminder.open': 'Open Session',
      'reminder.dismiss': 'Dismiss reminder',
      'time.now': 'just now',
      'time.minutes': '{count}m ago',
      'time.hours': '{count}h ago',
      'time.days': '{count}d ago',
      'time.prompted': 'Last prompt: {when}',
      'status.offline': 'Reminder service is not connected; retrying…',
      'status.stale': 'Reminder service is not connected; retrying… showing the last known data',
      'settings.open': 'Reminder settings',
      'settings.title': 'Reminder settings',
      'settings.subtitle': 'Choose when reminders fire, how they reach you, and push parameters. Changes apply as soon as they are saved.',
      'settings.close': 'Close',
      'settings.advanced': 'Push & advanced',
      'settings.webhookUrlLabel': 'Webhook URL',
      'settings.events': 'Notify me about',
      'settings.notifyCompleted': 'Finished tasks',
      'settings.notifyFailed': 'Failed tasks or output-limit stops',
      'settings.notifyNeedsHuman': 'Needs a person (tool approval, questions)',
      'settings.channels': 'Channels and sound',
      'settings.windowsToast': 'Windows system notification',
      'settings.windowsToastNote': 'Arrives even when the DSH window is in the background; DSH must be running.',
      'settings.windowsToastUnavailable': 'The Host is not on Windows, so Windows notifications are unavailable.',
      'settings.inAppNotification': 'In-app notifications',
      'settings.inAppNotificationNote': 'Shows reminder cards inside the DSH page; independent of Windows notifications — enable either one or both.',
      'settings.sound': 'Reminder sound',
      'settings.soundNote': 'With in-app notifications on and the DSH page focused after a click or keystroke, the page plays the chime; otherwise the Windows notification plays the system sound (with Windows notifications on).',
      'board.newSession': 'New session',
      'board.addWorkspace': 'Add workspace',
      'board.batchArchive': 'Batch archive',
      'board.exitBatch': 'Exit batch mode',
      'board.selectAll': 'Select all',
      'board.selectNone': 'Clear selection',
      'board.selectedCount': '{count} selected',
      'board.archiveSelected': 'Archive selected ({count})',
      'board.selectSession': 'Select session: {title}',
      'board.selectProject': 'Select all sessions in "{title}"',
      'board.projectActions': 'Project actions: {title}',
      'board.projectBoardMenu': 'Sessions and archive: {title}',
      'board.archiveGroup': 'Archive sessions in this project…',
      'board.batchArchive.title': 'Archive selected sessions?',
      'board.batchArchive.desc': 'Archives the {count} selected sessions. To view or restore them later, switch the sidebar filter to "All conversations (show archived)".',
      'board.batchArchive.activeNote': '{active} of them still have running work or pending activity; that work will be stopped before archiving.',
      'board.batchArchive.confirm': 'Archive',
      'board.batchArchive.done': 'Archived {count} sessions',
      'board.batchArchive.partial': 'Archived {done}, failed {failed}',
      'pet.label': 'Desktop pet',
      'pet.hint': 'Places a Ragdoll cat on your desktop mirroring running and waiting Sessions. Applies and persists immediately; locks briefly during startup/shutdown.',
      'pet.on': 'On',
      'pet.off': 'Off',
      'pet.turningOn': 'Turning on…',
      'pet.turningOff': 'Turning off…',
      'pet.unavailable': 'Available only in DSH Desktop on Windows',
      'pet.unavailableShort': 'Desktop only',
      'pet.readonly': 'Cannot be changed from this page',
      'pet.readonlyShort': 'Read-only',
      'pet.disconnected': 'Reminder service offline',
      'pet.disconnectedShort': 'Offline',
      'pet.connecting': 'Connecting to reminder service…',
      'pet.connectingShort': 'Connecting…',
      'pet.failedShort': 'Failed to start',
      'pet.retry': 'Retry',
      'pet.failedDetail': 'The Ragdoll cat failed to start: {error}. The switch is back off — turn it on again to retry.',
      'pet.timeoutDetail': 'Status confirmation timed out; the page keeps syncing with the desktop pet.',
      'pet.saveFailed': 'Could not toggle: {error}',
      'pet.openFailed': 'Could not open the Session. Please retry from the pet.',
      'settings.webhook': 'Webhook push (optional)',
      'settings.webhookKind': 'Message format',
      'settings.webhookKindFeishu': 'Feishu custom bot',
      'settings.webhookKindJson': 'Raw JSON',
      'settings.webhookPlaceholder': 'https://open.feishu.cn/open-apis/bot/v2/hook/…',
      'settings.language': 'Notice language',
      'settings.languageNote': 'Only affects system notifications, webhooks, and blocking details — not the DSH UI language.',
      'settings.languageZh': '简体中文',
      'settings.languageEn': 'English',
      'settings.cooldown': 'Cooldown (ms)',
      'settings.cooldownHint': 'Minimum gap for the same kind on one Session, 0–60000',
      'settings.recent': 'Recent window (hours)',
      'settings.recentHint': 'The Recent tab lists Sessions active within this span, 1–168',
      'settings.invalidRecent': 'Recent window must be a whole number of hours from 1 to 168',
      'settings.save': 'Save settings',
      'settings.saving': 'Saving…',
      'settings.saved': 'Settings saved',
      'settings.saveFailed': 'Could not save: {error}',
      'settings.invalidCooldown': 'Cooldown must be a whole number of milliseconds from 0 to 60000',
      'settings.readonly': 'Settings cannot be saved from the page in this profile; edit the profile configuration instead.',
      'settings.disconnected': 'Not connected to the Host reminder service yet; settings cannot be saved.',
      'takeover.label': 'Take over left workspaces',
      'takeover.hint': 'Replaces the left native workspace browser with the board-enhanced browser: keeps every workspace management feature and adds running / approval / failure signals and filters. Turning this off immediately restores the shipped workspace list.',
      'takeover.enable': 'Take over left workspaces',
      'takeover.disable': 'Switch back to native workspaces',
      'takeover.currentOn': 'Taking over left workspaces',
      'takeover.currentOff': 'Using native workspace list',
      'sw.section.workspaces': 'Workspaces',
      'sw.section.sessions': 'Sessions',
      'sw.search.sessions': 'Search sessions',
      'sw.search.placeholder': 'Search title, workspace or content…',
      'sw.search.clear': 'Clear search',
      'sw.search.close': 'Close search',
      'sw.search.empty': 'No matching sessions',
      'sw.search.searching': 'Searching message content…',
      'sw.search.more': 'Refine your query to narrow the results',
      'sw.view.options': 'View & filters',
      'sw.view.groupBy': 'Group by',
      'sw.view.group.workspace': 'Workspace',
      'sw.view.group.workspace-tree': 'Workspace tree',
      'sw.view.group.flat': 'Flat list',
      'sw.view.orderBy': 'Sort by',
      'sw.view.order.updated': 'Last updated',
      'sw.view.order.manual': 'Manual',
      'sw.view.archived': 'Archived sessions',
      'sw.view.archive.default': 'Hide archived',
      'sw.view.archive.show': 'All conversations (show archived)',
      'sw.view.archive.only': 'Archived only',
      'sw.view.boardFilter': 'Status filter',
      'sw.view.nativeReset': 'Switch back to native workspaces',
      'sw.add.workspace': 'Add workspace',
      'sw.add.folder': 'Choose a folder as workspace…',
      'sw.menu.newSession': 'New session',
      'sw.menu.renameWorkspace': 'Rename workspace',
      'sw.menu.deleteWorkspace': 'Delete workspace',
      'sw.menu.archiveAll': 'Archive all sessions',
      'sw.menu.expandWorkspace': 'Expand workspace',
      'sw.menu.collapseWorkspace': 'Collapse workspace',
      'sw.rename.session.title': 'Rename session',
      'sw.rename.workspace.title': 'Rename workspace',
      'sw.rename.field': 'Name',
      'sw.rename.save': 'Save',
      'sw.rename.conflict': 'A workspace named "{name}" already exists',
      'sw.delete.workspace': 'Delete workspace',
      'sw.delete.desc': 'Delete workspace "{name}"? Only the group is removed. Files in the folder and all Sessions stay on disk (Sessions move to Ungrouped).',
      'sw.delete.confirm': 'Delete',
      'sw.cancel': 'Cancel',
      'sw.close': 'Close',
      'sw.unnamed': 'Untitled',
      'sw.session.new': 'New session',
      'sw.ungrouped': 'Ungrouped',
      'sw.defaultWorkspace': 'Default workspace',
      'sw.showMore': 'Show more ({count} more)',
      'sw.showLess': 'Show less',
      'sw.showArchivedAll': 'View other sessions',
      'sw.empty.title': 'No Sessions yet',
      'sw.empty.body': 'Add a workspace or click New session above to start.',
      'sw.empty.archived': 'No archived Sessions yet',
      'sw.empty.filtered': 'No Sessions match this filter.',
      'sw.row.actions': 'Session actions: {title}',
      'sw.ws.actions': 'Workspace actions: {title}',
      'sw.ws.openFolderHint': 'Path: {path}',
      'sw.ws.pinHint': 'Pinned',
      'sw.hover.copied': 'Copied',
      'sw.hover.copyTitle': 'Copy full title',
      'sw.hover.dir': 'Folder: {path}',
      'sw.hover.archived': 'Archived (restore to open)',
      'sw.archived.badge': 'Archived',
      'sw.state.running': 'Running',
      'sw.state.needs': 'Needs you',
      'sw.state.failed': 'Failed',
      'sw.state.idle': 'Idle',
      'sw.state.approval': 'Approval',
      'sw.state.question': 'Answer',
      'sw.state.plan': 'Review',
      'sw.state.truncated': 'Output limit',
      'sw.pet.settings': 'Reminder settings',
      'sw.pet.label': 'Desktop pet',
      'sw.notice.archivedOpen': 'Archived sessions cannot be opened until restored.',
      'sw.notice.actionFailed': 'Action failed: {error}',
      'sw.notice.archivedOk': 'Session archived',
      'sw.notice.archivedAllOk': 'Archived {count} sessions',
      'sw.notice.wsRenamed': 'Workspace renamed',
      'sw.notice.wsDeleted': 'Workspace deleted',
      'sw.archiveActive.title': 'Stop activity and archive?',
      'sw.archiveActive.desc': '"{title}" still has running work or pending background activity. Stopping it will cancel that work like the Stop button and then archive the Session.',
      'sw.archiveActive.confirm': 'Stop and archive',
      'sw.crash.title': 'Workspace takeover component crashed (Session data unaffected)',
      'takeover.saveFailed': 'Could not switch: {error}',
      'sw.search.errorHint': 'Content search is temporarily unavailable (matching titles and workspaces are shown)',
      'sw.search.retry': 'Retry content search',
      'sw.time.minutes': '{count}m',
      'sw.time.hours': '{count}h',
      'sw.time.days': '{count}d',
      'sw.restore': 'Restore',
      'sw.expandAll': 'Expand all',
      'sw.collapseAll': 'Collapse all',
    }

    /** Filters lead with the urgent states, then 最近 and 全部. */
    const FILTERS = ['all', 'recent', 'running', 'needs', 'failed']
    const BOARD_FILTER_STORAGE_KEY = 'dsh.session-board.filter.v1'
    /** First-entry default for the board tab is the first tab in FILTERS (全部). */
    function readStoredBoardFilter() {
      try {
        if (typeof localStorage === 'undefined') return FILTERS[0]
        const saved = localStorage.getItem(BOARD_FILTER_STORAGE_KEY)
        return FILTERS.includes(saved) ? saved : FILTERS[0]
      } catch {
        return FILTERS[0]
      }
    }
    function writeStoredBoardFilter(filter) {
      try {
        if (typeof localStorage !== 'undefined' && FILTERS.includes(filter)) {
          localStorage.setItem(BOARD_FILTER_STORAGE_KEY, filter)
        }
      } catch { /* storage unavailable: keep in-memory filter */ }
    }

    /** Default span of the 最近 view, in hours; the settings form overrides it. */
    const DEFAULT_RECENT_HOURS = 6

    const STYLE = `
.sb-root { display: flex; flex-direction: column; height: 100%; min-height: 0; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); }
.sb-head { padding: 18px 24px 12px; border-bottom: 1px solid var(--dsw-alias-border-l1); }
.sb-headtop { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 10px 12px; }
.sb-headtop > div:first-child { min-width: 0; flex: 1 1 200px; }
.sb-title { margin: 0; font-size: 16px; font-weight: 600; }
.sb-sub { margin: 4px 0 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.sb-summary { margin: 10px 0 0; font-size: 12px; color: var(--dsw-alias-label-secondary); display: flex; flex-wrap: wrap; gap: 4px 10px; font-variant-numeric: tabular-nums; }
.sb-offline { margin: 8px 0 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-state-warn-primary); }
.sb-gear { flex: 0 0 auto; appearance: none; border: 1px solid var(--dsw-alias-border-l1); background: transparent; color: var(--dsw-alias-label-secondary); border-radius: 8px; padding: 5px 10px; font: inherit; font-size: 12px; line-height: 18px; cursor: pointer; }
.sb-gear:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.sb-gear[aria-expanded="true"] { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-border-l2); }
.sb-gear:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.sb-headactions { flex: 0 0 auto; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
.sb-quicktoggles { display: inline-flex; align-items: center; flex-wrap: wrap; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); border-radius: 10px; padding: 2px; }
.sb-quicktoggles-divider { width: 1px; align-self: stretch; margin: 5px 0; background: var(--dsw-alias-border-l1); flex: 0 0 auto; }
.sb-takeoverseg { display: inline-flex; align-items: center; gap: 8px; padding: 3px 10px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); border-radius: 8px; cursor: help; }
.sb-takeoverseg-label { white-space: nowrap; }
.sb-petwrap { position: relative; display: inline-flex; align-items: center; }
.sb-petbar { display: inline-flex; align-items: center; gap: 6px; background: transparent; color: var(--dsw-alias-label-primary); border-radius: 8px; padding: 3px 10px; font-size: 12px; line-height: 18px; }
.sb-petbar.sb-petbusy { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 7%, transparent); }
.sb-petbar.sb-petfailed { background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, transparent); }
.sb-petinfo { display: inline-flex; align-items: center; gap: 3px; color: var(--dsw-alias-label-secondary); cursor: help; white-space: nowrap; }
.sb-petlabel { font-weight: 500; white-space: nowrap; }
.sb-petstatus { box-sizing: border-box; justify-content: flex-start; font-size: 11px; color: var(--dsw-alias-label-secondary); white-space: nowrap; font-variant-numeric: tabular-nums; display: inline-flex; align-items: center; border-radius: 5px; padding: 1px 3px; }
.sb-petstatus.sb-clickable { cursor: pointer; }
.sb-petstatus.sb-clickable:hover { background: var(--dsw-alias-bg-layer-2); }
.sb-petstatus.sb-clickable:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 0; }
.sb-petstatus.sb-peton { color: var(--dsw-alias-state-success-primary); }
.sb-petstatus.sb-petbusy { color: var(--dsw-alias-brand-primary); }
.sb-petstatus.sb-peterr { color: var(--dsw-alias-state-error-primary); }
.sb-petspin { display: inline-block; width: 11px; height: 11px; border-radius: 50%; border: 1.5px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 28%, transparent); border-top-color: var(--dsw-alias-brand-primary); animation: sb-spin 800ms linear infinite; flex: 0 0 auto; }
.sb-petdot { display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: var(--dsw-alias-state-success-primary); flex: 0 0 auto; }
.sb-switch { position: relative; flex: 0 0 auto; box-sizing: border-box; width: 32px; height: 18px; padding: 0; border-radius: 999px; corner-shape: round; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-2); cursor: pointer; transition: background-color 150ms ease, border-color 150ms ease, opacity 150ms ease; }
.sb-switch::after { content: ""; position: absolute; top: 2px; left: 2px; width: 12px; height: 12px; border-radius: 50%; corner-shape: round; background: var(--dsw-alias-label-secondary); transition: transform 150ms ease, background-color 150ms ease; }
.sb-switch[aria-checked="true"] { background: var(--dsw-alias-brand-primary); border-color: var(--dsw-alias-brand-primary); }
.sb-switch[aria-checked="true"]::after { transform: translateX(14px); background: var(--dsw-alias-label-primary-foreground); }
.sb-switch:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.sb-switch[aria-disabled="true"], .sb-switch[aria-busy="true"] { cursor: not-allowed; opacity: .65; }
.sb-switch.sb-pending::after { animation: sb-petthumb 1.2s ease-in-out infinite alternate; }
@keyframes sb-petthumb { from { opacity: .75; } to { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .sb-switch, .sb-switch::after { transition: none; } .sb-petspin { animation-duration: 2.4s; } .sb-switch.sb-pending::after { animation: none; } }
.sb-petmsg { margin: 8px 0 0; padding: 5px 10px 5px 12px; border-radius: 8px; background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 7%, var(--dsw-alias-bg-base)); border: 1px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 32%, transparent); font-size: 11px; line-height: 17px; color: var(--dsw-alias-state-error-primary); display: flex; align-items: center; flex-wrap: wrap; justify-content: space-between; gap: 6px 12px; }
.sb-petmsg-acts { display: inline-flex; align-items: center; gap: 8px; flex: 0 0 auto; }
.sb-petmsg-btn { appearance: none; border: 1px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 40%, transparent); background: transparent; color: var(--dsw-alias-state-error-primary); border-radius: 5px; font: inherit; font-size: 11px; line-height: 17px; padding: 2px 10px; cursor: pointer; }
.sb-petmsg-btn:hover { background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 12%, transparent); }
.sb-petmsg-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.sb-petmsg-close { appearance: none; border: 0; background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer; font: inherit; font-size: 13px; line-height: 17px; min-width: 24px; min-height: 24px; padding: 2px 4px; border-radius: 4px; flex: 0 0 auto; }
.sb-petmsg-close:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.sb-petmsg-close:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.sb-chiprow { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 8px; padding: 10px 24px; border-bottom: 1px solid var(--dsw-alias-border-l1); }
.sb-chips { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; flex: 1 1 auto; min-width: 0; }
.sb-chipactions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; flex: 0 0 auto; margin-left: auto; }
.sb-chip { appearance: none; border: 1px solid var(--dsw-alias-border-l1); background: transparent; color: var(--dsw-alias-label-secondary); border-radius: 999px; padding: 4px 10px; font: inherit; font-size: 12px; cursor: pointer; font-variant-numeric: tabular-nums; }
.sb-chip:hover { background: var(--dsw-alias-bg-layer-2); }
.sb-chip.sb-on { border-color: var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.sb-chip:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.sb-expandbtn { color: var(--dsw-alias-label-secondary); white-space: nowrap; }
.sb-expandbtn:disabled { opacity: .5; cursor: default; }
.sb-btn { appearance: none; display: inline-flex; align-items: center; gap: 4px; border: 1px solid var(--dsw-alias-border-l1); background: transparent; color: var(--dsw-alias-label-secondary); border-radius: 999px; corner-shape: round; padding: 4px 10px; font: inherit; font-size: 12px; line-height: 18px; cursor: pointer; font-variant-numeric: tabular-nums; }
.sb-btn:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.sb-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.sb-btn-new { color: var(--dsw-alias-brand-primary); border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 35%, transparent); }
.sb-btn-new:hover { color: var(--dsw-alias-brand-primary); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent); }
.sb-btn-batch.sb-on { color: var(--dsw-alias-state-warn-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 45%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 8%, transparent); }
.sb-batchbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 8px 8px 0; padding: 8px 10px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); font-size: 12px; color: var(--dsw-alias-label-primary); }
.sb-batchbar-count { font-weight: 600; margin-right: 4px; font-variant-numeric: tabular-nums; }
.sb-batchbar-spacer { flex: 1 1 auto; }
.sb-batchbtn { appearance: none; border: 1px solid var(--dsw-alias-border-l1); background: transparent; color: var(--dsw-alias-label-primary); border-radius: 6px; padding: 4px 10px; font: inherit; font-size: 12px; line-height: 18px; cursor: pointer; }
.sb-batchbtn:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2); }
.sb-batchbtn.sb-batchbtn-primary { border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-label-primary-foreground); font-weight: 600; }
.sb-batchbtn:disabled { opacity: .5; cursor: default; }
.sb-batchbtn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.sb-checkinput { flex: 0 0 auto; width: 14px; height: 14px; margin: 0; accent-color: var(--dsw-alias-brand-primary); cursor: pointer; }
.sb-row-check { position: relative; z-index: 2; display: inline-flex; flex: 0 0 auto; align-items: center; padding: 2px; }
.sb-row.sb-picked { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent); border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 35%, transparent); }
.sb-native-more { position: relative; z-index: 2; display: inline-flex; flex: 0 0 auto; align-items: center; }
.sb-native-more button { appearance: none; border: 1px solid transparent; background: transparent; color: var(--dsw-alias-label-secondary); border-radius: 6px; min-width: 24px; height: 24px; display: inline-flex; align-items: center; justify-content: center; padding: 0 4px; cursor: pointer; }
.sb-native-more button:hover, .sb-native-more button[aria-expanded="true"] { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.sb-native-more button svg { width: 15px; height: 15px; }
.sb-grouphead { align-items: center; justify-content: space-between; }
.sb-grouphead-left { display: flex; align-items: center; gap: 4px; min-width: 0; flex: 1 1 auto; }
.sb-groupacts { display: flex; align-items: center; gap: 4px; flex: 0 0 auto; margin-left: 6px; }
.sb-groupacts .sb-newbtn { appearance: none; border: 1px solid transparent; background: transparent; color: var(--dsw-alias-label-secondary); border-radius: 6px; width: 24px; height: 24px; display: inline-flex; align-items: center; justify-content: center; padding: 0; cursor: pointer; }
.sb-groupacts .sb-newbtn:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.sb-group-select { display: inline-flex; align-items: center; flex: 0 0 auto; padding: 2px 4px; }
.sb-body { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 8px 16px 32px; }
.sb-group { margin-top: 16px; }
.sb-grouphead { display: flex; align-items: baseline; gap: 4px; padding: 0 8px 8px; }
.sb-grouptoggle { appearance: none; display: flex; align-items: center; gap: 6px; min-width: 0; margin: 0; padding: 2px 4px; border: 1px solid transparent; border-radius: 6px; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.sb-grouptoggle:hover { background: var(--dsw-alias-bg-layer-2); }
.sb-grouptoggle:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.sb-caret { flex: 0 0 auto; width: 12px; height: 12px; transition: transform 120ms ease; color: var(--dsw-alias-label-secondary); display: inline-flex; }
.sb-caret.sb-open { transform: rotate(90deg); }
.sb-recenthead { display: flex; align-items: baseline; gap: 8px; padding: 10px 8px 8px; }
.sb-recenttitle { margin: 0; font-size: 12px; font-weight: 600; letter-spacing: .02em; color: var(--dsw-alias-label-secondary); }
.sb-recentwindow { font-size: 12px; color: var(--dsw-alias-label-secondary); }
@media (prefers-reduced-motion: reduce) { .sb-caret { transition: none; } }
.sb-groupbody { display: flex; flex-direction: column; padding-left: 10px; margin-left: 14px; border-left: 1px solid var(--dsw-alias-border-l1); }
.sb-folder-node { display: flex; flex-direction: column; }
.sb-folderhead { display: flex; align-items: center; gap: 4px; padding-top: 2px; padding-bottom: 2px; padding-right: 8px; }
.sb-folder-toggle { flex: 1 1 auto; min-width: 0; }
.sb-folder-icon { flex: 0 0 auto; display: inline-flex; color: var(--dsw-alias-label-secondary); }
.sb-foldername { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sb-folderhead .sb-groupcount { flex: 0 0 auto; }
/* Depth guide: one vertical rail per nesting level, like the workspace tree. */
.sb-indentline { position: relative; }
.sb-indentline::before { content: ""; position: absolute; top: 0; bottom: 0; left: calc(var(--sb-indent-px, 0px) - 13px); width: 1px; background: var(--dsw-alias-border-l1); pointer-events: none; }
.sb-groupname { margin: 0; font-size: 12px; font-weight: 600; letter-spacing: .02em; color: var(--dsw-alias-label-secondary); }
.sb-groupcount { font-size: 12px; color: var(--dsw-alias-label-secondary); }
.sb-row { position: relative; display: flex; align-items: center; gap: 10px; padding: 7px 10px; border-radius: 8px; border: 1px solid transparent; }
.sb-row:hover { background: var(--dsw-alias-bg-layer-1); border-color: var(--dsw-alias-border-l1); }
.sb-dot { flex: 0 0 auto; width: 8px; height: 8px; border-radius: 50%; background: var(--dsw-alias-state-idle-primary); }
.sb-dot.needs { background: var(--dsw-alias-state-warn-primary); box-shadow: 0 0 0 3px color-mix(in srgb, var(--dsw-alias-state-warn-primary) 22%, transparent); }
.sb-dot.running { background: var(--dsw-alias-brand-primary); }
.sb-dot.failed { background: var(--dsw-alias-state-error-primary); }
.sb-dot.done { background: var(--dsw-alias-state-success-primary); }
.sb-spin { flex: 0 0 auto; width: 10px; height: 10px; border-radius: 50%; border: 1.5px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 30%, transparent); border-top-color: var(--dsw-alias-brand-primary); animation: sb-spin 900ms linear infinite; box-sizing: border-box; }
@keyframes sb-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .sb-spin { animation-duration: 2.4s; } }
.sb-elapsed { color: var(--dsw-alias-brand-primary); }
.sb-row.sb-needs { background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 7%, transparent); border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 22%, transparent); }
.sb-row.sb-running { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 5%, transparent); }
.sb-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.sb-open { appearance: none; background: transparent; border: 0; padding: 0; margin: 0; font: inherit; font-size: 13px; line-height: 19px; text-align: left; color: var(--dsw-alias-label-primary); cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sb-open:hover { color: var(--dsw-alias-brand-primary); }
.sb-open::after { content: ""; position: absolute; inset: 0; border-radius: 8px; }
.sb-open:focus-visible { outline: none; }
.sb-open:focus-visible::after { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -2px; }
.sb-meta { font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-secondary); display: flex; flex-wrap: wrap; gap: 6px; }
.sb-tag { border-radius: 4px; padding: 0 5px; border: 1px solid var(--dsw-alias-border-l1); }
.sb-tag.needs { color: var(--dsw-alias-state-warn-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 45%, transparent); }
.sb-tag.failed { color: var(--dsw-alias-state-error-primary); }
.sb-tag.truncated { color: var(--dsw-alias-state-warn-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 45%, transparent); }
.sb-tag.running { color: var(--dsw-alias-brand-primary); }
.sb-when { flex: 0 0 auto; font-size: 11px; color: var(--dsw-alias-label-secondary); }
.sb-folder { border-radius: 4px; padding: 0 5px; color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-layer-2); max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sb-pin { flex: 0 0 auto; display: inline-flex; color: var(--dsw-alias-brand-primary); }
.sb-unreaddot { display: inline-block; flex: 0 0 auto; width: 6px; height: 6px; margin-right: 7px; border-radius: 50%; background: var(--dsw-alias-state-success-primary); vertical-align: 1px; }
.sb-row.sb-unread .sb-open { font-weight: 600; }
.sb-more { position: relative; z-index: 1; flex: 0 0 auto; appearance: none; border: 1px solid transparent; background: transparent; color: var(--dsw-alias-label-secondary); border-radius: 6px; font: inherit; font-size: 13px; line-height: 16px; padding: 1px 6px; cursor: pointer; opacity: 0; }
.sb-row:hover .sb-more, .sb-more:focus-visible { opacity: 1; }
.sb-more:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.sb-more:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
@media (hover: none) { .sb-more, .sb-mark { opacity: 1; } }
.sb-more[aria-expanded="true"] { opacity: 1; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.sb-menu { position: fixed; z-index: 1200; min-width: 200px; max-width: 240px; padding: 6px; display: flex; flex-direction: column; gap: 1px; border-radius: 10px; background: var(--dsw-alias-bg-overlay); border: 1px solid var(--dsw-alias-border-l2); box-shadow: 0 8px 24px color-mix(in srgb, var(--dsw-alias-label-primary) 20%, transparent); }
.sb-menu-title { padding: 4px 8px 6px; font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; border-bottom: 1px solid var(--dsw-alias-border-l1); margin-bottom: 3px; }
.sb-menu-item { appearance: none; display: flex; align-items: center; gap: 8px; border: 0; background: transparent; color: var(--dsw-alias-label-primary); text-align: left; font: inherit; font-size: 12px; line-height: 18px; padding: 6px 8px; border-radius: 6px; cursor: pointer; }
.sb-menu-icon { flex: 0 0 auto; display: inline-flex; color: var(--dsw-alias-label-secondary); }
.sb-menu-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sb-menu-item:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2); }
.sb-menu-item:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -2px; }
.sb-menu-item:disabled { opacity: .55; cursor: default; }
.sb-modal { position: fixed; inset: 0; z-index: 1300; display: flex; align-items: center; justify-content: center; background: color-mix(in srgb, var(--dsw-alias-bg-base) 55%, transparent); }
.sb-modal-body { width: min(420px, calc(100vw - 32px)); display: flex; flex-direction: column; gap: 10px; padding: 16px; border-radius: var(--dsw-radius-lg, 12px); background: var(--dsw-alias-bg-overlay); border: 1px solid var(--dsw-alias-border-l2); box-shadow: 0 10px 30px color-mix(in srgb, var(--dsw-alias-label-primary) 24%, transparent); }
.sb-notice { position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); z-index: 1250; padding: 6px 12px; border-radius: 999px; background: var(--dsw-alias-bg-overlay); border: 1px solid var(--dsw-alias-border-l2); box-shadow: 0 6px 20px color-mix(in srgb, var(--dsw-alias-label-primary) 18%, transparent); }
.sb-mark { position: relative; z-index: 1; appearance: none; background: transparent; border: 1px solid var(--dsw-alias-border-l1); color: var(--dsw-alias-label-secondary); border-radius: 6px; font: inherit; font-size: 11px; line-height: 16px; padding: 2px 7px; cursor: pointer; }
.sb-mark:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.sb-mark:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.sb-empty { padding: 48px 24px; text-align: center; color: var(--dsw-alias-label-secondary); }
.sb-empty h3 { margin: 0 0 6px; font-size: 14px; color: var(--dsw-alias-label-primary); font-weight: 600; }
.sb-empty p { margin: 0; font-size: 12px; line-height: 18px; }
.sb-overlay { position: fixed; top: 40px; left: 50%; transform: translateX(-50%); z-index: 1100; display: flex; flex-direction: column; align-items: center; gap: 8px; width: min(440px, calc(100vw - 32px)); pointer-events: none; }
.sb-card { pointer-events: auto; box-sizing: border-box; width: 100%; display: flex; gap: 10px; align-items: flex-start; padding: 10px 12px; border-radius: var(--dsw-radius-lg, 12px); background: var(--dsw-alias-bg-overlay); border: 1px solid var(--dsw-alias-border-l2); box-shadow: 0 6px 20px color-mix(in srgb, var(--dsw-alias-label-primary) 18%, transparent); }
.sb-cardmark { flex: 0 0 auto; width: 8px; height: 8px; margin-top: 6px; border-radius: 50%; }
.sb-cardbody { flex: 1 1 auto; min-width: 0; }
.sb-cardkind { font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.sb-cardkind.needs { color: var(--dsw-alias-state-warn-primary); }
.sb-cardkind.failed { color: var(--dsw-alias-state-error-primary); }
.sb-cardkind.done { color: var(--dsw-alias-state-success-primary); }
.sb-cardproject { margin-top: 2px; font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sb-cardtitle { margin-top: 2px; font-size: 13px; line-height: 18px; color: var(--dsw-alias-label-primary); overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.sb-carddetail { margin-top: 2px; font-size: 12px; line-height: 17px; color: var(--dsw-alias-label-secondary); overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.sb-cardacts { display: flex; gap: 6px; margin-top: 8px; }
.sb-cardbtn { appearance: none; border: 1px solid var(--dsw-alias-border-l1); background: transparent; color: var(--dsw-alias-label-primary); border-radius: 6px; padding: 3px 9px; font: inherit; font-size: 11px; line-height: 16px; cursor: pointer; }
.sb-cardbtn:hover { background: var(--dsw-alias-bg-layer-2); }
.sb-cardbtn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.sb-cardclose { appearance: none; border: 0; background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer; font: inherit; font-size: 14px; line-height: 16px; padding: 3px 6px; border-radius: 4px; }
.sb-cardclose:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.sb-cardclose:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.sb-navbadge { font-variant-numeric: tabular-nums; font-size: 11px; font-weight: 600; line-height: 16px; padding: 0 6px; border-radius: 999px; background: var(--dsw-alias-bg-layer-2); }
.sb-navbadge-warn { color: var(--dsw-alias-state-warn-primary); }
.sb-navbadge-error { color: var(--dsw-alias-state-error-primary); }
.sb-navbadge-done { color: var(--dsw-alias-state-success-primary); }
.sb-navdot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; }
.sb-navdot-warn { background: var(--dsw-alias-state-warn-primary); }
.sb-navdot-error { background: var(--dsw-alias-state-error-primary); }
.sb-navdot-done { background: var(--dsw-alias-state-success-primary); }
.sb-sr { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
.sb-settings-modal { width: min(640px, 100%); max-height: calc(100dvh - var(--dsh-frame-overlay-top, 24px) - 24px); overflow: hidden; padding-bottom: 16px; }
.sb-settings-modal-content { min-height: 0; }
.sb-settings-scroll { max-height: calc(100dvh - var(--dsh-frame-overlay-top, 24px) - 216px); overflow-y: auto; overscroll-behavior: contain; padding-right: 6px; margin-right: -6px; }
.sb-settings { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.sb-form { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.sb-fieldset { border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; background: var(--dsw-alias-bg-layer-1); margin: 0; padding: 12px 14px; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.sb-legend { float: left; width: 100%; box-sizing: border-box; padding: 0 0 8px; margin-bottom: 4px; border-bottom: 1px solid var(--dsw-alias-border-l1); font-size: 12px; font-weight: 600; line-height: 18px; color: var(--dsw-alias-label-primary); }
.sb-fieldset > :last-child { clear: both; }
.sb-checklist { display: flex; flex-direction: column; gap: 2px; min-width: 0; width: 100%; }
.sb-checkrow { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; padding: 7px 0; }
.sb-checkrow + .sb-checkrow { border-top: 1px solid color-mix(in srgb, var(--dsw-alias-border-l1) 60%, transparent); }
.sb-checkrow-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.sb-checkrow-title { font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-primary); }
.sb-checkrow .sb-check { flex: 0 0 auto; display: inline-flex; align-items: center; padding-top: 2px; }
.sb-checkrow .sb-check input { box-sizing: border-box; width: 15px; height: 15px; margin: 0; accent-color: var(--dsw-alias-brand-primary); cursor: pointer; }
.sb-checkrow.sb-disabled .sb-checkrow-title { color: var(--dsw-alias-label-secondary); }
.sb-checkrow.sb-disabled .sb-check input { cursor: default; }
.sb-check { display: flex; align-items: flex-start; gap: 8px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-primary); cursor: pointer; }
.sb-check input { margin: 3px 0 0; accent-color: var(--dsw-alias-brand-primary); }
.sb-check.sb-disabled { cursor: default; color: var(--dsw-alias-label-secondary); }
.sb-note { font-size: 11px; line-height: 17px; color: var(--dsw-alias-label-secondary); }
.sb-settings-banner { margin: 0; padding: 8px 10px; border-radius: 8px; font-size: 12px; line-height: 18px; background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 10%, transparent); color: var(--dsw-alias-state-warn-primary); }
.sb-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 14px; width: 100%; padding-top: 10px; }
.sb-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; font-size: 12px; font-weight: 500; line-height: 18px; color: var(--dsw-alias-label-primary); }
.sb-field.sb-wide { grid-column: 1 / -1; }
.sb-field .sb-note { font-weight: 400; }
.sb-input { box-sizing: border-box; width: 100%; min-height: 32px; font: inherit; font-size: 12px; font-weight: 400; line-height: 18px; padding: 6px 10px; border-radius: 6px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); }
.sb-input:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.sb-input:disabled { opacity: .55; }
.sb-formfoot { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; }
.sb-modal-foot { flex: 1 1 auto; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 12px; min-width: 0; }
.sb-modal-foot-msg { font-size: 12px; line-height: 18px; min-width: 0; overflow-wrap: anywhere; }
.sb-modal-foot-actions { margin-left: auto; display: flex; align-items: center; gap: 8px; }
.sb-formfoot-actions { margin-left: auto; display: flex; align-items: center; gap: 8px; }
.sb-cancel { appearance: none; border: 1px solid var(--dsw-alias-border-l1); background: transparent; color: var(--dsw-alias-label-primary); border-radius: 6px; padding: 5px 12px; font: inherit; font-size: 12px; line-height: 18px; cursor: pointer; }
.sb-cancel:hover { background: var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-2)); }
.sb-cancel:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.sb-save { appearance: none; border: 1px solid var(--dsw-alias-brand-primary); background: transparent; color: var(--dsw-alias-brand-primary); border-radius: 6px; padding: 5px 12px; font: inherit; font-size: 12px; line-height: 18px; font-weight: 600; cursor: pointer; }
.sb-save.sb-save-primary { background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-label-primary-foreground); }
.sb-save.sb-save-primary:hover:not(:disabled) { background: var(--dsw-alias-brand-primary); opacity: .92; }
.sb-save:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent); }
.sb-save:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.sb-save:disabled { opacity: .5; cursor: default; }
.sb-msg-ok { font-size: 12px; line-height: 18px; color: var(--dsw-alias-state-success-primary); }
.sb-msg-err { font-size: 12px; line-height: 18px; color: var(--dsw-alias-state-error-primary); }
@media (max-width: 600px) { .sb-grid { grid-template-columns: minmax(0, 1fr); } }
`

    /**
     * Resolve one Session's board state: 进行中 / 待审批 / 失败 / 空闲.
     *
     * "Finished" is not a state — a completed operation simply returns to idle
     * and raises a reminder. The Host lifecycle wins for tracked Sessions; the
     * shared client status table covers untracked ones and supplies live facts
     * the Host poll has not refreshed yet.
     */
    function stateOf(status, tracked) {
      if (tracked !== undefined) {
        if (tracked.status === 'waiting') return 'needs'
        // A pending interaction reported by the client table is always a
        // person-blocking fact, even before the Host lifecycle caught up.
        if (status?.pendingInteraction !== undefined) return 'needs'
        if (tracked.status === 'running') return 'running'
        // A new run already visible on the client beats a lifecycle fact that
        // the next poll has not refreshed yet.
        if (status?.running === true) return 'running'
        if (tracked.status === 'failed') return 'failed'
        return 'idle'
      }
      if (status === undefined) return 'idle'
      if (status.pendingInteraction !== undefined) return 'needs'
      if (status.running === true) return 'running'
      if (status.completionFailed === true) return 'failed'
      return 'idle'
    }

    /**
     * Whether a listed summary belongs on the board. Blank Sessions are hidden,
     * and any Session a main Session created — subagent children, side
     * conversations, and deeper delegation — is skipped: the board and the
     * reminders follow the main Session that owns them.
     */
    function isListed(summary) {
      if (summary === undefined || summary.blank === true) return false
      if (summary.origin === 'subagent' || summary.origin === 'side') return false
      if (summary.parentId !== undefined && summary.parentId !== null) return false
      if (typeof summary.delegationDepth === 'number' && summary.delegationDepth > 0) return false
      return true
    }

    function normalizePath(path) {
      return String(path).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
    }

    function baseName(path) {
      const normalized = String(path).replace(/\\/g, '/').replace(/\/+$/, '')
      const index = normalized.lastIndexOf('/')
      return index < 0 ? normalized : normalized.slice(index + 1)
    }

    /** Whether `cwd` is `root` itself or a directory below it. */
    function isUnder(cwd, root) {
      return cwd === root || cwd.startsWith(`${root}/`)
    }

    /** Every ancestor of a path, outermost first, including the path itself. */
    function ancestorsOf(path) {
      const parts = path.split('/')
      const result = []
      for (let index = 2; index <= parts.length; index += 1) result.push(parts.slice(0, index).join('/'))
      return result
    }

    /** Short distance from `at` to the ticking `now`. */
    function timeText(t, at, now) {
      if (typeof at !== 'number' || !Number.isFinite(at)) return ''
      const delta = now - at
      if (delta < 60_000) return t('time.now')
      if (delta < 3_600_000) return t('time.minutes', { count: String(Math.floor(delta / 60_000)) })
      if (delta < 86_400_000) return t('time.hours', { count: String(Math.floor(delta / 3_600_000)) })
      return t('time.days', { count: String(Math.floor(delta / 86_400_000)) })
    }

    /** Label of the pending interaction, when the Session is blocked on a person. */
    function pendingText(t, status) {
      const interaction = status === undefined ? undefined : status.pendingInteraction
      if (interaction === undefined) return ''
      if (interaction.kind === 'approval') {
        const tool = typeof interaction.toolName === 'string' ? interaction.toolName : ''
        return tool === '' ? t('kind.approval') : `${t('kind.approval')} · ${tool}`
      }
      if (interaction.kind === 'question') return t('kind.question')
      if (interaction.kind === 'plan-review') return t('kind.planReview')
      return t('kind.other')
    }

    /**
     * Build the whole board from the shared snapshots and the Host lifecycle.
     * @returns counts of every state, per-project groups, and the filtered rows.
     */
    /**
     * Build the board's Workspace tree with the exact same grouping rules as
     * the native / taken-over sidebar:
     *  - a Session belongs to the Workspace whose `sessionIds` contains it
     *    (never to an arbitrary ancestor folder);
     *  - parent Workspace = nearest registered ancestor Workspace (skipping
     *    unregistered intermediate directories like `demo/plugins`);
     *  - group order follows `wsSnapshot.items` (the Host workspace order, so
     *    workspace drag reordering and `prefs.groupBy` are honoured);
     *  - Session order inside a group follows the shared view prefs (recency or
     *    manual order), pinned/placeholder rows first.
     */
    function buildBoard(list, statuses, workspaces, t, filter, now, hostSessions, recentHours, prefsInput) {
      const prefs = sanitizeSwPrefs(prefsInput ?? readBoardViewPrefs())
      const workspaceItems = workspaces?.items ?? []
      const byId = list?.byId ?? {}
      const pinnedSet = new Set(workspaces?.pinnedSessionIds ?? [])
      const archivedSet = new Set(workspaces?.archivedSessionIds ?? [])
      const currentId = swCurrentRowSessionId(list ?? { byId })
      const currentBlank = currentId !== undefined && byId[currentId]?.blank === true ? currentId : undefined
      const counts = { running: 0, needs: 0, failed: 0, idle: 0 }
      // The 最近 view keeps only Sessions active inside its span; every other
      // filter takes the full catalog. Blank rows never render on the board.
      const horizon = filter === 'recent' ? now - recentHours * 3_600_000 : null
      const rowsById = new Map()
      for (const id of list?.ids ?? []) {
        const summary = byId[id]
        if (!isListed(summary) || archivedSet.has(id)) continue
        const status = statuses instanceof Map ? statuses.get(id) : undefined
        const tracked = hostSessions?.[id]
        const state = stateOf(status, tracked)
        counts[state] += 1
        if (filter !== 'all' && filter !== 'recent' && state !== filter) continue
        if (horizon !== null && (summary.updatedAt ?? 0) < horizon) continue
        const unread = status?.completionUnread === true || status?.completionFailed === true
        const pending = state === 'needs'
          ? (pendingText(t, status) || (typeof tracked?.detail === 'string' && tracked.detail !== '' ? tracked.detail : ''))
          : ''
        rowsById.set(id, {
          id,
          title: summary.displayTitle ?? summary.title ?? String(id),
          project: '',
          workspaceId: undefined,
          projectRoot: '',
          folder: '',
          cwd: summary.cwd,
          state,
          pending,
          unread,
          pinned: pinnedSet.has(id),
          truncated: tracked?.outcome === 'max-tokens',
          startedAt: typeof tracked?.startedAt === 'number' ? tracked.startedAt : null,
          finishedAt: typeof tracked?.finishedAt === 'number' ? tracked.finishedAt : null,
          promptedAt: summary.updatedAt,
        })
      }
      const rows = [...rowsById.values()].sort((left, right) =>
        (right.promptedAt ?? 0) - (left.promptedAt ?? 0) || (left.id < right.id ? -1 : 1))

      // Ungrouped / non-workspace sessions are omitted when nothing matches,
      // mirroring the sidebar's UNGROUPED bucket (with its own label).
      const groupSource = prefs.groupBy === 'flat' ? [] : workspaceItems
      const derived = prefs.groupBy === 'flat'
        ? (() => {
          const ids = rows.map(r => r.id)
          const order = swAccountOrder(FLAT_ACCOUNT_KEY, ids, prefs, byId, pinnedSet, archivedSet, undefined).filter(id => rowsById.has(id))
          const items = swSectionMembers(order.map(id => byId[id]), pinnedSet, archivedSet)
            .map(s => rowsById.get(s.id)).filter(Boolean)
            .map(r => ({ ...r, groupKey: FLAT_ACCOUNT_KEY }))
          return { groupBy: 'flat', groups: items.length === 0 ? [] : [{
            key: FLAT_ACCOUNT_KEY, workspaceId: undefined, path: undefined, createdAt: undefined,
            label: t('sw.section.sessions'), title: t('sw.section.sessions'),
            parentKey: undefined, children: [], rows: items, members: items, items,
            expanded: prefs.groupExpansion?.[FLAT_ACCOUNT_KEY] !== false,
            tree: { items, folders: [] },
          }], flatGroups: true, currentRowId: currentId }
        })()
        : null
      if (derived) return { counts, ...derived, rows, now }

      // One flat group per Workspace, preserving Host order.
      const accounted = new Set()
      const flatGroups = []
      for (const ws of groupSource) {
        const memberIds = []
        for (const id of ws.sessionIds ?? []) {
          accounted.add(id)
          if (rowsById.has(id)) memberIds.push(id)
        }
        const orderedIds = swAccountOrder(ws.workspaceId, memberIds, prefs, byId, pinnedSet, archivedSet, undefined)
          .filter(id => rowsById.has(id))
        const orderedRows = orderedIds.map(id => rowsById.get(id))
        const label = (typeof ws.title === 'string' && ws.title.trim() !== '') ? ws.title : (baseName(ws.path) || String(ws.workspaceId))
        for (const r of orderedRows) {
          r.workspaceId = ws.workspaceId
          r.project = label
          r.projectRoot = ws.path
          r.groupKey = ws.workspaceId
        }
        flatGroups.push({
          key: ws.workspaceId, workspaceId: ws.workspaceId, path: ws.path,
          createdAt: Number.isFinite(Date.parse(ws.createdAt)) ? Date.parse(ws.createdAt) : undefined,
          label, title: label, project: label, root: ws.path ?? '',
          parentKey: undefined, children: [], rows: orderedRows, members: orderedRows, items: orderedRows,
          tree: { items: orderedRows, folders: [] },
        })
      }
      const strayRows = rows.filter(r => !accounted.has(r.id)).map(r => ({
        ...r, workspaceId: undefined, project: t('sw.ungrouped'), groupKey: UNGROUPED_KEY,
      }))
      if (strayRows.length > 0) {
        flatGroups.push({
          key: UNGROUPED_KEY, workspaceId: undefined, path: undefined, createdAt: undefined,
          label: t('sw.ungrouped'), title: t('sw.ungrouped'), project: t('sw.ungrouped'), root: '',
          parentKey: undefined, children: [], rows: strayRows, members: strayRows, items: strayRows,
          tree: { items: strayRows, folders: [] },
        })
      }

      // Build the same nearest-registered-ancestor tree as the sidebar.
      const currentOwningGroupKey = currentId === undefined
        ? undefined
        : (workspaceItems.find(w => (w.sessionIds ?? []).includes(currentId))?.workspaceId ?? UNGROUPED_KEY)
      const pathToKey = new Map(flatGroups.filter(g => g.path).map(g => [normalizeSwPath(g.path), g.key]))
      const allPaths = flatGroups.filter(g => g.path).map(g => normalizeSwPath(g.path))
      const parentByKey = new Map()
      const allRealKeys = new Set(flatGroups.map(g => g.key))
      for (const g of flatGroups) {
        if (!g.path) { parentByKey.set(g.key, undefined); continue }
        const target = normalizeSwPath(g.path)
        let owner
        let bestLen = -1
        for (const root of allPaths) {
          if (root !== target && target.startsWith(`${root}/`) && root.length > bestLen) {
            owner = pathToKey.get(root)
            bestLen = root.length
          }
        }
        parentByKey.set(g.key, owner)
      }
      const ancestorKeys = new Set([...parentByKey.values()].filter(Boolean))
      const effectiveBoardExpanded = (g) => filter !== 'all'
        ? (prefs.groupExpansion?.[g.key] !== undefined ? prefs.groupExpansion[g.key] === true : true)
        : swDefaultExpanded(g.key, ancestorKeys.has(g.key), prefs, currentOwningGroupKey)
      const attachChildren = (parentKey) => flatGroups
        .filter(g => (parentByKey.get(g.key) ?? undefined) === parentKey)
        .map(g => ({ ...g, parentKey: parentByKey.get(g.key) }))
      // Non-tree `workspace` mode keeps groups flat; `workspace-tree` nests them.
      const nest = prefs.groupBy === 'workspace-tree'
      const buildChildren = (parentKey, seen) => {
        const candidates = nest ? attachChildren(parentKey) : (parentKey === undefined ? flatGroups : [])
        const out = []
        for (const g of candidates) {
          if (seen.has(g.key)) continue
          seen.add(g.key)
          const kids = nest ? buildChildren(g.key, seen) : []
          const hasChildren = kids.length > 0
          const defaultExpanded = prefs.groupBy === 'workspace-tree' && ancestorKeys.has(g.key)
          const expanded = effectiveBoardExpanded(g)
          out.push({ ...g, children: kids, nestedChildren: kids, hasChildren, defaultExpanded, expanded })
        }
        return out
      }
      const seen = new Set()
      const groups = buildChildren(undefined, seen)
      if (nest) {
        // Cycle guard: attach any unvisited groups at the root level.
        for (const g of flatGroups) {
          if (seen.has(g.key)) continue
          seen.add(g.key)
          groups.push({ ...g, children: [], nestedChildren: [], hasChildren: false, defaultExpanded: true, expanded: prefs.groupExpansion?.[g.key] ?? true })
        }
      }
      // Match deriveSwGroups: non-全部 filters prune groups (and subtrees) with
      // zero matching Sessions so the board never lists empty workspace shells
      // that the sidebar hides. Parents with matching descendants stay visible.
      const pruneForFilter = (gs) => {
        if (filter === 'all') return gs
        const out = []
        for (const g of gs) {
          const children = pruneForFilter(g.children ?? [])
          const subtreeCount = g.rows.length
            + children.reduce((acc, child) => acc + (child.filteredSubtreeCount ?? child.rows.length), 0)
          if (subtreeCount > 0) {
            out.push({
              ...g,
              children,
              nestedChildren: children,
              hasChildren: children.length > 0,
              filteredSubtreeCount: subtreeCount,
            })
          }
        }
        return out
      }
      const visibleGroups = pruneForFilter(groups)
      return { counts, groupBy: prefs.groupBy, groups: visibleGroups, flatGroups: prefs.groupBy === 'flat', currentRowId: currentId, rows, now }
    }

    function readBoardViewPrefs() {
      try { return readSwViewPrefs() } catch { return defaultSwPrefs() }
    }

    /**
     * Shared native view store singleton (`dsh.workspace.view.v5`), when the
     * ui-workspace store handle is reachable. Returns a `{ instance, getPrefs, updatePrefs }`
     * bundle usable from either the taken-over sidebar or the board main panel.
     */
    function getNativeViewInstance(ctx) {
      try {
        const entries = ctx?.slots?.entries?.('sidebar.workspaces') || []
        const nativeEntry = entries.find(e => (e.options?.priority ?? 0) === 0)
        const handle = nativeEntry?.store
        if (handle && typeof handle.create === 'function') {
          const instance = handle.create()
          if (instance && typeof instance.getSnapshot === 'function' && typeof instance.subscribe === 'function') {
            return instance
          }
        }
      } catch { /* fallback to local prefs */ }
      return null
    }

    /**
     * Host bridge: polls the Host lifecycle/notice/settings feed and saves
     * settings. A plain observable object rather than framework hooks so the
     * components stay ordinary functions.
     */
    function createHostBridge() {
      let current = { state: null, online: false, error: null }
      const listeners = new Set()
      let timer = null
      let stopped = false
      let inflight = false
      let refreshAgain = false
      let listening = false

      const publish = (patch) => {
        if (patch.state !== undefined && patch.state !== null) reconcilePetCtlFrom(patch.state)
        current = { ...current, ...patch }
        for (const listener of [...listeners]) {
          try { listener() } catch { /* a subscriber failure must not stop polling */ }
        }
      }

      async function refresh(force = false) {
        if (stopped) return
        if (inflight) {
          // A window-focus wake must not be swallowed by an in-flight poll:
          // opening a session from the pet foregrounds DSH first, and its
          // pending openRequest should be fetched as soon as this poll ends.
          if (force === true) refreshAgain = true
          return
        }
        inflight = true
        try {
          const chimeAllowed = current.state?.settings?.inAppNotification !== false && chimeReady()
          const response = await fetch(chimeAllowed ? 'session-board/state?chime=ready' : 'session-board/state', {
            method: 'GET',
            headers: { accept: 'application/json' },
            credentials: 'same-origin',
            cache: 'no-store',
          })
          if (!response.ok) throw new Error(`HTTP ${String(response.status)}`)
          const data = await response.json()
          if (stopped) return
          // Any pet-latch transition driven by fresh Host state must reconcile
          // BEFORE publishing so the component render sees the settled latch.
          reconcilePetCtlFrom(data)
          publish({ state: data, online: true, error: null })
        } catch (error) {
          if (stopped) return
          publish({ online: false, error: String(error?.message ?? error) })
        } finally {
          inflight = false
          if (refreshAgain) {
            refreshAgain = false
            if (!stopped) void refresh()
          }
        }
      }

      const wake = () => {
        if (typeof document === 'undefined' || document.visibilityState === 'visible') void refresh(true)
      }

      function start() {
        stopped = false
        void refresh()
        if (timer === null) timer = setInterval(() => { void refresh() }, POLL_MS)
        if (!listening && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
          listening = true
          window.addEventListener('focus', wake)
          if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
            document.addEventListener('visibilitychange', wake)
          }
        }
      }

      function stop() {
        stopped = true
        stopBridgeTimers()
        clearPetTimer()
      }

      async function saveSettings(patch) {
        try {
          const response = await fetch('session-board/settings', {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify(patch),
          })
          let body = null
          try { body = await response.json() } catch { body = null }
          if (!response.ok || body?.ok !== true) {
            return { ok: false, error: String(body?.error ?? `HTTP ${String(response.status)}`) }
          }
          if (current.state !== null) {
            publish({ state: { ...current.state, settings: body.settings }, online: true, error: null })
          }
          void refresh()
          return { ok: true }
        } catch (error) {
          // The plugin reloads while persisting its own config, so the reply
          // can be lost after the write succeeded. Give it a moment and verify.
          for (let attempt = 0; attempt < 4; attempt += 1) {
            await new Promise(resolve => { setTimeout(resolve, 300) })
            if (stopped) break
            inflight = false
            await refresh()
            const saved = current.state?.settings
            if (saved !== undefined && Object.entries(patch).every(([key, value]) => saved[key] === value)) {
              return { ok: true }
            }
          }
          return { ok: false, error: String(error?.message ?? error) }
        }
      }

      // Pet switch interaction state lives on the long-lived bridge (one per
      // page), NOT inside the PetSwitch component. That makes the anti-race
      // latch immune to React StrictMode double-mounts, tab switches away from
      // the board while a POST is still in flight, and component unmounts.
      const petCtl = { pending: null, localError: '', dismissedHostError: '', timer: null, seq: 0 }

      const clearPetTimer = () => {
        if (petCtl.timer !== null) { clearTimeout(petCtl.timer); petCtl.timer = null }
      }
      const armPetTimer = (delayMs) => {
        clearPetTimer()
        petCtl.timer = setTimeout(() => {
          petCtl.timer = null
          if (petCtl.pending === null) return
          petCtl.pending = null
          // Timeout copy must match reality: if the Host process itself is still
          // busy starting/stopping the pet, the switch stays locked by Host
          // status, so never promise "you can click now".
          petCtl.localError = '__petTimeout__'
          notifyPetCtl()
        }, delayMs)
      }
      const notifyPetCtl = () => {
        // Reuse the main bridge snapshot publication so every subscribed
        // component (useBridge) re-renders with the latest pet switch state.
        publish({})
      }

      function reconcilePetCtlFrom(state) {
        const settings = state?.settings
        const desired = settings?.desktopPet === true
        const status = typeof settings?.desktopPetStatus === 'string'
          ? settings.desktopPetStatus
          : (desired ? 'starting' : 'off')
        if (petCtl.pending !== null && petCtl.pending.accepted) {
          const target = petCtl.pending.target
          const done = (target && status === 'running' && desired)
            || (!target && status === 'off' && !desired)
          const failed = status === 'failed'
          if (done || failed) {
            petCtl.pending = null
            clearPetTimer()
          }
        }
      }

      async function togglePetSwitch(target) {
        if (petCtl.pending !== null) return { ok: false, busy: true }
        clearPetTimer()
        petCtl.localError = ''
        petCtl.dismissedHostError = ''
        const seq = ++petCtl.seq
        petCtl.pending = { target: target === true, accepted: false, seq }
        notifyPetCtl()
        // Kick an immediate state refresh too so starting/stopping shows fast.
        let result
        try {
          result = await saveSettings({ desktopPet: petCtl.pending.target })
        } catch (error) {
          result = { ok: false, error: String(error?.message ?? error) }
        }
        // Only mutate latch if this is still the current in-flight request.
        if (petCtl.pending === null || petCtl.pending.seq !== seq) {
          // Timed out or superseded: if the write actually succeeded in Host,
          // poll so UI reflects truth immediately.
          void refresh()
          return result
        }
        if (result?.ok !== true) {
          petCtl.pending = null
          petCtl.localError = String(result?.error ?? 'unknown')
          clearPetTimer()
          void refresh()
          notifyPetCtl()
          return result
        }
        // Server acknowledged the write. In most cases `saveSettings` already
        // published body.settings with status 'starting'/'stopping' — check
        // whether the target is already reached before arming the safety timer.
        petCtl.pending.accepted = true
        reconcilePetCtlFrom(current.state)
        if (petCtl.pending !== null) {
          void refresh()
          armPetTimer(25_000)
          notifyPetCtl()
        } else {
          notifyPetCtl()
        }
        return result
      }

      function getPetSwitchState() {
        return { pending: petCtl.pending, localError: petCtl.localError, dismissedHostError: petCtl.dismissedHostError }
      }

      function dismissPetError(currentHostError) {
        petCtl.localError = ''
        petCtl.dismissedHostError = currentHostError || ''
        notifyPetCtl()
      }

      return {
        getSnapshot: () => current,
        subscribe(listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        refresh,
        saveSettings,
        getPetSwitchState,
        togglePetSwitch,
        dismissPetError,
        start,
        stop,
      }

      function stopBridgeTimers() {
        if (timer !== null) {
          clearInterval(timer)
          timer = null
        }
        if (listening) {
          listening = false
          try {
            window.removeEventListener('focus', wake)
            document.removeEventListener('visibilitychange', wake)
          } catch { /* already detached */ }
        }
      }
    }

    /** Subscribe a component to the Host bridge. */
    function useBridge(bridge) {
      const [snapshot, setSnapshot] = useState(() => bridge.getSnapshot())
      useEffect(() => bridge.subscribe(() => setSnapshot(bridge.getSnapshot())), [bridge])
      return snapshot
    }

    // ------------------------------------------------------------ audio

    let audioContext = null

    function audioEngine() {
      try {
        const Ctor = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext)
        if (!Ctor) return null
        if (audioContext === null) audioContext = new Ctor()
        return audioContext
      } catch {
        return null
      }
    }

    /** Copy text through the Clipboard API; the fallback keeps it usable without permission. */
    async function writeClipboard(text) {
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText !== undefined) {
          await navigator.clipboard.writeText(text)
          return true
        }
      } catch {
        // Fall through to the legacy path.
      }
      try {
        if (typeof document === 'undefined') return false
        const area = document.createElement('textarea')
        area.value = text
        area.setAttribute('readonly', '')
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        const copied = typeof document.execCommand === 'function' ? document.execCommand('copy') : false
        document.body.removeChild(area)
        return copied === true
      } catch {
        return false
      }
    }

    function unlockAudio() {
      const engine = audioEngine()
      if (engine === null || engine.state !== 'suspended') return
      try {
        const resumed = engine.resume?.()
        if (resumed !== undefined && typeof resumed.catch === 'function') resumed.catch(() => {})
      } catch { /* sound stays best-effort */ }
    }

    /**
     * Whether this page is both allowed and able to sound the chime: audio has
     * been unlocked by a gesture, the page is visible, and it has focus. Only
     * such a page tells the Host `?chime=ready`; every other case leaves the
     * system sound to the Windows toast.
     */
    function chimeReady() {
      if (audioContext === null || audioContext.state !== 'running') return false
      if (typeof document === 'undefined' || document.visibilityState !== 'visible') return false
      return typeof document.hasFocus !== 'function' || document.hasFocus()
    }

    /** Play a short two-note chime: rising for input needed, falling for failures. */
    function playChime(kind) {
      const engine = audioEngine()
      if (engine === null) return
      try {
        if (engine.state === 'suspended') {
          const resumed = engine.resume?.()
          if (resumed !== undefined && typeof resumed.catch === 'function') resumed.catch(() => {})
        }
        const base = typeof engine.currentTime === 'number' ? engine.currentTime : 0
        const notes = kind === 'needs'
          ? [880, 1174.66]
          : (kind === 'failed' || kind === 'truncated') ? [440, 349.23] : [659.25, 987.77]
        for (let index = 0; index < notes.length; index += 1) {
          const osc = engine.createOscillator()
          const gain = engine.createGain()
          osc.type = 'sine'
          osc.frequency.value = notes[index]
          const start = base + index * 0.16
          gain.gain.setValueAtTime(0.0001, start)
          gain.gain.exponentialRampToValueAtTime(0.22, start + 0.02)
          gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.34)
          osc.connect(gain)
          gain.connect(engine.destination)
          osc.start(start)
          osc.stop(start + 0.36)
        }
      } catch { /* sound is best-effort */ }
    }

    // ----------------------------------------------------------- components

    /** The navigation-row glyph for the board panel. */
    function BoardIcon(props) {
      const size = typeof props.size === 'number' && props.size > 0 ? props.size : 16
      return h('svg', {
        width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true,
      },
      h('rect', {
        x: 1.75, y: 2.25, width: 12.5, height: 11.5, rx: 2,
        stroke: 'currentColor', strokeWidth: 1.3,
      }),
      h('rect', { x: 4, y: 4.6, width: 4.4, height: 2.6, rx: 1, fill: 'currentColor' }),
      h('rect', { x: 4, y: 8.8, width: 8, height: 1.2, rx: 0.6, fill: 'currentColor', opacity: 0.55 }),
      h('rect', { x: 9.6, y: 4.6, width: 2.4, height: 2.6, rx: 1, fill: 'currentColor', opacity: 0.55 }))
    }

    /** The chevron a collapsible heading shows; rotation follows the open state. */
    function CaretIcon(props) {
      const open = props.open === true
      return h('span', { className: `sb-caret${open ? ' sb-open' : ''}`, 'aria-hidden': true },
        h('svg', { width: 12, height: 12, viewBox: '0 0 16 16', fill: 'none' },
          h('path', {
            d: 'M6 3.5 10.5 8 6 12.5',
            stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round',
          })))
    }

    /** Count of Sessions that want the user's eyes, for the nav row. */
    function SessionBoardBadge(props) {
      const { useSessions, useSessionStatus, useWorkspaces, bridge, t, wide } = props
      const list = useSessions(snapshot => snapshot)
      const statuses = useSessionStatus(snapshot => snapshot)
      const workspaces = useWorkspaces(snapshot => snapshot)
      const host = useBridge(bridge).state?.sessions
      const counts = useMemo(() => {
        const result = { needs: 0, failed: 0 }
        const archived = new Set(workspaces?.archivedSessionIds ?? [])
        for (const id of list?.ids ?? []) {
          const summary = list?.byId?.[id]
          if (!isListed(summary)) continue
          if (archived.has(id)) continue
          const status = statuses instanceof Map ? statuses.get(id) : undefined
          const state = stateOf(status, host?.[id])
          if (state === 'needs') result.needs += 1
          else if (state === 'failed' && (status?.completionUnread === true || status?.completionFailed === true)) result.failed += 1
        }
        return result
      }, [list, statuses, workspaces, host])
      const count = counts.needs + counts.failed
      if (count === 0) return null
      // Waiting for approval is the loudest signal; otherwise a failed result.
      const tone = counts.needs > 0 ? 'warn' : 'error'
      const label = t('badge.count', { count: String(count) })
      if (wide === false) {
        // The collapsed rail leaves only a corner of the icon: a small dot.
        return h('span', { className: `sb-navdot sb-navdot-${tone}` },
          h('span', { className: 'sb-sr' }, label))
      }
      return h('span', { className: `sb-navbadge sb-navbadge-${tone}` },
        h('span', { 'aria-hidden': true }, String(count)),
        h('span', { className: 'sb-sr' }, label))
    }

    /** Initial draft of the settings form from one settings payload. */
    function draftOf(settings) {
      return {
        notifyCompleted: settings.notifyCompleted === true,
        notifyFailed: settings.notifyFailed === true,
        notifyNeedsHuman: settings.notifyNeedsHuman === true,
        windowsToast: settings.windowsToast === true,
        inAppNotification: settings.inAppNotification !== false,
        sound: settings.sound === true,
        language: settings.language === 'en' ? 'en' : 'zh',
        webhookKind: settings.webhookKind === 'json' ? 'json' : 'feishu',
        webhookUrl: typeof settings.webhookUrl === 'string' ? settings.webhookUrl : '',
        cooldownMs: String(settings.cooldownMs ?? ''),
        recentHours: String(settings.recentHours ?? DEFAULT_RECENT_HOURS),
      }
    }

    /** One switch row of the settings form: title + note on the left, checkbox on the right. */
    function CheckRow(props) {
      const { label, note, checked, disabled, onChange } = props
      const disabledCls = disabled ? ' sb-disabled' : ''
      return h('div', { className: `sb-checkrow${disabledCls}` },
        h('div', { className: 'sb-checkrow-text' },
          h('span', { className: 'sb-checkrow-title' }, label),
          note ? h('span', { className: 'sb-note' }, note) : null),
        h('label', { className: `sb-check${disabledCls}`, 'aria-label': label },
          h('input', {
            type: 'checkbox',
            checked,
            disabled: disabled === true,
            onChange: event => { onChange(event.target.checked) },
          })))
    }

    /** Reminder-settings form fields (rendered inside the settings modal's scrollable body). */
    function SettingsForm(props) {
      const { settings, t, onSave, onSaveStateChange } = props
      // Only fields managed by this form reset its draft — pet toggles and pet
      // lifecycle fields (desktopPet, desktopPetStatus, desktopPetError) must
      // never wipe half-typed webhook URLs or cooldown values.
      const signature = JSON.stringify(draftOf(settings))
      const [draft, setDraft] = useState(() => draftOf(settings))
      const [busy, setBusy] = useState(false)
      const [feedback, setFeedback] = useState(null)
      useEffect(() => { setDraft(draftOf(settings)) }, [signature])
      useEffect(() => { onSaveStateChange?.({ busy, feedback }) }, [busy, feedback, onSaveStateChange])
      const editable = settings.editable === true && !busy
      const set = (name, value) => { setDraft(current => ({ ...current, [name]: value })) }

      const submit = async (event) => {
        event?.preventDefault?.()
        if (!editable) return
        const rawCooldown = String(draft.cooldownMs ?? '').trim()
        const cooldown = rawCooldown === '' ? Number.NaN : Number(rawCooldown)
        if (!Number.isInteger(cooldown) || cooldown < 0 || cooldown > 60_000) {
          setFeedback({ ok: false, text: t('settings.invalidCooldown') })
          return
        }
        const rawHours = String(draft.recentHours ?? '').trim()
        const hours = rawHours === '' ? Number.NaN : Number(rawHours)
        if (!Number.isInteger(hours) || hours < 1 || hours > 168) {
          setFeedback({ ok: false, text: t('settings.invalidRecent') })
          return
        }
        setBusy(true)
        setFeedback(null)
        const result = await onSave({
          notifyCompleted: draft.notifyCompleted === true,
          notifyFailed: draft.notifyFailed === true,
          notifyNeedsHuman: draft.notifyNeedsHuman === true,
          windowsToast: draft.windowsToast === true,
          inAppNotification: draft.inAppNotification === true,
          sound: draft.sound === true,
          language: draft.language === 'en' ? 'en' : 'zh',
          webhookKind: draft.webhookKind === 'json' ? 'json' : 'feishu',
          webhookUrl: draft.webhookUrl.trim(),
          cooldownMs: cooldown,
          recentHours: hours,
        })
        setBusy(false)
        if (result?.ok === true) setFeedback({ ok: true, text: t('settings.saved') })
        else setFeedback({ ok: false, text: t('settings.saveFailed').split('{error}').join(String(result?.error ?? '')) })
      }

      const osAvailable = settings.osToastAvailable === true
      const fieldsetDisabled = editable ? undefined : true
      return h('form', { id: REMINDER_SETTINGS_FORM_ID, className: 'sb-settings', onSubmit: submit, 'aria-label': t('settings.title') },
        settings.editable !== true
          ? h('p', { className: 'sb-settings-banner', role: 'note' }, t('settings.readonly'))
          : null,
        h('fieldset', { className: 'sb-fieldset', disabled: fieldsetDisabled },
          h('legend', { className: 'sb-legend' }, t('settings.events')),
          h('div', { className: 'sb-checklist' },
            h(CheckRow, { label: t('settings.notifyCompleted'), checked: draft.notifyCompleted, disabled: !editable, onChange: value => { set('notifyCompleted', value) } }),
            h(CheckRow, { label: t('settings.notifyFailed'), checked: draft.notifyFailed, disabled: !editable, onChange: value => { set('notifyFailed', value) } }),
            h(CheckRow, { label: t('settings.notifyNeedsHuman'), checked: draft.notifyNeedsHuman, disabled: !editable, onChange: value => { set('notifyNeedsHuman', value) } }))),
        h('fieldset', { className: 'sb-fieldset', disabled: fieldsetDisabled },
          h('legend', { className: 'sb-legend' }, t('settings.channels')),
          h('div', { className: 'sb-checklist' },
            h(CheckRow, {
              label: t('settings.windowsToast'),
              note: osAvailable ? t('settings.windowsToastNote') : t('settings.windowsToastUnavailable'),
              checked: osAvailable && draft.windowsToast,
              disabled: !editable || !osAvailable,
              onChange: value => { set('windowsToast', value) },
            }),
            h(CheckRow, {
              label: t('settings.inAppNotification'),
              note: t('settings.inAppNotificationNote'),
              checked: draft.inAppNotification,
              disabled: !editable,
              onChange: value => { set('inAppNotification', value) },
            }),
            h(CheckRow, {
              label: t('settings.sound'),
              note: t('settings.soundNote'),
              checked: draft.sound,
              disabled: !editable,
              onChange: value => { set('sound', value) },
            }))),
        h('fieldset', { className: 'sb-fieldset', disabled: fieldsetDisabled },
          h('legend', { className: 'sb-legend' }, t('settings.advanced')),
          h('div', { className: 'sb-grid' },
            h('label', { className: 'sb-field' },
              h('span', null, t('settings.language')),
              h('select', {
                className: 'sb-input', value: draft.language, disabled: !editable,
                onChange: event => { set('language', event.target.value) },
              },
              h('option', { value: 'zh' }, t('settings.languageZh')),
              h('option', { value: 'en' }, t('settings.languageEn'))),
              h('span', { className: 'sb-note' }, t('settings.languageNote'))),
            h('label', { className: 'sb-field' },
              h('span', null, t('settings.webhookKind')),
              h('select', {
                className: 'sb-input', value: draft.webhookKind, disabled: !editable,
                onChange: event => { set('webhookKind', event.target.value) },
              },
              h('option', { value: 'feishu' }, t('settings.webhookKindFeishu')),
              h('option', { value: 'json' }, t('settings.webhookKindJson')))),
            h('label', { className: 'sb-field' },
              h('span', null, t('settings.cooldown')),
              h('input', {
                className: 'sb-input', type: 'number', min: 0, max: 60000, step: 100,
                value: draft.cooldownMs, disabled: !editable,
                onChange: event => { set('cooldownMs', event.target.value) },
              }),
              h('span', { className: 'sb-note' }, t('settings.cooldownHint'))),
            h('label', { className: 'sb-field' },
              h('span', null, t('settings.recent')),
              h('input', {
                className: 'sb-input', type: 'number', min: 1, max: 168, step: 1,
                value: draft.recentHours, disabled: !editable,
                onChange: event => { set('recentHours', event.target.value) },
              }),
              h('span', { className: 'sb-note' }, t('settings.recentHint'))),
            h('label', { className: 'sb-field sb-wide' },
              h('span', null, t('settings.webhookUrlLabel')),
              h('input', {
                className: 'sb-input', type: 'url', inputMode: 'url', autoComplete: 'off', spellCheck: false,
                value: draft.webhookUrl, placeholder: t('settings.webhookPlaceholder'), disabled: !editable,
                onChange: event => { set('webhookUrl', event.target.value) },
              })))))
    }

    const REMINDER_SETTINGS_FORM_ID = 'sb-reminder-settings-form'

    /** Modal dialog for reminder settings, shared by the board page and the workspace sidebar. */
    function ReminderSettingsModal(props) {
      const { open = true, settings, t, onSave, onClose } = props
      const [saveState, setSaveState] = useState({ busy: false, feedback: null })
      const handleSaveState = useCallback((next) => { setSaveState(next) }, [])
      if (!open || typeof Modal !== 'function') return null
      const hasForm = settings !== undefined && settings !== null
      const feedback = saveState.feedback
      return h(Modal, {
        open: true,
        onClose,
        closeLabel: t('sw.close'),
        title: t('settings.title'),
        description: t('settings.subtitle'),
        className: 'sb-settings-modal',
        contentClassName: 'sb-settings-modal-content',
        footer: h('div', { className: 'sb-modal-foot' },
          feedback !== null
            ? h('span', { className: `sb-modal-foot-msg ${feedback.ok ? 'sb-msg-ok' : 'sb-msg-err'}`, role: 'status' }, feedback.text)
            : null,
          h('div', { className: 'sb-modal-foot-actions' },
            h('button', { type: 'button', className: 'sb-cancel', onClick: onClose }, t('sw.cancel')),
            hasForm
              ? h('button', {
                type: 'submit', form: REMINDER_SETTINGS_FORM_ID,
                className: 'sb-save sb-save-primary',
                disabled: settings.editable !== true || saveState.busy,
              }, saveState.busy ? t('settings.saving') : t('settings.save'))
              : null)),
      },
      h('div', { className: 'sb-settings-scroll' },
        hasForm
          ? h(SettingsForm, { settings, t, onSave, onSaveStateChange: handleSaveState })
          : h('p', { className: 'sb-note' }, t('settings.disconnected'))))
    }

    /**
     * Pure view model for the header desktop-pet switch.
     *
     * The Host is authoritative for `settings.desktopPet` and
     * `desktopPetStatus` ('off' | 'starting' | 'running' | 'stopping' | 'failed').
     * While a user-requested toggle is unconfirmed (`pending`) — or the Host is
     * mid-startup (`starting`) or mid-shutdown (`stopping`) — the switch is
     * disabled so rapid clicks cannot spawn overlapping pets or race the
     * profile write. Once settled, `checked` follows the Host's real state, so
     * a failed write or a pet that crashed closes cleanly back to off.
     */
    function petSwitchView(input) {
      const {
        available = false,
        editable = false,
        online = true,
        desired = false,
        status = 'off',
        pending = null,
        lastError = '',
        hostError = '',
        dismissedHostError = '',
        hostReady = true,
        t,
      } = input
      // Before the first Host state payload arrives (`hostReady: false`), show a
      // neutral "connecting" lock rather than claiming Windows pet is unavailable.
      const disabledReason = !hostReady
        ? t(online ? 'pet.connecting' : 'pet.disconnected')
        : !available
          ? t('pet.unavailable')
          : !editable
            ? t('pet.readonly')
            : !online
              ? t('pet.disconnected')
              : ''
      const disabledShort = !hostReady
        ? t(online ? 'pet.connectingShort' : 'pet.disconnectedShort')
        : !available
          ? t('pet.unavailableShort')
          : !editable
            ? t('pet.readonlyShort')
            : !online
              ? t('pet.disconnectedShort')
              : ''
      // A failed pet means nothing is on the desktop right now, so the switch
      // rests in OFF — clicking it turns the pet on (retrying startup).
      const effectiveDesired = desired && status !== 'failed'
      let busy = !hostReady || pending !== null || status === 'starting' || status === 'stopping'
      let checked = effectiveDesired
      let stateKey = checked ? 'pet.on' : 'pet.off'
      let tone = checked ? 'on' : 'off'
      if (status === 'stopping' || pending?.target === false) {
        checked = false
        stateKey = 'pet.turningOff'
        busy = true
        tone = 'busy'
      } else if (status === 'starting' || pending?.target === true) {
        checked = true
        // One concise label for the entire startup transition — no text churn
        // and no jumping layout between HTTP-in-flight and pet-booting phases.
        stateKey = 'pet.turningOn'
        busy = true
        tone = 'busy'
      }

      let errorText = ''
      if (lastError) {
        errorText = lastError === '__petTimeout__'
          ? t('pet.timeoutDetail')
          : t('pet.saveFailed').split('{error}').join(lastError)
      }
      if (!errorText && !busy && status === 'failed' && hostError && hostError !== dismissedHostError) {
        errorText = t('pet.failedDetail').split('{error}').join(hostError)
      }
      const statusLabel = disabledReason
        ? disabledShort
        : (!busy && status === 'failed' ? t('pet.failedShort') : t(stateKey))
      return {
        checked,
        busy,
        disabled: Boolean(disabledReason) || busy,
        statusLabel,
        statusTone: !disabledReason && !busy && status === 'failed' ? 'err' : tone,
        disabledReason,
        errorText,
        failed: !disabledReason && !busy && status === 'failed',
        hostError,
        tone,
      }
    }

    /**
     * Header switch for the desktop pet. Lives on the board's main page (not
     * inside 提醒设置), applies immediately, and guards every transition.
     * Pure render: `view` and handlers come from the long-lived bridge, so
     * mounting/unmounting this component (or React StrictMode double-invoke)
     * can never strand an in-flight latch.
     */
    function PetSwitch(props) {
      const { view, t, onToggle, onStatusClick } = props
      const clickableLabel = !view.disabled

      const reason = view.errorText !== ''
        ? view.errorText
        : (view.disabledReason !== '' ? view.disabledReason : t('pet.hint'))
      const barClass = view.failed ? 'sb-petbar sb-petfailed' : (view.busy ? 'sb-petbar sb-petbusy' : 'sb-petbar')
      const statusClass = view.statusTone === 'on' ? 'sb-petstatus sb-peton' : (view.statusTone === 'busy' ? 'sb-petstatus sb-petbusy' : (view.statusTone === 'err' ? 'sb-petstatus sb-peterr' : 'sb-petstatus'))
      const statusClickClass = `${statusClass}${clickableLabel ? ' sb-clickable' : ''}`
      return h('div', { className: 'sb-petwrap' },
        h('div', { className: barClass, title: reason },
          h('span', {
            className: 'sb-petinfo',
            'aria-label': `${t('pet.label')}: ${reason}`,
            style: view.disabledReason ? { opacity: 0.65, cursor: 'not-allowed' } : undefined,
          },
            t('pet.label'),
            h('span', { 'aria-hidden': true, style: { fontSize: '11px', opacity: 0.8 } }, 'ⓘ')),
          h('span', {
            className: statusClickClass,
            role: clickableLabel ? 'button' : 'status',
            tabIndex: clickableLabel ? 0 : undefined,
            'aria-disabled': clickableLabel ? undefined : 'true',
            'aria-label': clickableLabel ? `${t('pet.label')}: ${view.statusLabel}` : undefined,
            title: clickableLabel ? (view.failed ? t('pet.retry') : view.statusLabel) : undefined,
            onClick: clickableLabel ? onStatusClick : undefined,
            onKeyDown: clickableLabel
              ? (event) => {
                if (event.key === 'Enter' || event.key === ' ') { event.preventDefault?.(); onStatusClick?.() }
              }
              : undefined,
          },
            h('span', { role: 'status', 'aria-live': 'polite', style: { display: 'inline-flex', alignItems: 'center' } },
              view.busy
                ? h('span', { className: 'sb-petspin', 'aria-hidden': true, style: { marginRight: '4px' } })
                : (view.checked && !view.failed ? h('span', { className: 'sb-petdot', 'aria-hidden': true, style: { marginRight: '5px' } }) : null),
              view.statusLabel)),
          h('button', {
            type: 'button',
            role: 'switch',
            className: `sb-switch${view.busy ? ' sb-pending' : ''}`,
            'aria-checked': view.checked,
            'aria-busy': view.busy ? 'true' : 'false',
            'aria-label': t('pet.label'),
            'aria-disabled': view.disabled ? 'true' : 'false',
            'aria-describedby': 'sb-pet-switch-desc',
            // `aria-disabled` instead of native `disabled` keeps keyboard focus
            // and hover tooltips reachable during the busy lock; onToggle
            // enforces the guard in the bridge.
            onClick: () => { if (!view.disabled) onToggle() },
          })),
          h('span', { id: 'sb-pet-switch-desc', className: 'sb-sr' }, reason))
    }

    /** The board page in the main column. */
    function SessionBoardPanel(props) {
      const { useSessions, useSessionStatus, useWorkspaces, openSession, markRead, actions, bridge, t, takeoverCtl, ctx } = props
      const useWorkspaceAccess = props.useWorkspaceAccess
      const uiWorkspace = ctx?.uiWorkspace ?? actions?.uiWorkspace
      const workspacesService = ctx?.get?.('workspaces')
      const takeoverActive = useTakeoverState(takeoverCtl)
      const [takeoverBusy, setTakeoverBusy] = useState(false)
      const toggleTakeover = async (next) => {
        setTakeoverBusy(true)
        try {
          const result = await bridge.saveSettings({ takeoverWorkspace: next })
          if (result && result.ok === false) announce(false, 'menu.failed', result.error || '')
        } catch (err) {
          announce(false, 'menu.failed', String(err?.message ?? err))
        } finally {
          setTakeoverBusy(false)
        }
      }
      const list = useSessions(snapshot => snapshot)
      const statuses = useSessionStatus(snapshot => snapshot)
      const workspaces = useWorkspaces(snapshot => snapshot)
      const host = useBridge(bridge)
      const [filter, setFilterState] = useState(readStoredBoardFilter)
      const setFilter = useCallback((next) => {
        const value = typeof next === 'function' ? next(readStoredBoardFilter()) : next
        if (FILTERS.includes(value)) {
          setBatchMode(false)
          writeStoredBoardFilter(value)
          setFilterState(value)
        }
      }, [])
      // Batch selection for the 全部 tab.
      const [batchMode, setBatchMode] = useState(false)
      const [selectedIds, setSelectedIds] = useState(() => new Set())
      const [batchDialog, setBatchDialog] = useState(null)
      const [batchBusy, setBatchBusy] = useState(false)
      // One group menu at a time, anchored to its ⋯ button.
      const [groupMenu, setGroupMenu] = useState(null)
      const [showSettings, setShowSettings] = useState(false)
      const [now, setNow] = useState(() => Date.now())
      // Elapsed time on a running row is a read of the clock, not of the
      // snapshot: tick once a second while anything runs, and slowly otherwise
      // so an idle board does not re-render for no reason.
      const hasRunning = useMemo(() => {
        const hostSessions = host.state?.sessions
        for (const id of list?.ids ?? []) {
          const summary = list?.byId?.[id]
          if (!isListed(summary)) continue
          const status = statuses instanceof Map ? statuses.get(id) : undefined
          if (stateOf(status, hostSessions?.[id]) === 'running') return true
        }
        return false
      }, [list, statuses, host.state?.sessions])
      useEffect(() => {
        const timer = setInterval(() => { setNow(Date.now()) }, hasRunning ? 1000 : 30_000)
        return () => { clearInterval(timer) }
      }, [hasRunning])
      // The 最近 view's span comes from the reminder settings; the default
      // applies until the Host delivers its first state payload.
      const recentHoursRaw = Number(host.state?.settings?.recentHours)
      const recentHours = Number.isFinite(recentHoursRaw) && recentHoursRaw > 0
        ? recentHoursRaw
        : DEFAULT_RECENT_HOURS
      const nativeView = useMemo(() => getNativeViewInstance(ctx), [ctx])
      const fallbackPrefs = useState(() => readBoardViewPrefs())
      const prefsRaw = useSyncExternalStore(
        useCallback((cb) => nativeView ? nativeView.subscribe(cb) : () => {}, [nativeView]),
        useCallback(() => nativeView ? nativeView.getSnapshot() : fallbackPrefs[0], [nativeView, fallbackPrefs]),
        useCallback(() => nativeView ? nativeView.getSnapshot() : fallbackPrefs[0], [nativeView, fallbackPrefs]),
      )
      const prefs = useMemo(() => sanitizeSwPrefs(prefsRaw), [prefsRaw])
      const updateBoardPrefs = useCallback((updater) => {
        const current = sanitizeSwPrefs(prefsRaw)
        const next = sanitizeSwPrefs(typeof updater === 'function' ? updater(current) : updater)
        if (!nativeView) {
          fallbackPrefs[1](next)
          writeSwViewPrefs(next)
          return
        }
        const a = nativeView.actions ?? {}
        if (next.groupBy !== current.groupBy && typeof a.setGroupBy === 'function') a.setGroupBy(next.groupBy)
        for (const [k, v] of Object.entries(next.groupExpansion)) {
          if (current.groupExpansion?.[k] !== v && typeof a.setGroupExpanded === 'function') a.setGroupExpanded(k, v === true)
        }
      }, [nativeView, fallbackPrefs, prefsRaw])
      const board = useMemo(
        () => buildBoard(list, statuses, workspaces, t, filter, now, host.state?.sessions, recentHours, prefs),
        [list, statuses, workspaces, t, filter, now, host.state?.sessions, recentHours, prefs],
      )
      board.windowHours = recentHours
      const counts = board.counts
      const total = counts.needs + counts.failed + counts.running + counts.idle
      // The 最近 chip counts the window over the whole catalog, independent of
      // the filter on display; under 最近 itself the board already holds it.
      const recentCount = useMemo(() => {
        if (filter === 'recent') return board.rows.length
        const horizon = now - recentHours * 3_600_000
        const archived = new Set(workspaces?.archivedSessionIds ?? [])
        let count = 0
        for (const id of list?.ids ?? []) {
          const summary = list?.byId?.[id]
          if (!isListed(summary)) continue
          if (archived.has(id)) continue
          if ((summary.updatedAt ?? 0) >= horizon) count += 1
        }
        return count
      }, [filter, board.rows.length, list, workspaces, now, recentHours])
      const filterCounts = {
        all: total, needs: counts.needs, failed: counts.failed,
        running: counts.running,
        recent: recentCount,
      }
      const summary = t('summary', {
        running: String(counts.running), needs: String(counts.needs),
        failed: String(counts.failed), idle: String(counts.idle),
      })
      const settings = host.state?.settings
      const save = async (next) => {
        if (bridge?.saveSettings === undefined) return { ok: false, error: 'bridge unavailable' }
        return await bridge.saveSettings(next)
      }
      const petSettings = settings ?? null
      const petCtlState = typeof bridge?.getPetSwitchState === 'function'
        ? bridge.getPetSwitchState()
        : { pending: null, localError: '', dismissedHostError: '' }
      const petDesired = petSettings?.desktopPet === true
      const petView = petSwitchView({
        available: petSettings?.desktopPetAvailable === true,
        editable: petSettings?.editable === true,
        online: host.online !== false,
        desired: petDesired,
        status: typeof petSettings?.desktopPetStatus === 'string' ? petSettings.desktopPetStatus : (petDesired ? 'starting' : 'off'),
        pending: petCtlState.pending,
        lastError: petCtlState.localError,
        hostError: typeof petSettings?.desktopPetError === 'string' ? petSettings.desktopPetError : '',
        dismissedHostError: petCtlState.dismissedHostError,
        hostReady: petSettings !== null && typeof petSettings === 'object',
        t,
      })
      const requestPetToggle = (target) => {
        if (petView.disabled) return
        const nextTarget = typeof target === 'boolean' ? target : (petView.failed ? true : !petView.checked)
        if (typeof bridge?.togglePetSwitch === 'function') void bridge.togglePetSwitch(nextTarget)
      }
      // Expansion defaults match the native workspace tree (parents with child
      // workspaces open, leaf workspaces in tree mode folded; `workspace` mode open).
      // Non-全部 status tabs open matching groups by default so filtered rows are visible.
      const isGroupExpanded = (group) => {
        const explicit = prefs.groupExpansion?.[group.key]
        if (explicit !== undefined) return explicit === true
        if (filter !== 'all') return true
        return group.defaultExpanded !== false
      }
      const collapsed = useMemo(() => {
        const set = new Set()
        const walk = (gs) => {
          for (const g of gs) {
            if (!isGroupExpanded(g)) set.add(g.key)
            walk(g.children ?? [])
          }
        }
        walk(board.groups)
        return set
      }, [board.groups, prefs.groupExpansion, filter])
      const allGroupKeys = useMemo(() => {
        const keys = []
        const walk = (gs) => { for (const g of gs) { keys.push(g.key); walk(g.children ?? []) } }
        walk(board.groups)
        return keys
      }, [board.groups])
      // One switch over every workspace group; matches the sidebar's one-click toggle.
      const toggleExpandAll = () => {
        const allCollapsedNow = allGroupKeys.length > 0 && allGroupKeys.every(key => collapsed.has(key))
        updateBoardPrefs(current => {
          const nextExpansion = { ...current.groupExpansion }
          for (const key of allGroupKeys) nextExpansion[key] = allCollapsedNow
          return { ...current, groupExpansion: nextExpansion }
        })
      }
      const toggleGroup = (key) => {
        const nextExpanded = collapsed.has(key)
        updateBoardPrefs(current => ({
          ...current,
          groupExpansion: { ...current.groupExpansion, [key]: nextExpanded },
        }))
      }
      const toggleGroupWithFolders = (key) => toggleGroup(key)
      // One row menu at a time, anchored to the button that opened it.
      const [menu, setMenu] = useState(null)
      const [busy, setBusy] = useState(false)
      const [renaming, setRenaming] = useState(null)
      const [notice, setNotice] = useState(null)
      const closeMenu = () => { setMenu(null) }
      const openMenu = (row, anchor) => {
        setMenu(current => (current !== null && current.row.id === row.id ? null : { row, anchor }))
      }
      const announce = (ok, key, detail) => {
        setNotice({ ok, key, detail, seq: Date.now() })
      }
      const runAction = async (key, row) => {
        setBusy(true)
        try {
          if (key === 'pin') {
            await actions.setPinned(row.id, row.pinned === true)
            announce(true, row.pinned === true ? 'menu.unpinned' : 'menu.pinned')
          } else if (key === 'archive') {
            await actions.archive(row.id)
            announce(true, 'menu.archived')
          } else if (key === 'fork') {
            await actions.fork(row.id)
            announce(true, 'menu.forked')
          } else if (key === 'copyId') {
            const copied = await actions.copyId(row.id)
            announce(copied !== false, copied === false ? 'menu.copyFailed' : 'menu.copied')
          } else if (key === 'unread') {
            await actions.setUnread(row.id, row.unread !== true)
            announce(true, row.unread === true ? 'menu.markedRead' : 'menu.markedUnread')
          } else if (key === 'rename') {
            setRenaming({ row, draft: row.title })
            setBusy(false)
            return
          }
          setBusy(false)
          closeMenu()
        } catch {
          setBusy(false)
          // Keep a real failure visible in the console as well as on screen: a
          // silently swallowed throw is indistinguishable from a dead control.
          try { console.error('session-board: row action failed', key, row.id) } catch { /* no console */ }
          announce(false, 'menu.failed')
        }
      }
      const commitRename = async () => {
        if (renaming === null) return
        setBusy(true)
        try {
          await actions.rename(renaming.row.id, renaming.draft)
          announce(true, 'menu.renamed')
          setRenaming(null)
          closeMenu()
        } catch {
          try { console.error('session-board: rename failed', renaming?.row?.id) } catch { /* no console */ }
          announce(false, 'menu.renameFailed')
        } finally {
          setBusy(false)
        }
      }

      // --- Native-parity actions on the board ---
      const announceText = (ok, text) => { setNotice({ ok, key: '__text__', text, seq: Date.now() }) }

      const startSessionIn = useCallback(async (workspaceId, rootPath) => {
        if (workspaceId === undefined && rootPath && workspacesService) {
          try {
            const created = await workspacesService.create({ path: rootPath })
            if (created?.workspaceId !== undefined) workspaceId = created.workspaceId
          } catch { /* fall back to current/recent workspace */ }
        }
        if (uiWorkspace && typeof uiWorkspace.startSession === 'function') {
          uiWorkspace.startSession(workspaceId)
        } else if (typeof window !== 'undefined') {
          try { window.dispatchEvent(new CustomEvent('dsh-session-board:new-session')) } catch { /* noop */ }
        }
      }, [uiWorkspace, workspacesService])

      const startNewSession = useCallback(() => {
        let wsId
        // A single visible project routes into its Workspace; otherwise uiWorkspace picks the
        // current/recent workspace exactly like the sidebar's Ctrl/Cmd+N shortcut.
        if (board.groups.length === 1 && board.groups[0].workspaceId !== undefined) wsId = board.groups[0].workspaceId
        if (uiWorkspace && typeof uiWorkspace.startSession === 'function') {
          uiWorkspace.startSession(wsId, { clearPreviousDraft: false })
        } else {
          startSessionIn(wsId)
        }
      }, [board.groups, uiWorkspace, startSessionIn])

      const addWorkspace = useCallback(() => {
        if (!uiWorkspace || typeof uiWorkspace.pickDirectory !== 'function') return
        void Promise.resolve(uiWorkspace.pickDirectory()).then(async (path) => {
          if (!path || !workspacesService) return
          const created = await workspacesService.create({ path })
          if (created?.workspaceId !== undefined) startSessionIn(created.workspaceId)
        }).catch(err => {
          announce(false, 'menu.failed', String(err?.message ?? err))
        })
      }, [uiWorkspace, workspacesService])

      // Left-sidebar parity project menu (mirrors SwWorkspaceGroup's menu).
      const groupMenuItems = useMemo(() => {
        if (groupMenu === null) return []
        const g = groupMenu.group
        const expanded = !collapsed.has(g.key)
        const items = []
        if (g.workspaceId !== undefined) items.push({ id: 'new-session', label: t('sw.menu.newSession'), icon: h(IconNewChatOutlineRegular, { size: 15 }) })
        items.push({ id: 'toggle-expand', label: expanded ? t('sw.menu.collapseWorkspace') : t('sw.menu.expandWorkspace') })
        if (g.workspaceId !== undefined) {
          items.push({ id: 'rename-ws', label: t('sw.menu.renameWorkspace'), icon: h(IconEditOutlineRegular, { size: 15 }) })
          items.push({ id: 'archive-all', label: t('sw.menu.archiveAll'), icon: h(IconArchiveOutlineRegular, { size: 15 }) })
          items.push({ id: 'delete-ws', label: t('sw.menu.deleteWorkspace'), icon: h(IconArchiveOffOutlineRegular, { size: 15 }), danger: true })
        } else {
          items.push({ id: 'archive-group', label: t('board.archiveGroup'), icon: h(IconArchiveOutlineRegular, { size: 15 }) })
        }
        return items
      }, [groupMenu, collapsed, t])

      const onGroupMenuSelect = (id) => {
        const g = groupMenu?.group
        setGroupMenu(null)
        if (!g) return
        if (id === 'new-session') void startSessionIn(g.workspaceId, g.root)
        else if (id === 'toggle-expand') toggleGroupWithFolders(g.key)
        else if (id === 'archive-all' && g.workspaceId !== undefined) {
          if (uiWorkspace && typeof uiWorkspace.archiveAllSessions === 'function') {
            Promise.resolve(uiWorkspace.archiveAllSessions(g.workspaceId))
              .then(archived => announceText(true, t('sw.notice.archivedAllOk', { count: String(archived?.length ?? 0) })))
              .catch(err => {
                const code = err?.rpcError?.code || err?.code
                announceText(false, code === 'workspace/sessions-active'
                  ? t('sw.archiveActive.desc', { title: g.project })
                  : t('sw.notice.actionFailed', { error: String(err?.message ?? err) }))
              })
          }
        } else if (id === 'rename-ws' && g.workspaceId !== undefined) {
          const ws = (workspaces?.items ?? []).find(w => w.workspaceId === g.workspaceId)
          const stored = typeof ws?.title === 'string' ? ws.title : g.project
          setBatchDialog({ kind: 'rename-ws', workspaceId: g.workspaceId, storedTitle: stored, title: g.project, draft: stored })
        } else if (id === 'delete-ws' && g.workspaceId !== undefined) {
          setBatchDialog({ kind: 'delete-ws', workspaceId: g.workspaceId, title: g.project })
        }
        else if (id === 'archive-group') {
          const ids = subtreeRowIds(g)
          if (ids.length > 0) setBatchDialog({ kind: 'batch-archive', ids, activeCount: activeCountOf(ids) })
        }
      }

      // Workspace drag state for main-panel reordering.
      const [boardDragWs, setBoardDragWs] = useState(null)
      const [boardDropMark, setBoardDropMark] = useState(null)
      // Parent map for the current tree (`prefs.groupBy`), used for sibling-only drag reorder.
      const parentKeyByGroup = useMemo(() => computeGroupParentMap(workspaces?.items ?? [], prefs.groupBy === 'workspace-tree'), [workspaces, prefs.groupBy])
      const reorderBoardWorkspace = useCallback((sourceWsId, targetWsId, after) => {
        const wsItems = workspaces?.items ?? []
        const anchor = computeWorkspaceReorderAnchor(wsItems, parentKeyByGroup, sourceWsId, targetWsId, after)
        if (anchor === NO_WORKSPACE_MOVE) return
        void reorderWorkspaceBefore(workspacesService, sourceWsId, anchor).catch(err => {
          announceText(false, t('sw.notice.actionFailed', { error: String(err?.message ?? err) }))
        })
      }, [workspaces, parentKeyByGroup, workspacesService, t])

      // --- Batch selection helpers (全部 tab only) ---
      const allRowIds = useMemo(() => board.rows.map(r => r.id), [board.rows])
      const allSelected = allRowIds.length > 0 && allRowIds.every(id => selectedIds.has(id))
      const toggleSelected = (id) => {
        setSelectedIds(current => {
          const next = new Set(current)
          if (next.has(id)) next.delete(id)
          else next.add(id)
          return next
        })
      }
      const toggleProjectSelected = (groupKey) => {
        const group = findBoardGroupByKey(board.groups, groupKey)
        if (!group) return
        const ids = subtreeRowIds(group)
        const every = ids.length > 0 && ids.every(id => selectedIds.has(id))
        setSelectedIds(current => {
          const next = new Set(current)
          for (const id of ids) { if (every) next.delete(id); else next.add(id) }
          return next
        })
      }
      const activeCountOf = (ids) => {
        let n = 0
        for (const id of ids) {
          const st = statuses instanceof Map ? statuses.get(id) : undefined
          if (stateOf(st, host.state?.sessions?.[id]) !== 'idle') n += 1
        }
        return n
      }
      const archiveOneSafe = async (id) => {
        if (!uiWorkspace || typeof uiWorkspace.archiveSession !== 'function') throw new Error('archive unavailable')
        try {
          await uiWorkspace.archiveSession(id)
        } catch (err) {
          const code = err?.rpcError?.code || err?.code
          if (code === 'workspace/sessions-active') await uiWorkspace.archiveSession(id, { stopActivity: true })
          else throw err
        }
      }
      const submitBatchDialog = async () => {
        const d = batchDialog
        if (d === null || batchBusy) return
        setBatchBusy(true)
        try {
          if (d.kind === 'batch-archive') {
            let done = 0
            let failed = 0
            const ids = [...d.ids]
            // Sequential writes keep workspace catalog updates ordered and deterministic.
            for (const id of ids) {
              try { await archiveOneSafe(id); done += 1 } catch (err) {
                failed += 1
                try { console.error('session-board: batch archive failed', id, err) } catch { /* noop */ }
              }
            }
            setBatchDialog(null)
            setSelectedIds(new Set())
            setBatchMode(false)
            if (failed === 0) announceText(true, t('board.batchArchive.done', { count: String(done) }))
            else announceText(false, t('board.batchArchive.partial', { done: String(done), failed: String(failed) }))
          } else if (d.kind === 'rename-ws') {
            const trimmed = String(d.draft ?? '').trim()
            if (trimmed === '') return
            if (workspacesService) await workspacesService.rename(d.workspaceId, trimmed)
            setBatchDialog(null)
            announce(true, 'sw.notice.wsRenamed')
          } else if (d.kind === 'delete-ws') {
            if (workspacesService) await workspacesService.delete(d.workspaceId)
            setBatchDialog(null)
            announce(true, 'sw.notice.wsDeleted')
          }
        } catch (err) {
          announce(false, 'menu.failed', String(err?.message ?? err))
        } finally {
          setBatchBusy(false)
        }
      }

      return h('div', { className: 'sb-root' },
        h('style', null, STYLE),
        h('div', { className: 'sb-head' },
          h('div', { className: 'sb-headtop' },
            h('div', null,
              h('h1', { className: 'sb-title' }, t('title')),
              h('p', { className: 'sb-sub' }, t('subtitle'))),
            h('div', { className: 'sb-headactions' },
              h('div', { className: 'sb-quicktoggles', role: 'group', 'aria-label': `${t('pet.label')} / ${t('takeover.label')}` },
                h(PetSwitch, {
                  view: petView,
                  t,
                  onToggle: () => requestPetToggle(),
                  onStatusClick: () => requestPetToggle(),
                }),
                h('span', { className: 'sb-quicktoggles-divider', 'aria-hidden': true }),
                h('div', {
                  className: 'sb-takeoverseg',
                  title: `${takeoverActive ? t('takeover.currentOn') : t('takeover.currentOff')} — ${t('takeover.hint')}`,
                },
                  h('span', { className: 'sb-takeoverseg-label' }, t('takeover.label')),
                  h(SwToggle, {
                    checked: takeoverActive, busy: takeoverBusy,
                    disabled: settings?.editable !== true,
                    label: t('takeover.label'),
                    onClick: (next) => { void toggleTakeover(next) },
                  }))),
              h('button', {
                type: 'button',
                className: 'sb-gear',
                'aria-haspopup': 'dialog',
                onClick: () => { setShowSettings(true) },
              }, t('settings.open')))),
          h('p', { className: 'sb-summary' }, summary),
          host.online === false
            ? h('p', { className: 'sb-offline', role: 'status' }, host.state === null ? t('status.offline') : t('status.stale'))
            : null,
          petView.errorText === '' ? null : h('div', { className: 'sb-petmsg', role: 'alert' },
            h('span', null, petView.errorText),
            h('div', { className: 'sb-petmsg-acts' },
              petView.failed
                ? h('button', {
                  type: 'button', className: 'sb-petmsg-btn',
                  onClick: () => requestPetToggle(true),
                }, t('pet.retry'))
                : null,
              h('button', {
                type: 'button', className: 'sb-petmsg-close', 'aria-label': t('settings.close'),
                onClick: () => { bridge?.dismissPetError?.(petView.hostError) },
              }, '×')))),
        h('style', null, SIDEBAR_STYLE),
        h(ReminderSettingsModal, {
          open: showSettings, settings, t, onSave: save,
          onClose: () => { setShowSettings(false) },
        }),
        h('div', { className: 'sb-chiprow', role: 'group', 'aria-label': t('title') },
          h('div', { className: 'sb-chips', role: 'group', 'aria-label': t('title') },
            FILTERS.map(key => h('button', {
              key,
              type: 'button',
              'data-board-filter': key,
              className: `sb-chip${filter === key ? ' sb-on' : ''}`,
              'aria-pressed': filter === key,
              onClick: () => { setFilter(key) },
            }, `${t(`filter.${key}`)} ${String(filterCounts[key])}`))),
          h('div', { className: 'sb-chipactions' },
            (() => {
              const allCollapsed = allGroupKeys.length > 0 && allGroupKeys.every(key => collapsed.has(key))
              const label = allCollapsed ? t('expand.all') : t('collapse.all')
              return h('button', {
                type: 'button',
                'data-board-action': 'toggle-expand-all',
                className: 'sb-btn sb-expandbtn',
                title: label,
                'aria-label': label,
                'aria-pressed': !allCollapsed,
                disabled: allGroupKeys.length === 0,
                onClick: toggleExpandAll,
              },
              h(IconChevronsUpDownOutlineRegular, { size: 13, style: { marginRight: 4, verticalAlign: '-2px' } }),
              label)
            })(),
            filter === 'all'
              ? h('button', {
                key: 'batch',
                type: 'button',
                'data-board-action': 'batch',
                className: `sb-btn sb-btn-batch${batchMode ? ' sb-on' : ''}`,
                'aria-pressed': batchMode,
                onClick: () => {
                  setBatchMode(m => !m)
                  setSelectedIds(new Set())
                  setMenu(null)
                },
              }, batchMode ? t('board.exitBatch') : t('board.batchArchive'))
              : null,
            h('button', {
              key: 'add-ws',
              type: 'button',
              'data-board-action': 'add-workspace',
              className: 'sb-btn',
              title: t('board.addWorkspace'),
              onClick: addWorkspace,
            }, h(IconFolderCloseRegular, { size: 13, style: { verticalAlign: '-2px', marginRight: 3 } }), t('board.addWorkspace')),
            h('button', {
              key: 'new-session',
              type: 'button',
              'data-board-action': 'new-session',
              className: 'sb-btn sb-btn-new',
              onClick: startNewSession,
            }, h(IconPlusOutlineRegular, { size: 13, style: { verticalAlign: '-2px', marginRight: 2 } }), t('board.newSession')))),
        h('div', { className: 'sb-body' }, bodyOf({
          board, filter, t, openSession, markRead,
          collapsed,
          onToggleGroup: toggleGroupWithFolders,
          menuRowId: menu?.row?.id ?? null,
          onMenuToggle: openMenu,
          batchMode: filter === 'all' && batchMode,
          selectedIds,
          onToggleSelect: toggleSelected,
          onToggleProjectSelect: toggleProjectSelected,
          groupMenuKey: groupMenu?.group?.key ?? null,
          onGroupMenuToggle: (group, anchor) => {
            setGroupMenu(current => (current?.group?.key === group.key ? null : { group, anchor }))
          },
          onStartSession: startSessionIn,
          useWorkspaceAccess,
          wsDrag: boardDragWs,
          onWsDragStart: setBoardDragWs,
          onWsDragEnd: () => { setBoardDragWs(null); setBoardDropMark(null) },
          wsDropMark: boardDropMark,
          onWsDropMark: setBoardDropMark,
          onDropWorkspace: reorderBoardWorkspace,
          ctx,
          hostProps: {
            renderFactorySlot: props.renderFactorySlot,
            useContextMenu: props.useContextMenu,
          },
          onBatchBarAction: (action) => {
            if (action === 'all') {
              if (allSelected) setSelectedIds(new Set())
              else setSelectedIds(new Set(allRowIds))
            } else if (action === 'archive') {
              if (selectedIds.size === 0 || batchBusy) return
              const ids = allRowIds.filter(id => selectedIds.has(id))
              setBatchDialog({ kind: 'batch-archive', ids, activeCount: activeCountOf(ids) })
            } else if (action === 'cancel') {
              setBatchMode(false)
              setSelectedIds(new Set())
            }
          },
          batchAllSelected: allSelected,
          batchBusy,
        })),
        groupMenu === null ? null : h(BoardContextMenu, {
          title: groupMenu.group.project,
          anchor: groupMenu.anchor,
          items: groupMenuItems,
          onSelect: onGroupMenuSelect,
          onClose: () => setGroupMenu(null),
        }),
        batchDialog === null ? null : h(BatchDialogView, {
          dialog: batchDialog, busy: batchBusy, t, workspaces: workspaces?.items ?? [],
          onClose: () => { if (!batchBusy) setBatchDialog(null) },
          onChange: draft => setBatchDialog(cur => (cur === null ? cur : { ...cur, draft })),
          onSubmit: () => { void submitBatchDialog() },
        }),
        menu === null ? null : h(RowMenu, {
          row: menu.row, t, anchor: menu.anchor, busy,
          onClose: closeMenu,
          actions: {
            pin: () => runAction('pin', menu.row),
            rename: () => runAction('rename', menu.row),
            unread: () => runAction('unread', menu.row),
            fork: () => runAction('fork', menu.row),
            copyId: () => runAction('copyId', menu.row),
            archive: () => runAction('archive', menu.row),
          },
        }),
        renaming === null ? null : h('div', { className: 'sb-modal', role: 'dialog', 'aria-label': t('menu.rename') },
          h('style', null, STYLE),
          h('div', { className: 'sb-modal-body' },
            h('h2', { className: 'sb-settings-title' }, t('menu.rename')),
            h('input', {
              className: 'sb-input',
              value: renaming.draft,
              autoFocus: true,
              'aria-label': t('menu.rename'),
              onChange: event => { setRenaming(current => (current === null ? current : { ...current, draft: event.target.value })) },
              onKeyDown: (event) => {
                if (event.key === 'Enter') void commitRename()
                if (event.key === 'Escape') setRenaming(null)
              },
            }),
            h('div', { className: 'sb-formfoot' },
              h('button', { type: 'button', className: 'sb-save', disabled: busy, onClick: () => { void commitRename() } }, t('menu.renameSave')),
              h('button', { type: 'button', className: 'sb-gear', onClick: () => { setRenaming(null) } }, t('settings.close'))))),
        notice === null ? null : h('div', { className: 'sb-notice', role: 'status', key: notice.seq },
          h('span', { className: notice.ok ? 'sb-msg-ok' : 'sb-msg-err' },
            notice.key === '__text__'
              ? notice.text
              : (notice.detail ? `${t(notice.key)}：${notice.detail}` : t(notice.key)))),
      )
    }

    /** Lightweight anchored menu used for project headers (avoids external overlay dependencies). */
    function BoardContextMenu(props) {
      const { title, anchor, items, onSelect, onClose } = props
      const rootRef = useRef(null)
      useEffect(() => {
        const onKey = (event) => { if (event.key === 'Escape') onClose() }
        const onDown = (event) => {
          if (anchor !== null && anchor.contains?.(event.target)) return
          if (rootRef.current !== null && rootRef.current.contains?.(event.target)) return
          onClose()
        }
        if (typeof document !== 'undefined') document.addEventListener('keydown', onKey)
        if (typeof window !== 'undefined') window.addEventListener('pointerdown', onDown, true)
        return () => {
          if (typeof document !== 'undefined') document.removeEventListener('keydown', onKey)
          if (typeof window !== 'undefined') window.removeEventListener('pointerdown', onDown, true)
        }
      }, [anchor, onClose])
      const rect = anchor?.getBoundingClientRect === undefined ? null : anchor.getBoundingClientRect()
      const style = rect === null
        ? { top: 0, left: 0 }
        : { top: Math.round(rect.bottom + 4), left: Math.round(Math.max(8, Math.min(rect.left, (typeof window !== 'undefined' ? window.innerWidth : 1200) - 240))) }
      return h('div', { className: 'sb-menu', role: 'menu', ref: rootRef, style },
        h('style', null, STYLE),
        h('div', { className: 'sb-menu-title', title }, title),
        items.map(item => h('button', {
          key: item.id, type: 'button', role: 'menuitem', className: 'sb-menu-item',
          disabled: item.disabled === true,
          style: item.danger ? { color: 'var(--dsw-alias-state-error-primary)' } : undefined,
          onClick: () => { onSelect(item.id) },
        },
        item.icon ? h('span', { className: 'sb-menu-icon', 'aria-hidden': true }, item.icon) : null,
        h('span', { className: 'sb-menu-label' }, item.label))))
    }

    /** Modal dialog for batch archive confirmation and workspace rename/delete from the board. */
    function BatchDialogView(props) {
      const { dialog, busy, t, workspaces = [], onClose, onChange, onSubmit } = props
      if (typeof Modal !== 'function') return null
      if (dialog.kind === 'batch-archive') {
        return h(Modal, {
          open: true, onClose, closeLabel: t('sw.close'), tone: 'warning', title: t('board.batchArchive.title'),
          description: t('board.batchArchive.desc', { count: String(dialog.ids.length) }),
          footer: [
            h(Button, { key: 'c', variant: 'outline', size: 'sm', disabled: busy, onClick: onClose }, t('sw.cancel')),
            h(Button, { key: 'ok', variant: 'primary', size: 'sm', disabled: busy, onClick: onSubmit }, t('board.batchArchive.confirm')),
          ],
        },
        dialog.activeCount > 0
          ? h('p', { className: 'sb-note', style: { marginTop: 8 } }, t('board.batchArchive.activeNote', { active: String(dialog.activeCount) }))
          : null)
      }
      if (dialog.kind === 'delete-ws') {
        return h(Modal, {
          open: true, onClose, closeLabel: t('sw.close'), title: t('sw.delete.workspace'),
          description: t('sw.delete.desc', { name: dialog.title }),
          footer: [
            h(Button, { key: 'c', variant: 'outline', size: 'sm', disabled: busy, onClick: onClose }, t('sw.cancel')),
            h(Button, { key: 'ok', variant: 'primary', size: 'sm', disabled: busy, onClick: onSubmit }, t('sw.delete.confirm')),
          ],
        })
      }
      const draft = String(dialog.draft ?? dialog.storedTitle ?? '')
      const norm = v => String(v ?? '').trim().toLowerCase()
      const duplicate = draft.trim() !== '' && workspaces.some(w => w.workspaceId !== dialog.workspaceId && norm(w.title) === norm(draft))
      const invalid = busy || draft.trim() === '' || draft.trim() === dialog.storedTitle || duplicate
      return h(Modal, {
        open: true, onClose, closeLabel: t('sw.close'), title: t('sw.rename.workspace.title'),
        footer: [
          h(Button, { key: 'c', variant: 'outline', size: 'sm', disabled: busy, onClick: onClose }, t('sw.cancel')),
          h(Button, { key: 'ok', variant: 'primary', size: 'sm', disabled: invalid, onClick: onSubmit }, t('sw.rename.save')),
        ],
      },
      h('input', {
        className: 'sb-input', value: draft, autoFocus: true, 'data-modal-autofocus': true,
        'aria-label': t('sw.rename.field'),
        onChange: e => onChange(e.target.value),
        onKeyDown: e => { if (e.key === 'Enter' && !invalid) { e.preventDefault(); onSubmit() } },
      }),
      duplicate ? h('div', { className: 'sb-note', style: { color: 'var(--dsw-alias-state-error-primary)' }, role: 'alert' }, t('sw.rename.conflict', { name: draft.trim() })) : null)
    }

    /** Compact elapsed duration: seconds under a minute, then m / h / d. */
    function durationText(t, ms) {
      if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return ''
      const seconds = Math.floor(ms / 1000)
      if (seconds < 60) return `${String(seconds)}s`
      const minutes = Math.floor(seconds / 60)
      if (minutes < 60) return `${String(minutes)}m`
      const hours = Math.floor(minutes / 60)
      if (hours < 24) return `${String(hours)}h ${String(minutes % 60)}m`
      return `${String(Math.floor(hours / 24))}d`
    }

    /** State text for one row's tag. */
    function rowTagText(t, row, now) {
      if (row.state === 'needs') return row.pending || t('state.needs')
      if (row.state === 'running') {
        if (row.startedAt !== null) {
          return `${t('running.elapsed', { duration: durationText(t, now - row.startedAt) })}`
        }
        return t('state.running')
      }
      if (row.truncated === true) return t('row.truncated')
      return t('row.failed')
    }

    /**
     * One Session row of the board. A running row shows a spinner in place of
     * the plain state dot plus its elapsed time, so "still working" is visible
     * at a glance; a Session waiting for approval keeps the amber ring.
     *
     * The ⋯ button opens the Host's own Session menu for this Session, so pin,
     * rename, mark read/unread, fork, copy Session id, and archive work exactly
     * as they do in the sidebar, including their access checks.
     */
    function BoardRow(props) {
      const {
        row, t, now, openSession, markRead, menuOpen, onMenuToggle, depth,
        batchMode = false, selected = false, onToggleSelect, ctx, hostProps,
      } = props
      // Native context-menu wiring: same target and bindings the sidebar row uses.
      const useContextMenu = hostProps?.useContextMenu
      const cmBindings = typeof useContextMenu === 'function' ? useContextMenu() : null
      const openerId = useId()
      const sessionTarget = useMemo(() => ({ kind: 'session', value: { sessionId: row.id, displayTitle: row.title } }), [row.id, row.title])
      const triggerProps = cmBindings?.getTriggerProps ? cmBindings.getTriggerProps(sessionTarget) : null
      const nativeButton = renderNativeMenuButton(hostProps, sessionTarget, t('row.menu', { title: row.title }), openerId)
      // An idle row carries a tag only when its last run hit the output limit:
      // "idle" itself needs no label, but that outcome is worth stating.
      const tag = row.state === 'idle'
        ? (row.truncated === true ? h('span', { className: 'sb-tag truncated' }, rowTagText(t, row, now)) : null)
        : h('span', { className: `sb-tag ${row.state}` }, rowTagText(t, row, now))
      const mark = row.unread === true
        ? h('button', {
          type: 'button',
          className: 'sb-mark',
          onClick: () => { void markRead(row.id) },
        }, t('markRead'))
        : null
      const indicator = row.state === 'running'
        ? h('span', { className: 'sb-spin', role: 'img', 'aria-label': t('running.spinner') })
        : h('span', { className: `sb-dot ${row.state}`, 'aria-hidden': true })
      const when = row.state === 'running' && row.startedAt !== null
        ? null
        : (row.state === 'idle' && row.finishedAt !== null
          ? t('row.ranAt', { when: timeText(t, row.finishedAt, now) })
          : t('time.prompted', { when: timeText(t, row.promptedAt, now) }))
      const pin = row.pinned === true
        ? h('span', { className: 'sb-pin', title: t('row.pinned'), role: 'img', 'aria-label': t('row.pinned') },
          h('svg', { width: 10, height: 10, viewBox: '0 0 16 16', 'aria-hidden': true },
            h('path', { d: 'M9.5 1.5 14.5 6.5 12 7.5 11 12 4 5 8.5 4Z', fill: 'currentColor' }),
            h('path', { d: 'M6.5 9.5 2 14', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' })))
        : null
      const menu = h('button', {
        type: 'button',
        className: 'sb-more',
        'aria-haspopup': 'menu',
        'aria-expanded': menuOpen === true,
        'aria-label': t('row.menu', { title: row.title }),
        title: t('row.menu', { title: row.title }),
        onClick: (event) => { onMenuToggle(row, event.currentTarget) },
      }, '⋯')
      const checkbox = batchMode
        ? h('span', {
          className: 'sb-row-check',
          onClick: (event) => { event.stopPropagation() },
          onPointerDown: (event) => { event.stopPropagation() },
        },
        h('input', {
          type: 'checkbox',
          className: 'sb-checkinput',
          checked: selected,
          'aria-label': t('board.selectSession', { title: row.title }),
          onChange: () => { onToggleSelect?.(row.id) },
        }))
        : null
      // Inside a folder tree the row is indented instead of repeating the
      // folder name as a chip: the tree already shows which folder it is in.
      const indentPx = typeof depth === 'number' && depth > 0 ? depth * 26 : 0
      const rowStyle = indentPx > 0 ? { marginLeft: `${String(indentPx)}px` } : undefined
      return h('div', {
        className: `sb-row sb-${row.state}${row.unread === true ? ' sb-unread' : ''}${selected && batchMode ? ' sb-picked' : ''}`,
        style: rowStyle,
        'data-session-id': row.id,
        ...(triggerProps ? { onContextMenu: triggerProps.onContextMenu, onKeyDown: triggerProps.onKeyDown } : {}),
        onClick: (event) => {
          if (!batchMode) return
          if (event.target?.tagName === 'INPUT') return
          onToggleSelect?.(row.id)
        },
      },
        checkbox,
        indicator,
        h('div', { className: 'sb-main' },
          // The title button's ::after covers the whole row, so a click
          // anywhere on the row opens the Session; the mark button sits above.
          h('button', {
            type: 'button',
            className: 'sb-open',
            title: row.title,
            'aria-label': t('open', { title: row.title }),
            onClick: () => {
              if (batchMode) { onToggleSelect?.(row.id); return }
              openSession(row.id)
            },
          }, row.unread === true
            ? [h('span', { className: 'sb-unreaddot', 'aria-hidden': true }), row.title]
            : row.title),
          h('div', { className: 'sb-meta' }, tag)),
        when === null ? null : h('span', { className: `sb-when${row.state === 'running' ? ' sb-elapsed' : ''}` }, when),
        pin,
        batchMode ? null : mark,
        batchMode ? null : (nativeButton !== null
          ? h('span', { className: 'sb-native-more' }, nativeButton)
          : menu))
    }

    /**
     * Render the Host's `contextMenu.button` factory when available.
     * Returns null so callers can fall back to their own menu button.
     */
    function renderNativeMenuButton(hostProps, target, label, openerId) {
      if (typeof hostProps?.renderFactorySlot !== 'function' || !target) return null
      try {
        return hostProps.renderFactorySlot('contextMenu.button', {
          target, label, size: 'row', opener: openerId,
        })
      } catch {
        return null
      }
    }

    /** Keys of the actions this board can offer, in menu order. */
    const ROW_ACTIONS = ['pin', 'rename', 'unread', 'fork', 'copyId', 'archive']

    /**
     * The row menu, rendered by this plugin.
     *
     * It is deliberately not the shared context-menu popup: that overlay needs
     * the Host's menu contributions for the `session` target, which another
     * plugin owns, so a row rendered in this panel could open nothing at all.
     * Every item here calls the same public Client services the sidebar uses —
     * `uiWorkspace` for pin/archive/fork, `uiSession.sessionStatus` for reading
     * marks, the retained Session face for rename — so behaviour matches while
     * the menu itself stays owned by this page.
     */
    function RowMenu(props) {
      const { row, t, anchor, onClose, actions, busy } = props
      const rootRef = useRef(null)
      useEffect(() => {
        const onKey = (event) => { if (event.key === 'Escape') onClose() }
        const onDown = (event) => {
          // A press on the anchor toggles the menu, and a press inside the
          // menu must survive until its click: closing here unmounts the
          // items before the browser dispatches click, so every command
          // would read as dead.
          if (anchor !== null && anchor.contains?.(event.target)) return
          if (rootRef.current !== null && rootRef.current.contains?.(event.target)) return
          onClose()
        }
        if (typeof document !== 'undefined') document.addEventListener('keydown', onKey)
        if (typeof window !== 'undefined') window.addEventListener('pointerdown', onDown, true)
        return () => {
          if (typeof document !== 'undefined') document.removeEventListener('keydown', onKey)
          if (typeof window !== 'undefined') window.removeEventListener('pointerdown', onDown, true)
        }
      }, [anchor, onClose])
      const items = []
      /** Icon of one action, mirroring the workspace sidebar's menu faces. */
      const iconOf = (key) => {
        if (key === 'pin') return row.pinned === true ? IconPinFillRegular : IconPinOutlineRegular
        if (key === 'rename') return IconEditOutlineRegular
        if (key === 'unread') return row.unread === true ? IconMailReadOutlineRegular : IconMailUnreadOutlineRegular
        if (key === 'fork') return IconBranchOutlineRegular
        if (key === 'copyId') return IconCopyOutlineRegular
        return IconArchiveOutlineRegular
      }
      for (const key of ROW_ACTIONS) {
        // Pin and read-mark labels follow the Session's current state, the
        // same way the workspace sidebar's menu flips between the two faces.
        const labelKey = key === 'pin'
          ? (row.pinned === true ? 'menu.unpin' : 'menu.pin')
          : key === 'unread'
            ? (row.unread === true ? 'menu.read' : 'menu.unread')
            : `menu.${key}`
        items.push(h('button', {
          key,
          type: 'button',
          role: 'menuitem',
          className: 'sb-menu-item',
          disabled: busy === true,
          onClick: () => { void actions[key]?.(row) },
        },
        h('span', { className: 'sb-menu-icon', 'aria-hidden': true }, h(iconOf(key), { width: 15, height: 15 })),
        h('span', { className: 'sb-menu-label' }, t(labelKey))))
      }
      const rect = anchor?.getBoundingClientRect === undefined ? null : anchor.getBoundingClientRect()
      const style = rect === null
        ? { top: 0, left: 0 }
        : { top: Math.round(rect.bottom + 4), left: Math.round(Math.min(rect.left, (typeof window !== 'undefined' ? window.innerWidth : 1200) - 240)) }
      return h('div', { className: 'sb-menu', role: 'menu', ref: rootRef, 'aria-label': t('row.menu', { title: row.title }), style },
        h('style', null, STYLE),
        h('div', { className: 'sb-menu-title', title: row.title }, row.title),
        items)
    }

    /** Empty state for the active filter. */
    function emptyState(t, filter) {
      if (filter === 'all') {
        return h('div', { className: 'sb-empty' },
          h('h3', null, t('empty.title')),
          h('p', null, t('empty.body')))
      }
      if (filter === 'running') {
        return h('div', { className: 'sb-empty' },
          h('h3', null, t('empty.running.title')),
          h('p', null, t('empty.running.body')))
      }
      return h('div', { className: 'sb-empty' }, h('h3', null, t('empty.filtered')))
    }

    /**
     * The 最近 view's own heading, above the regular grouped tree body.
     */
    function RecentHeading(props) {
      const { t, windowHours } = props
      return h('div', { className: 'sb-recenthead' },
        h('h2', { className: 'sb-recenttitle' }, t('tab.recent')),
        h('span', { className: 'sb-recentwindow' }, t('recent.window', { count: String(windowHours) })))
    }

    /**
     * The scrolling body: an empty state, or one collapsible group per project.
     *
     * Which groups start open depends on the filter: 全部 opens collapsed (it
     * is the long, least urgent list), the other filters open expanded. A user
     * toggle always wins over the default afterwards.
     */
    function bodyOf(props) {
      const {
        board, filter, t, openSession, markRead, menuRowId, onMenuToggle,
        collapsed, onToggleGroup,
        batchMode = false, selectedIds, onToggleSelect, onToggleProjectSelect,
        groupMenuKey, onGroupMenuToggle, onStartSession, useWorkspaceAccess,
        ctx, hostProps, onBatchBarAction, batchAllSelected = false, batchBusy = false,
        wsDrag, onWsDragStart, onWsDragEnd, wsDropMark, onWsDropMark, onDropWorkspace,
      } = props
      const inBatch = filter === 'all' && batchMode
      if (board.rows.length === 0) return h('div', null, emptyState(t, filter))
      const rowProps = (row, depth) => ({
        key: row.id, row, t, now: board.now, openSession, markRead, depth,
        menuOpen: menuRowId === row.id, onMenuToggle,
        batchMode: inBatch,
        selected: selectedIds?.has(row.id) === true,
        onToggleSelect, ctx, hostProps,
      })
      const isFlat = board.flatGroups === true || board.groupBy === 'flat'
      // Child workspaces come first, then this workspace's own Sessions,
      // matching the native workspace tree and the sidebar.
      const renderGroup = (group, depth) => {
        const isCollapsed = collapsed.has(group.key)
        const headingId = `sb-group-${encodeURIComponent(group.key)}`
        const childGroups = isCollapsed ? [] : (group.children ?? []).map(child => renderGroup(child, depth + 1))
        const rows = isCollapsed ? [] : (group.tree?.items ?? group.items ?? []).map(row => h(BoardRow, rowProps(row, depth)))
        return h('section', {
          key: group.key, className: `sb-group${isCollapsed ? ' sb-collapsed' : ''}`, 'aria-label': group.label || group.project,
        },
        h(BoardGroupHead, {
          group, depth: isFlat ? 0 : depth, t, isCollapsed, headingId, inBatch: isFlat ? false : inBatch,
          groupMenuOpen: groupMenuKey === group.key,
          onToggleGroup, onGroupMenuToggle, onStartSession,
          selectedIds, onToggleProjectSelect, useWorkspaceAccess, ctx,
          wsDrag, onWsDragStart, onWsDragEnd, wsDropMark, onWsDropMark, onDropWorkspace,
        }),
        isCollapsed
          ? null
          : h('div', { id: headingId, className: 'sb-groupbody' },
            childGroups,
            rows))
      }
      if (filter === 'recent') {
        return h('div', null,
          h(RecentHeading, { t, windowHours: board.windowHours ?? DEFAULT_RECENT_HOURS }),
          board.groups.map(group => renderGroup(group, 0)))
      }
      return h('div', null,
        inBatch
          ? h('div', { className: 'sb-batchbar', role: 'toolbar', 'aria-label': t('board.batchArchive') },
            h('span', { className: 'sb-batchbar-count' }, t('board.selectedCount', { count: String(selectedIds?.size ?? 0) })),
            h('button', { type: 'button', className: 'sb-batchbtn', onClick: () => onBatchBarAction?.('all') },
              batchAllSelected ? t('board.selectNone') : t('board.selectAll')),
            h('span', { className: 'sb-batchbar-spacer' }),
            h('button', {
              type: 'button', className: 'sb-batchbtn sb-batchbtn-primary',
              disabled: (selectedIds?.size ?? 0) === 0 || batchBusy,
              onClick: () => onBatchBarAction?.('archive'),
            }, t('board.archiveSelected', { count: String(selectedIds?.size ?? 0) })),
            h('button', {
              type: 'button', className: 'sb-batchbtn', disabled: batchBusy,
              onClick: () => onBatchBarAction?.('cancel'),
            }, t('sw.cancel')))
          : null,
        board.groups.map(group => renderGroup(group, 0)))
    }

    /** Project group heading: native workspace right-click menu, new-session button, ⋯ menu, and batch checkbox. */
    function BoardGroupHead(props) {
      const {
        group, depth = 0, t, isCollapsed, headingId, inBatch,
        groupMenuOpen, onToggleGroup, onGroupMenuToggle, onStartSession,
        selectedIds, onToggleProjectSelect, useWorkspaceAccess, ctx,
        wsDrag, onWsDragStart, onWsDragEnd, wsDropMark, onWsDropMark, onDropWorkspace,
      } = props
      // Fixed hook call count per group component instance (wsId falls back to '').
      const canCreateWs = useWorkspaceAccess
        ? useWorkspaceAccess(group.workspaceId ?? '', 'session/create')
        : true
      const canReorderAccess = useWorkspaceAccess
        ? useWorkspaceAccess(group.workspaceId ?? '', 'workspace/insertBefore')
        : true
      const canCreate = group.workspaceId !== undefined ? (useWorkspaceAccess ? Boolean(canCreateWs) : true) : true
      const canReorder = group.workspaceId !== undefined && !inBatch && Boolean(canReorderAccess)
      const groupLabel = group.label || group.project
      const wsTarget = group.workspaceId !== undefined
        ? { kind: 'workspace', value: { workspaceId: group.workspaceId, path: group.root || '', displayTitle: groupLabel } }
        : undefined
      const gIds = subtreeRowIds(group)
      const gChecked = inBatch && gIds.length > 0 && gIds.every(id => selectedIds?.has(id))
      const gIndeterminate = inBatch && !gChecked && gIds.some(id => selectedIds?.has(id))
      const boardMenuLabel = t('sw.ws.actions', { title: groupLabel })
      const openNativeWsMenu = (event) => {
        const cm = ctx?.get?.('contextMenus')
        if (wsTarget && cm && typeof cm.open === 'function') {
          event.preventDefault()
          event.stopPropagation()
          const rect = event.currentTarget?.getBoundingClientRect?.()
          cm.open(wsTarget, { x: event.clientX ?? rect?.left ?? 0, y: event.clientY ?? rect?.bottom ?? 0 })
        } else {
          event.preventDefault()
          onGroupMenuToggle?.(group, event.currentTarget)
        }
      }
      const compatibleDrag = wsDrag != null && wsDrag !== group.workspaceId && canReorder
      const dragHandlers = canReorder
        ? {
          draggable: true,
          onDragStart: (e) => {
            if (!e.dataTransfer) return
            e.dataTransfer.effectAllowed = 'move'
            e.dataTransfer.setData(WORKSPACE_DRAG_MIME, String(group.workspaceId))
            e.dataTransfer.setData('text/plain', String(group.key))
            onWsDragStart?.(group.workspaceId)
          },
          onDragEnd: () => onWsDragEnd?.(),
        }
        : {}
      const onHeaderDragOver = (e) => {
        const types = Array.from(e.dataTransfer?.types ?? [])
        if (!canReorder || !types.includes(WORKSPACE_DRAG_MIME)) return
        e.preventDefault()
        e.stopPropagation()
        if (e.dataTransfer) e.dataTransfer.dropEffect = compatibleDrag ? 'move' : 'none'
        if (!compatibleDrag) { onWsDropMark?.(null); return }
        const rect = e.currentTarget.getBoundingClientRect()
        const after = e.clientY > rect.top + rect.height / 2
        onWsDropMark?.({ id: group.workspaceId, position: after ? 'after' : 'before' })
      }
      const onHeaderDrop = (e) => {
        const draggedId = e.dataTransfer?.getData(WORKSPACE_DRAG_MIME) || wsDrag
        e.preventDefault()
        e.stopPropagation()
        onWsDropMark?.(null)
        onWsDragEnd?.()
        if (!canReorder || !draggedId || draggedId === group.workspaceId) return
        const rect = e.currentTarget.getBoundingClientRect()
        const after = e.clientY > rect.top + rect.height / 2
        onDropWorkspace?.(draggedId, group.workspaceId, after)
      }
      const dropClass = wsDropMark != null && wsDropMark.id === group.workspaceId
        ? (wsDropMark.position === 'after' ? ' sbws-drop-after' : ' sbws-drop-before') : ''

      return h('div', {
        className: `sb-grouphead sbws-grouphead sbws-board-grouphead${dropClass}`,
        style: { paddingLeft: `${depth * 12}px` },
        onContextMenu: openNativeWsMenu,
        onDragOver: onHeaderDragOver,
        onDrop: onHeaderDrop,
        onDragLeave: () => { if (wsDropMark?.id === group.workspaceId) onWsDropMark?.(null) },
      },
        h('div', { className: 'sb-grouphead-left', style: { flex: '1 1 auto', minWidth: 0, display: 'flex' } },
          inBatch
            ? h('span', {
              className: 'sb-group-select',
              onClick: (e) => { e.stopPropagation() },
              onPointerDown: (e) => { e.stopPropagation() },
            },
            h('input', {
              type: 'checkbox', className: 'sb-checkinput', checked: gChecked,
              ref: (el) => { if (el) el.indeterminate = gIndeterminate },
              'aria-label': t('board.selectProject', { title: groupLabel }),
              onChange: () => onToggleProjectSelect?.(group.key),
            }))
            : null,
          h('button', {
            type: 'button',
            className: 'sb-grouptoggle sbws-gtoggle',
            'aria-expanded': !isCollapsed,
            'aria-controls': headingId,
            title: isCollapsed ? t('group.expand') : t('group.collapse'),
            onClick: () => { onToggleGroup(group.key) },
            ...dragHandlers,
          },
          h(SwCaret, { open: !isCollapsed }),
          h('span', { className: `sbws-ficon${!isCollapsed ? ' sbws-active' : ''}` },
            !isCollapsed ? h(IconFolderOpenRegular, { size: 15 }) : h(IconFolderCloseRegular, { size: 15 })),
          h('h2', { className: 'sb-groupname sbws-glabel' }, groupLabel),
          h('span', { className: 'sb-groupcount' }, group.items.length === 1
            ? t('project.countOne')
            : t('project.count', { count: String(group.items.length) })))),
        inBatch ? null : h('div', { className: 'sb-groupacts', style: { position: 'relative', zIndex: 2 } },
          canCreate
            ? h(Tooltip, { label: t('sw.menu.newSession'), side: 'bottom', align: 'end', delayMs: 500, portal: true },
            h('button', {
              type: 'button', className: 'sb-newbtn', 'data-board-ws-new': group.workspaceId,
              title: t('sw.menu.newSession'), 'aria-label': t('sw.menu.newSession'),
              onClick: (e) => { e.stopPropagation(); void onStartSession?.(group.workspaceId) },
            }, IconNewChatOutlineRegular ? h(IconNewChatOutlineRegular, { size: 14 }) : h(IconPlusOutlineRegular, { size: 14 })))
            : null,
          h('button', {
            type: 'button', className: 'sb-newbtn',
            'data-board-group-menu': groupLabel,
            title: boardMenuLabel, 'aria-label': boardMenuLabel, 'aria-haspopup': 'menu', 'aria-expanded': groupMenuOpen,
            onClick: (e) => { e.stopPropagation(); onGroupMenuToggle?.(group, e.currentTarget) },
          }, h(IconEllipsisOutlineRegular, { size: 14 }))))
    }

    function findBoardGroupByKey(groups, key) {
      for (const g of groups ?? []) {
        if (g.key === key) return g
        const hit = findBoardGroupByKey(g.children, key)
        if (hit) return hit
      }
      return undefined
    }

    function subtreeRowIds(group) {
      const out = (group?.items ?? []).map(r => r.id)
      for (const child of group?.children ?? []) out.push(...subtreeRowIds(child))
      return out
    }

    /** Map of workspaceId -> parent workspaceId (or undefined) for tree or flat grouping. */
    function computeGroupParentMap(workspaceItems, nest) {
      const map = new Map()
      const all = workspaceItems.filter(w => typeof w.path === 'string' && w.path !== '')
      for (const ws of workspaceItems) {
        if (!nest || typeof ws.path !== 'string' || ws.path === '') { map.set(ws.workspaceId, undefined); continue }
        const target = normalizeSwPath(ws.path)
        let owner
        let bestLen = -1
        for (const cand of all) {
          if (cand.workspaceId === ws.workspaceId) continue
          const p = normalizeSwPath(cand.path)
          if (p !== target && target.startsWith(`${p}/`) && p.length > bestLen) {
            owner = cand.workspaceId
            bestLen = p.length
          }
        }
        map.set(ws.workspaceId, owner)
      }
      return map
    }

    /**
     * Compute the global "insert before" anchor id (or undefined for end of list)
     * when moving a Workspace among its sibling Workspaces.
     * Mirrors native SessionTree.commitWorkspaceDrag: only siblings that share the
     * same parent Workspace participate; cross-parent drops are ignored.
     */
    const NO_WORKSPACE_MOVE = Symbol('no-workspace-move')
    function computeWorkspaceReorderAnchor(workspaceItems, parentKeyById, sourceWsId, targetWsId, after) {
      if (!sourceWsId || !targetWsId || sourceWsId === targetWsId) return NO_WORKSPACE_MOVE
      const owner = parentKeyById.get(sourceWsId)
      if (parentKeyById.get(targetWsId) !== owner) return NO_WORKSPACE_MOVE
      const siblings = workspaceItems.filter(w => parentKeyById.get(w.workspaceId) === owner)
      const rowIndex = siblings.findIndex(w => w.workspaceId === targetWsId)
      if (rowIndex < 0) return NO_WORKSPACE_MOVE
      const anchor = after ? siblings[rowIndex + 1]?.workspaceId : targetWsId
      const sourceIndex = siblings.findIndex(w => w.workspaceId === sourceWsId)
      const anchorIndex = anchor === undefined ? siblings.length : siblings.findIndex(w => w.workspaceId === anchor)
      if (sourceIndex !== -1 && (anchorIndex === sourceIndex || anchorIndex === sourceIndex + 1)) return NO_WORKSPACE_MOVE
      if (anchor !== undefined) return anchor
      const lastSiblingId = siblings[siblings.length - 1].workspaceId
      const rest = workspaceItems.map(w => w.workspaceId).filter(id => id !== sourceWsId)
      const pos = rest.indexOf(lastSiblingId)
      return pos >= 0 ? rest[pos + 1] : undefined
    }

    async function reorderWorkspaceBefore(workspacesService, sourceWsId, beforeWorkspaceId) {
      if (!workspacesService || sourceWsId === beforeWorkspaceId) return
      if (typeof workspacesService.insertBefore !== 'function') {
        throw new Error('workspace insertBefore service unavailable')
      }
      await workspacesService.insertBefore(sourceWsId, beforeWorkspaceId)
    }



    /** Visual tone of a notice kind. */
    function toneOf(kind) {
      return kind === 'needsHuman' ? 'needs' : kind === 'completed' ? 'done' : 'failed'
    }

    /** Localized heading key of a notice kind. */
    function headingKeyOf(kind) {
      if (kind === 'needsHuman') return 'reminder.needs'
      if (kind === 'completed') return 'reminder.done'
      if (kind === 'truncated') return 'reminder.truncated'
      return 'reminder.failed'
    }

    /**
     * Corner reminders driven by the Host notice feed. Each card expires on
     * its own deadline; the live region stays mounted so assistive technology
     * announces the first card. A connected page owns the chime; the Host
     * silences its Windows toast while this page is polling.
     */
    function ReminderOverlay(props) {
      const { bridge, openSession, t } = props
      const host = useBridge(bridge)
      const [cards, setCards] = useState([])
      const seen = useRef({ bootId: null, seq: 0 })
      useEffect(() => {
        const state = host.state
        if (state === null || state === undefined) return
        const bootId = state.bootId ?? ''
        if (seen.current.bootId !== bootId) {
          // First connection or a Host restart: adopt the current tail as the
          // baseline so old notices are never replayed as fresh reminders.
          seen.current = { bootId, seq: typeof state.noticeSeq === 'number' ? state.noticeSeq : 0 }
          setCards(current => (current.length === 0 ? current : []))
          return
        }
        const last = seen.current.seq
        const newest = Array.isArray(state.notices) ? state.notices : []
        const fresh = newest
          .filter(notice => typeof notice?.seq === 'number' && notice.seq > last)
          .sort((left, right) => left.seq - right.seq)
        if (fresh.length === 0) {
          if (typeof state.noticeSeq === 'number' && state.noticeSeq > seen.current.seq) seen.current.seq = state.noticeSeq
          return
        }
        seen.current.seq = Math.max(last, ...fresh.map(notice => notice.seq))
        const raised = fresh.map(notice => ({
          id: `notice-${bootId}-${String(notice.seq)}`,
          kind: notice.kind,
          sessionId: notice.sessionId,
          title: notice.title || notice.sessionId,
          project: notice.project || '',
          detail: notice.detail || '',
          expiresAt: Date.now() + REMIND_MS,
        }))
        const settings = state.settings ?? {}
        if (settings.inAppNotification === false) {
          setCards(current => (current.length === 0 ? current : []))
          return
        }
        setCards(current => [...raised, ...current].slice(0, REMIND_MAX))
        if (settings.sound !== false && chimeReady()) {
          const primary = raised.some(card => card.kind === 'needsHuman') ? 'needs'
            : raised.some(card => card.kind === 'failed') ? 'failed'
              : raised.some(card => card.kind === 'truncated') ? 'truncated' : 'completed'
          playChime(primary)
        }
      }, [host, t])

      const hasCards = cards.length > 0
      useEffect(() => {
        if (!hasCards) return undefined
        const timer = setInterval(() => {
          const at = Date.now()
          setCards(current => {
            const kept = current.filter(card => card.expiresAt > at)
            return kept.length === current.length ? current : kept
          })
        }, 500)
        return () => { clearInterval(timer) }
      }, [hasCards])

      const dismiss = (id) => { setCards(current => current.filter(card => card.id !== id)) }
      return h('div', { className: 'sb-overlay', role: 'status', 'aria-live': 'polite' },
        hasCards ? h('style', null, STYLE) : null,
        hasCards
          ? cards.map(card => h('div', { key: card.id, className: 'sb-card' },
            h('span', { className: `sb-cardmark sb-dot ${toneOf(card.kind)}`, 'aria-hidden': true }),
            h('div', { className: 'sb-cardbody' },
              h('div', { className: `sb-cardkind ${toneOf(card.kind)}` }, t(headingKeyOf(card.kind))),
              card.project === '' ? null : h('div', { className: 'sb-cardproject' }, card.project),
              h('div', { className: 'sb-cardtitle' }, card.title),
              card.detail === '' ? null : h('div', { className: 'sb-carddetail' }, card.detail),
              h('div', { className: 'sb-cardacts' },
                h('button', {
                  type: 'button',
                  className: 'sb-cardbtn',
                  onClick: () => { openSession(card.sessionId); dismiss(card.id) },
                }, t('reminder.open')),
                h('button', {
                  type: 'button',
                  className: 'sb-cardbtn',
                  onClick: () => { dismiss(card.id) },
                }, t('reminder.dismiss')))),
            h('button', {
              type: 'button',
              className: 'sb-cardclose',
              'aria-label': t('reminder.dismiss'),
              onClick: () => { dismiss(card.id) },
            }, '×')))
          : null)
    }

    // ================================================== sidebar takeover
    //
    // Shadow `sidebar.workspaces` (kind: single, native priority 0) with our
    // board-enhanced browser at priority -10 while `takeoverWorkspace` is on.
    // Never disable `ui-workspace`: it owns `ctx.uiWorkspace`, `useWorkspaces`,
    // global overlays (session rename / archive confirm), and workspace toasts.

    const WORKSPACE_VIEW_STORAGE_KEY = 'dsh.workspace.view.v5'
    const FLAT_ACCOUNT_KEY = '__flat_session_order__'
    const UNGROUPED_KEY = ''
    const SESSION_DRAG_MIME = 'application/x-dsh-session'
    const WORKSPACE_DRAG_MIME = 'application/x-dsh-workspace'
    const WATERMARK_BASE = 5
    const WATERMARK_AUTO_MAX = 50
    const SEARCH_LIMIT = 20
    const SEARCH_DEBOUNCE_MS = 250
    const EXPAND_SLIDE_MS = 300
    const SW_SHORTCUT_COMMANDS = Object.freeze({
      search: 'session.search',
      add: 'workspace.add',
    })

    const SIDEBAR_STYLE = `
.sbws-root { position: relative; display: flex; flex-direction: column; box-sizing: border-box; width: 100%; color: var(--dsw-alias-label-primary); }
.sbws-root.sbws-rail { flex: 1 1 auto; min-height: 0; align-items: center; padding-top: 2px; gap: 4px; }
.sbws-root.sbws-wide { flex: none; max-height: 100cqh; min-height: 0; }
.sbws-root.sbws-searching { height: 100cqh; max-height: 100cqh; }
.sbws-iconbtn { flex: 0 0 auto; appearance: none; border: 0; background: transparent; color: var(--dsw-alias-label-secondary); width: 28px; height: 28px; border-radius: 6px; display: inline-flex; align-items: center; justify-content: center; padding: 0; cursor: pointer; position: relative; }
.sbws-iconbtn:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.sbws-iconbtn[aria-expanded="true"], .sbws-iconbtn.sbws-on { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.sbws-iconbtn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -2px; }
.sbws-iconbtn:disabled { opacity: .5; cursor: default; }
.sbws-railbtn { width: 36px; height: 36px; border-radius: 8px; }
.sbws-head { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 4px; height: 36px; padding-left: 12px; box-sizing: border-box; color: var(--dsw-alias-label-secondary); }
.sbws-titlewrap { display: flex; align-items: center; gap: 6px; min-width: 0; flex: 1 1 auto; }
.sbws-title { margin: 0; font-size: 13px; line-height: 18px; font-weight: 500; color: var(--dsw-alias-label-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sbws-headactions { display: flex; align-items: center; gap: 2px; flex: none; }
.sbws-headwarn { display: inline-flex; align-items: center; justify-content: center; min-width: 16px; height: 16px; padding: 0 4px; border-radius: 999px; corner-shape: round; font-size: 10px; font-weight: 600; line-height: 16px; color: var(--dsw-alias-state-warn-primary); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 13%, transparent); cursor: pointer; border: 0; flex: none; font-variant-numeric: tabular-nums; }
.sbws-headwarn.sbws-err { color: var(--dsw-alias-state-error-primary); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 13%, transparent); }
.sbws-headwarn:hover { filter: brightness(1.12); }
.sbws-chips { flex: none; display: flex; flex-wrap: nowrap; align-items: center; justify-content: space-between; gap: 4px; padding: 2px 12px 6px 12px; box-sizing: border-box; overflow: hidden; }
.sbws-chip { flex: 1 1 0; min-width: 0; appearance: none; border: 1px solid transparent; background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 11px; line-height: 16px; padding: 3px 4px; border-radius: 999px; corner-shape: round; cursor: pointer; white-space: nowrap; display: inline-flex; align-items: center; justify-content: center; gap: 3px; font-variant-numeric: tabular-nums; }
.sbws-chip:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.sbws-chip.sbws-on { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-border-l1); font-weight: 500; }
.sbws-chip .sbws-chip-num { font-size: 10px; color: var(--dsw-alias-label-secondary); opacity: .85; }
.sbws-chip .sbws-chip-ico { flex: 0 0 auto; width: 14px; height: 14px; display: inline-flex; align-items: center; justify-content: center; }
.sbws-chip.sbws-chip-running.sbws-on .sbws-chip-ico { color: var(--dsw-alias-brand-primary); }
.sbws-chip.sbws-chip-running:not(.sbws-on) .sbws-chip-ico { color: var(--dsw-alias-brand-primary); }
.sbws-chip.sbws-chip-needs:not(.sbws-on) .sbws-chip-ico { color: var(--dsw-alias-state-warn-primary); }
.sbws-chip.sbws-chip-failed:not(.sbws-on) .sbws-chip-ico { color: var(--dsw-alias-state-error-primary); }
.sbws-chip.sbws-on .sbws-chip-num { color: inherit; opacity: 1; }
.sbws-chip.sbws-chip-needs.sbws-on { color: var(--dsw-alias-state-warn-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 30%, transparent); }
.sbws-chip.sbws-chip-needs.sbws-on .sbws-chip-num { color: inherit; }
.sbws-chip.sbws-chip-failed.sbws-on { color: var(--dsw-alias-state-error-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 30%, transparent); }
.sbws-chip.sbws-chip-failed.sbws-on .sbws-chip-num { color: inherit; }
.sbws-chip:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.sbws-chipline { width: 1px; height: 14px; background: var(--dsw-alias-border-l1); flex: none; margin: 0 1px; }
.sbws-searchbar { flex: none; display: flex; align-items: center; gap: 6px; height: 36px; padding: 2px 8px 4px 12px; box-sizing: border-box; margin-bottom: 2px; }
.sbws-searchbox { flex: 1 1 auto; min-width: 0; display: flex; align-items: center; gap: 6px; height: 30px; padding: 0 8px; border-radius: 8px; background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l1); color: var(--dsw-alias-label-secondary); box-sizing: border-box; }
.sbws-searchbox:focus-within { border-color: var(--dsw-alias-border-l2); color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-2); }
.sbws-searchinput { flex: 1 1 auto; min-width: 0; appearance: none; border: 0; outline: none; background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; line-height: 18px; padding: 0; }
.sbws-searchinput::placeholder { color: var(--dsw-alias-label-secondary); }
.sbws-searchclear { appearance: none; border: 0; background: transparent; color: var(--dsw-alias-label-secondary); padding: 2px; margin-right: -3px; border-radius: 4px; display: inline-flex; cursor: pointer; }
.sbws-searchclear:hover { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-2); }
.sbws-listarea { display: block; margin-left: -4px; margin-right: calc(2px - var(--dsh-sidebar-inline-padding, 8px)); padding-left: 4px; padding-right: calc(var(--dsh-sidebar-inline-padding, 8px) - var(--dsh-scrollbar-width, 6px) - 2px); overflow-x: hidden; overflow-y: auto; scrollbar-gutter: stable; flex: 1 1 auto; min-height: 0; padding-bottom: 14px; }
@container scroll-state(scrollable: bottom) { .sbws-listarea { overflow-y: hidden; } }
.sbws-group { display: flex; flex-direction: column; margin-bottom: 4px; }
.sbws-grouphead { display: flex; align-items: center; min-height: 32px; border-radius: 6px; position: relative; padding-right: 4px; box-sizing: border-box; }
.sbws-grouphead:hover { background: var(--dsw-alias-bg-layer-1); }
.sbws-grouphead.sbws-drop-before { box-shadow: 0 -2px 0 var(--dsw-alias-brand-primary); }
.sbws-grouphead.sbws-drop-after { box-shadow: 0 2px 0 var(--dsw-alias-brand-primary); }
.sbws-grouphead.sbws-contains { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 6%, transparent); }
.sbws-gtoggle { flex: 1 1 auto; min-width: 0; appearance: none; background: transparent; border: 0; color: inherit; font: inherit; display: flex; align-items: center; gap: 6px; height: 32px; padding: 0 2px 0 6px; cursor: pointer; text-align: left; border-radius: 6px; }
.sbws-leadslot { position: relative; flex: 0 0 16px; width: 16px; height: 20px; display: inline-flex; align-items: center; justify-content: center; color: var(--dsw-alias-label-tertiary); }
.sbws-leadslot .sbws-ficon { color: inherit; }
.sbws-leadslot .sbws-ficon.sbws-active { color: var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)); }
.sbws-chevron-overlay { position: absolute; inset: 0; display: none; align-items: center; justify-content: center; color: var(--dsw-alias-label-secondary); }
.sbws-grouphead:hover .sbws-chevron-overlay, .sbws-grouphead:focus-within .sbws-chevron-overlay { display: inline-flex; }
.sbws-grouphead:hover .sbws-chevron-overlay + * { display: none; }
.sbws-leadslot:has(.sbws-chevron-overlay):hover .sbws-ficon, .sbws-grouphead:hover .sbws-leadslot .sbws-ficon { visibility: hidden; }
.sbws-grouphead:hover .sbws-leadslot .sbws-chevron-overlay { display: inline-flex; }
.sbws-grouphead .sbws-chevron-overlay .sbws-caret { transition: transform .15s var(--ds-ease-in-out, ease); }
.sbws-glabel { font-size: 14px; line-height: 20px; font-weight: 400; }
.sbws-board-grouphead { min-height: 32px; height: 32px; border: 0; padding-top: 0; padding-bottom: 0; align-items: center; border-radius: var(--dsw-radius-md, 6px); cursor: default; background: transparent; box-sizing: border-box; }
.sbws-board-grouphead:hover { background: var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-1)); }
.sbws-board-grouphead .sb-groupname { font-size: 14px; line-height: 20px; font-weight: 400; letter-spacing: normal; color: var(--dsw-alias-label-primary); margin: 0; }
.sbws-board-grouphead .sb-groupcount { font-size: 11px; color: var(--dsw-alias-label-tertiary); margin-left: 4px; }
.sbws-board-grouphead .sb-grouptoggle { height: 32px; padding: 0 4px 0 0; gap: 6px; flex: 1 1 auto; min-width: 0; }
.sbws-board-grouphead .sb-grouptoggle:hover { background: transparent; }
.sbws-board-grouphead .sb-grouphead-left { flex: 1 1 auto; min-width: 0; gap: 0; }
.sbws-board-grouphead .sb-groupacts { flex: 0 0 auto; display: flex; visibility: hidden; }
.sbws-board-grouphead:hover .sb-groupacts, .sbws-board-grouphead:focus-within .sb-groupacts { visibility: visible; }
@media (hover: none) { .sbws-board-grouphead .sb-groupacts { visibility: visible; } }
.sbws-gtoggle:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -2px; }
.sbws-caret { flex: 0 0 auto; width: 12px; height: 12px; display: inline-flex; color: var(--dsw-alias-label-secondary); transition: transform 120ms ease; }
.sbws-caret.sbws-open { transform: rotate(90deg); }
.sbws-ficon { flex: 0 0 auto; width: 16px; height: 16px; display: inline-flex; align-items: center; justify-content: center; color: var(--dsw-alias-label-secondary); }
.sbws-ficon.sbws-active { color: var(--dsw-alias-brand-primary); }
.sbws-glabel { flex: 1 1 auto; min-width: 0; font-size: 12px; font-weight: 500; color: var(--dsw-alias-label-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sbws-glabel-plain { font-weight: 500; color: var(--dsw-alias-label-secondary); }
.sbws-ghacts { flex: 0 0 auto; display: flex; align-items: center; gap: 0; opacity: 0; pointer-events: none; }
.sbws-grouphead:hover .sbws-ghacts, .sbws-grouphead:focus-within .sbws-ghacts, .sbws-ghacts.sbws-open { opacity: 1; pointer-events: auto; }
.sbws-grouphead:hover .sbws-gtime, .sbws-grouphead:focus-within .sbws-gtime, .sbws-grouphead:has(.sbws-ghacts.sbws-open) .sbws-gtime { display: none; }
.sbws-gtime { font-size: 11px; color: var(--dsw-alias-label-secondary); margin-right: 2px; font-variant-numeric: tabular-nums; }
.sbws-gbadge { flex: none; font-size: 10px; line-height: 14px; padding: 0 4px; border-radius: 4px; color: var(--dsw-alias-state-warn-primary); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, transparent); font-variant-numeric: tabular-nums; }
.sbws-gbody { display: flex; flex-direction: column; gap: 2px; }
.sbws-flatbody { display: flex; flex-direction: column; gap: 2px; }
.sbws-morebtn { appearance: none; background: transparent; border: 0; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 11px; line-height: 16px; text-align: left; padding: 5px 8px 4px 26px; cursor: pointer; border-radius: 6px; }
.sbws-morebtn:hover { background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); }
.sbws-morebtn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -2px; }
@media (prefers-reduced-motion: reduce) { .sbws-caret { transition: none; } }

/* Session rows: 32px single-line geometry matching the shipped sidebar. */
.sbws-row { position: relative; display: flex; align-items: center; height: 32px; padding: 0 4px 0 var(--sbws-indent, 8px); border-radius: 6px; box-sizing: border-box; gap: 6px; border: 1px solid transparent; --dsh-sidebar-row-padding: 8px; }
.sbws-row:hover { background: var(--dsw-alias-bg-layer-1); }
.sbws-row.sbws-selected { background: var(--dsw-alias-bg-layer-2); }
.sbws-row.sbws-needs { background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 8%, transparent); }
.sbws-row.sbws-needs:hover { background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 13%, transparent); }
.sbws-row.sbws-selected.sbws-needs { box-shadow: inset 2px 0 0 var(--dsw-alias-state-warn-primary); }
.sbws-row.sbws-archived { opacity: .56; }
.sbws-row.sbws-drop-before { box-shadow: 0 -2px 0 var(--dsw-alias-brand-primary); }
.sbws-row.sbws-drop-after { box-shadow: 0 2px 0 var(--dsw-alias-brand-primary); }
.sbws-rowmenu-open { background: var(--dsw-alias-bg-layer-2); }
.sbws-lead { flex: 0 0 auto; width: 16px; height: 16px; display: inline-flex; align-items: center; justify-content: center; position: relative; z-index: 1; }
.sbws-mainbtn { position: relative; flex: 1 1 auto; min-width: 0; height: 100%; appearance: none; border: 0; background: transparent; padding: 0; margin: 0; font: inherit; text-align: left; color: inherit; cursor: pointer; display: flex; align-items: center; gap: 6px; min-width: 0; }
.sbws-mainbtn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -3px; border-radius: 4px; }
.sbws-titlebox { flex: 1 1 auto; min-width: 0; overflow: hidden; display: flex; align-items: center; }
.sbws-titlebox .sbws-title-text { font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.sbws-row.sbws-archived .sbws-titlebox .sbws-title-text { color: var(--dsw-alias-label-secondary); }
.sbws-row.sbws-unread .sbws-title-text { font-weight: 600; }
.sbws-trailing { flex: 0 0 auto; display: flex; align-items: center; gap: 3px; position: relative; z-index: 1; color: var(--dsw-alias-label-secondary); }
.sbws-time { font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; white-space: nowrap; margin-right: 1px; }
.sbws-time.sbws-warn { color: var(--dsw-alias-state-warn-primary); font-weight: 500; }
.sbws-time.sbws-err { color: var(--dsw-alias-state-error-primary); font-weight: 500; }
.sbws-submark { display: inline-flex; color: var(--dsw-alias-brand-primary); }
.sbws-pin { display: inline-flex; color: var(--dsw-alias-label-secondary); }
.sbws-acts { display: none; align-items: center; gap: 0; }
.sbws-row:hover .sbws-acts, .sbws-row:focus-within .sbws-acts, .sbws-row.sbws-menuopen .sbws-acts { display: flex; }
.sbws-row:hover .sbws-trailing-rest, .sbws-row:focus-within .sbws-trailing-rest, .sbws-row.sbws-menuopen .sbws-trailing-rest { display: none; }
.sbws-trailing-rest { display: flex; align-items: center; gap: 4px; }
@media (hover: none) { .sbws-acts { display: flex; } }
.sbws-unarchive { appearance: none; display: inline-flex; align-items: center; gap: 3px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 5px; background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 10px; padding: 1px 5px; cursor: pointer; }
.sbws-unarchive:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.sbws-unarchive:disabled { opacity: .5; cursor: default; }
.sbws-meta-sub { font-size: 11px; color: var(--dsw-alias-label-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-top: 2px; }
.sbws-srchtitle { display: flex; align-items: center; gap: 6px; }
.sbws-srchws { font-size: 11px; color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-layer-2); border-radius: 4px; padding: 0 4px; max-width: 44%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: none; }
.sbws-srchsnippet { font-size: 11px; color: var(--dsw-alias-label-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; width: 100%; }
.sbws-srchwrap { display: flex; flex-direction: column; gap: 2px; }
.sbws-srchhead { display: flex; align-items: center; justify-content: space-between; padding: 4px 12px; font-size: 11px; color: var(--dsw-alias-label-secondary); }

/* Hover card content */
.sbws-hcard { display: flex; flex-direction: column; gap: 5px; font-size: 12px; line-height: 17px; min-width: 180px; max-width: 300px; color: var(--dsw-alias-label-primary); }
.sbws-hcard-title { font-weight: 600; font-size: 12px; line-height: 17px; word-break: break-word; }
.sbws-hcard-path { font-size: 11px; color: var(--dsw-alias-label-secondary); word-break: break-all; }
.sbws-hcard-time { font-size: 11px; color: var(--dsw-alias-label-secondary); }
.sbws-hcard-status { font-size: 11px; color: var(--dsw-alias-label-secondary); }
.sbws-hcard-status.warn { color: var(--dsw-alias-state-warn-primary); }
.sbws-hcard-status.err { color: var(--dsw-alias-state-error-primary); }

/* Menus & dialogs */
.sbws-menuanchor { display: contents; }
.sbws-menu-label { font-size: 11px; font-weight: 600; color: var(--dsw-alias-label-secondary); padding: 5px 8px 3px; }
.sbws-field { display: flex; flex-direction: column; gap: 6px; font-size: 12px; color: var(--dsw-alias-label-primary); }
.sbws-input { box-sizing: border-box; width: 100%; height: 34px; border-radius: 8px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font: inherit; font-size: 14px; padding: 0 10px; }
.sbws-input:focus { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 0; border-color: var(--dsw-alias-brand-primary); }
.sbws-errtext { color: var(--dsw-alias-state-error-primary); font-size: 12px; line-height: 18px; }
.sbws-muted { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }

.sbws-empty { padding: 32px 20px; text-align: center; display: flex; flex-direction: column; align-items: center; gap: 8px; color: var(--dsw-alias-label-secondary); }
.sbws-empty-icon { color: var(--dsw-alias-label-secondary); opacity: .65; display: inline-flex; }
.sbws-empty h3 { margin: 0; font-size: 13px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.sbws-empty p { margin: 0; font-size: 12px; line-height: 18px; }
.sbws-skeleton { padding: 8px 12px; display: flex; flex-direction: column; gap: 8px; }
.sbws-skel-row { height: 26px; border-radius: 6px; background: var(--dsw-alias-bg-layer-2); opacity: .45; }
.sbws-inline-error { margin: 4px 12px; font-size: 11px; color: var(--dsw-alias-state-error-primary); line-height: 16px; }
`

    function normalizeSwPath(path) {
      return String(path ?? '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
    }

    function basenameSw(path) {
      const normalized = String(path ?? '').replace(/\\/g, '/').replace(/\/+$/, '')
      const idx = normalized.lastIndexOf('/')
      return idx < 0 ? normalized : normalized.slice(idx + 1)
    }

    function abbreviateHome(path, home) {
      if (typeof path !== 'string' || path === '') return ''
      if (typeof home === 'string' && home !== '') {
        const p = path.replace(/\\/g, '/')
        const h = home.replace(/\\/g, '/').replace(/\/+$/, '')
        if (p === h) return '~'
        if (p.toLowerCase().startsWith(`${h.toLowerCase()}/`)) return `~${p.slice(h.length)}`
      }
      return path
    }

    function foldSearchText(value) {
      return String(value ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[\uFF01-\uFF5E]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    }

    /** Word-start fuzzy subsequence match (returns true/false). */
    function fuzzyWordStart(haystack, needle) {
      if (needle === '') return true
      const tokens = haystack.split(/[\s\-_./\\()[\]]+/).filter(Boolean)
      let ti = 0
      for (let i = 0; i < tokens.length && ti < needle.length; i += 1) {
        if (tokens[i][0] === needle[ti]) {
          let k = 1
          for (let j = 1; j < tokens[i].length && k < needle.length; j += 1) {
            if (tokens[i][j] === needle[k]) k += 1
          }
          if (k === needle.length) return true
          // Also allow consuming the rest of this token and continuing on later tokens.
          let pos = i
          let rem = k
          for (let rest = i + 1; rest < tokens.length && rem < needle.length; rest += 1) {
            if (tokens[rest].startsWith(needle[rem])) { rem += needle[rem].length; pos = rest }
          }
          if (rem === needle.length && pos < tokens.length) return true
        }
      }
      // Simple in-order subsequence fallback across the whole string.
      let from = 0
      for (const ch of needle) {
        const found = haystack.indexOf(ch, from)
        if (found < 0) return false
        from = found + 1
      }
      return true
    }

    function defaultSwPrefs() {
      return {
        groupBy: 'workspace',
        orderBy: 'updated',
        groupExpansion: {},
        sessionOrderByAccount: {},
        archivedFilter: 'default',
      }
    }

    function sanitizeSwPrefs(raw) {
      const base = defaultSwPrefs()
      if (raw === null || typeof raw !== 'object') return base
      return {
        groupBy: raw.groupBy === 'workspace-tree' || raw.groupBy === 'flat' ? raw.groupBy : 'workspace',
        orderBy: raw.orderBy === 'manual' ? 'manual' : 'updated',
        groupExpansion: raw.groupExpansion && typeof raw.groupExpansion === 'object' && !Array.isArray(raw.groupExpansion)
          ? { ...raw.groupExpansion } : {},
        sessionOrderByAccount: raw.sessionOrderByAccount && typeof raw.sessionOrderByAccount === 'object'
          && !Array.isArray(raw.sessionOrderByAccount)
          ? Object.fromEntries(Object.entries(raw.sessionOrderByAccount)
            .filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, [...v]]))
          : {},
        archivedFilter: raw.archivedFilter === 'show' || raw.archivedFilter === 'only' ? raw.archivedFilter : 'default',
      }
    }

    function readSwViewPrefs() {
      try {
        if (typeof localStorage === 'undefined') return defaultSwPrefs()
        const text = localStorage.getItem(WORKSPACE_VIEW_STORAGE_KEY)
        if (!text) return defaultSwPrefs()
        const parsed = JSON.parse(text)
        return sanitizeSwPrefs(parsed?.state ?? parsed)
      } catch {
        return defaultSwPrefs()
      }
    }

    function writeSwViewPrefs(prefs) {
      try {
        if (typeof localStorage === 'undefined') return
        // Store both top-level and state-shaped keys so whichever shape the
        // native store's engine reads, the shared localStorage key stays valid.
        const currentRaw = localStorage.getItem(WORKSPACE_VIEW_STORAGE_KEY)
        let wrapper = null
        try { wrapper = currentRaw ? JSON.parse(currentRaw) : null } catch { wrapper = null }
        if (wrapper !== null && typeof wrapper === 'object' && 'state' in wrapper) {
          localStorage.setItem(WORKSPACE_VIEW_STORAGE_KEY, JSON.stringify({ ...wrapper, state: sanitizeSwPrefs(prefs) }))
        } else {
          localStorage.setItem(WORKSPACE_VIEW_STORAGE_KEY, JSON.stringify(sanitizeSwPrefs(prefs)))
        }
      } catch { /* storage full or unavailable: view state stays in memory */ }
    }

    function swCurrentRowSessionId(list) {
      const values = Object.values(list?.byId ?? {})
      let session = values.find(row => (row?.retainedBy?.mainView ?? 0) > 0)
      const seen = new Set()
      while ((session?.origin === 'subagent' || session?.origin === 'side')
        && session.parentId !== undefined && !seen.has(session.id)) {
        seen.add(session.id)
        const parent = list?.byId?.[session.parentId]
        if (parent === undefined) break
        session = parent
      }
      return session?.id
    }

    function swSessionVisible(session, currentId, archived, archivedFilter) {
      if (session === undefined) return false
      if (session.origin === 'subagent' || session.origin === 'side') return false
      if (session.blank && session.id !== currentId) return false
      if (archivedFilter === 'only') return archived.has(session.id)
      if (archivedFilter === 'show') return true
      return !archived.has(session.id)
    }

    function swOrderByRecency(ids, byId) {
      return ids
        .filter(id => byId?.[id] !== undefined)
        .map(id => ({ id, rank: byId[id].updatedAt ?? 0 }))
        .sort((a, b) => (a.rank !== b.rank ? b.rank - a.rank : (a.id < b.id ? -1 : 1)))
        .map(entry => entry.id)
    }

    function swReconcileManualOrder(memberIds, savedOrder, byId, pinned, archived) {
      const members = new Set(memberIds)
      const included = new Set()
      const ordered = []
      for (const id of savedOrder ?? []) {
        if (!members.has(id) || included.has(id)) continue
        ordered.push(id)
        included.add(id)
      }
      const pins = []
      for (const id of pinned) {
        if (!members.has(id) || included.has(id) || archived.has(id) || byId[id] === undefined) continue
        pins.push(id)
        included.add(id)
      }
      const ordinary = []
      const archives = []
      for (const id of swOrderByRecency(memberIds.filter(id => !included.has(id)), byId)) {
        if (archived.has(id)) archives.push(id)
        else ordinary.push(id)
      }
      return [...pins, ...ordered, ...ordinary, ...archives]
    }

    function swAccountOrder(accountKey, memberIds, prefs, byId, pinned, archived, currentBlank) {
      const saved = prefs.sessionOrderByAccount?.[accountKey]
      const base = prefs.orderBy === 'manual'
        ? swReconcileManualOrder(memberIds, saved, byId, pinned, archived)
        : swOrderByRecency(memberIds, byId)
      if (currentBlank !== undefined && memberIds.includes(currentBlank)) {
        return [currentBlank, ...base.filter(id => id !== currentBlank)]
      }
      return base
    }

    /**
     * Manual-order parity with native: persist the current blank session at the
     * front of its account orders so it stays first after its first prompt turns
     * it into a non-blank session (and when switching back to native sidebar).
     */
    function swBlankOrderUpdates(prefs, groups, currentBlank) {
      if (prefs?.orderBy !== 'manual' || currentBlank === undefined) return {}
      const changed = {}
      const visit = (gs) => {
        for (const g of gs ?? []) {
          const ids = (g.members || []).map(r => r.id)
          if (ids[0] === currentBlank) {
            const saved = prefs.sessionOrderByAccount?.[g.key] ?? []
            if (saved[0] !== currentBlank) {
              changed[g.key] = [currentBlank, ...saved.filter(id => id !== currentBlank)]
            }
          }
          visit(g.nestedChildren)
        }
      }
      visit(groups)
      return changed
    }

    function swSectionMembers(members, pinnedSet, archivedSet) {
      const placeholders = []
      const leading = []
      const rest = []
      for (const s of members) {
        if (s.blank) placeholders.push(s)
        else if (!archivedSet.has(s.id) && pinnedSet.has(s.id)) leading.push(s)
        else rest.push(s)
      }
      return [...placeholders, ...leading, ...rest]
    }

    /**
     * Native expansion default: explicit groupExpansion wins; otherwise groups that
     * are ancestors of another Workspace (in workspace-tree mode) and the group
     * holding the current Session start expanded; leaves start collapsed.
     */
    function swDefaultExpanded(key, isAncestorKey, prefs, currentGroupKey) {
      if (prefs.groupExpansion?.[key] !== undefined) return prefs.groupExpansion[key] === true
      if (prefs.groupBy === 'workspace-tree' && isAncestorKey) return true
      if (currentGroupKey !== undefined && key === currentGroupKey) return true
      return false
    }

    function currentGroupKeyToOpen(currentKey, prefs, archivedFilter) {
      if (currentKey === undefined || archivedFilter === 'only') return undefined
      return prefs.groupExpansion?.[currentKey] === undefined ? currentKey : undefined
    }

    /** Nearest registered ancestor Workspace id of `path` (or undefined). */
    function swNearestParentWorkspace(path, workspaces, selfId) {
      const target = normalizeSwPath(path)
      if (target === '') return undefined
      let best = undefined
      let bestLen = -1
      for (const ws of workspaces) {
        if (ws.workspaceId === selfId) continue
        const p = normalizeSwPath(ws.path)
        if (p === '' || target === p || !target.startsWith(`${p}/`)) continue
        if (p.length > bestLen) { best = ws.workspaceId; bestLen = p.length }
      }
      return best
    }

    /** Required watermark: base 5 raised by attention-bearing Sessions within the top 50. */
    function swRequiredWatermark(members, currentId, statuses, tracked) {
      let index = 0
      let required = WATERMARK_BASE
      for (const summary of members) {
        if (summary.blank) continue
        index += 1
        if (index > WATERMARK_AUTO_MAX) break
        const status = statuses instanceof Map ? statuses.get(summary.id) : undefined
        const state = stateOf(status, tracked?.[summary.id])
        const runningChildren = (summary.runningSubagentCount ?? 0) > 0
        if (state === 'running' || state === 'needs' || status?.completionUnread === true
          || status?.completionFailed === true || runningChildren || summary.id === currentId) {
          required = index
        }
      }
      return required
    }

    /**
     * Pure sidebar browser derivation: native grouping/ordering/visibility
     * rules plus board status enrichment and status-filter projection.
     */
    function deriveSwGroups(input) {
      const {
        list, workspaces = [], statuses, tracked, prefs,
        filter = 'all', now = Date.now(), recentHours = DEFAULT_RECENT_HOURS,
        watermarks = {}, labels = {}, showArchivedFilterOverride,
      } = input
      const byId = list?.byId ?? {}
      const archivedSet = new Set(input.archivedSessionIds ?? [])
      const pinnedSet = new Set(input.pinnedSessionIds ?? [])
      const archivedFilter = showArchivedFilterOverride ?? prefs.archivedFilter ?? 'default'
      const currentId = swCurrentRowSessionId(list)
      const currentBlank = currentId !== undefined && byId[currentId]?.blank === true ? currentId : undefined
      const horizon = filter === 'recent' ? now - recentHours * 3_600_000 : null
      const summaryLabel = (s) => {
        if (s.blank) return labels.newSession || 'New session'
        return (typeof s.title === 'string' && s.title.trim() !== '' ? s.title.trim() : null)
          || (typeof s.displayTitle === 'string' && s.displayTitle.trim() !== '' ? s.displayTitle.trim() : null)
          || labels.untitled || 'Untitled'
      }

      const matchesFilter = (id) => {
        const s = byId[id]
        if (s === undefined) return false
        if (filter === 'all') return true
        if (filter === 'recent') return horizon !== null && (s.updatedAt ?? 0) >= horizon
        const status = statuses instanceof Map ? statuses.get(id) : undefined
        return stateOf(status, tracked?.[id]) === filter
      }

      const buildRow = (summary, groupKey) => {
        const id = summary.id
        const status = statuses instanceof Map ? statuses.get(id) : undefined
        const trackedRow = tracked?.[id]
        const state = stateOf(status, trackedRow)
        const pendingKind = status?.pendingInteraction?.kind
        const runningChildren = countRunningChildren(list, summary, statuses)
        return {
          id,
          title: summaryLabel(summary),
          blank: summary.blank === true,
          cwd: summary.cwd,
          groupKey,
          state,
          pendingKind,
          runningChildren,
          pinned: !archivedSet.has(id) && pinnedSet.has(id),
          archived: archivedSet.has(id),
          unread: status?.completionUnread === true || status?.completionFailed === true,
          failed: state === 'failed' || status?.completionFailed === true,
          truncated: trackedRow?.outcome === 'max-tokens',
          updatedAt: summary.updatedAt ?? 0,
          startedAt: typeof trackedRow?.startedAt === 'number' ? trackedRow.startedAt : null,
          finishedAt: typeof trackedRow?.finishedAt === 'number' ? trackedRow.finishedAt : null,
          promptedAt: summary.updatedAt ?? 0,
          canReorder: !summary.blank && !archivedSet.has(id),
        }
      }

      const currentOwningGroupKey = currentId === undefined
        ? undefined
        : (workspaces.find(w => (w.sessionIds ?? []).includes(currentId))?.workspaceId ?? UNGROUPED_KEY)
      const currentGroupExpansionDefault = { ...prefs, groupExpansion: { ...prefs.groupExpansion } }
      if (currentGroupKeyToOpen(currentOwningGroupKey, prefs, archivedFilter) !== undefined) {
        currentGroupExpansionDefault.groupExpansion[currentOwningGroupKey] = true
      }
      const decorateGroup = (group, extraAncestorKeys) => {
        const { key, workspaceId, path, createdAt, label, members, nestedChildren, isAncestorKey } = group
        const hasChildren = (nestedChildren ?? []).length > 0 || extraAncestorKeys === true
        const expanded = filter !== 'all'
          ? (prefs.groupExpansion?.[key] !== undefined ? prefs.groupExpansion[key] === true : true)
          : swDefaultExpanded(key, hasChildren, currentGroupExpansionDefault, currentOwningGroupKey)
        void isAncestorKey
        const nonBlankCount = members.filter(s => !s.blank).length
        const activeFilter = filter !== 'all'
        const filtered = members.filter(s => {
          if (activeFilter) return !s.blank && matchesFilter(s.id)
          return (s.blank && s.id === currentBlank) || matchesFilter(s.id)
        })
        const filteredNonBlank = filtered.filter(s => !s.blank).length
        const explicitWm = watermarks[key]
        const required = swRequiredWatermark(members, currentId, statuses, tracked)
        const watermark = workspaceId === undefined && prefs.groupBy === 'flat'
          ? Number.POSITIVE_INFINITY
          : Math.max(Number.isFinite(explicitWm) ? explicitWm : WATERMARK_BASE, required)
        const visible = []
        let count = 0
        for (const s of filtered) {
          if (s.blank) { visible.push(s); continue }
          count += 1
          if (count <= watermark) visible.push(s)
        }
        let needsCount = 0
        for (const s of members) {
          if (s.blank || archivedSet.has(s.id)) continue
          if (stateOf(statuses instanceof Map ? statuses.get(s.id) : undefined, tracked?.[s.id]) === 'needs') needsCount += 1
        }
        const subtreeContainsCurrent = (g) => g.members.some(s => s.id === currentId)
          || (g.nestedChildren ?? []).some(subtreeContainsCurrent)
        const visibleCount = Math.min(count, watermark)
        return {
          key,
          workspaceId,
          path,
          createdAt,
          label,
          expanded,
          sessionCount: nonBlankCount,
          filteredCount: filteredNonBlank,
          needsCount,
          containsCurrent: members.some(s => s.id === currentId),
          subtreeContainsCurrent: subtreeContainsCurrent(group),
          members: members.map(s => buildRow(s, key)),
          rows: visible.map(s => buildRow(s, key)),
          hiddenCount: Math.max(0, filteredNonBlank - visibleCount),
          watermarksExceeded: (watermarks[key] ?? WATERMARK_BASE) > WATERMARK_BASE,
          nestedChildren: (nestedChildren ?? []).map(decorateGroup),
        }
      }

      // During a non-'all' filter, prune empty groups so only groups holding matching
      // Sessions render. Parents with matching descendants open by default to reveal
      // them, but an explicit user toggle always wins for both parents and leaves.
      const pruneForFilter = (gs) => gs
        .map(g => {
          const children = pruneForFilter(g.nestedChildren || [])
          const hasExplicit = prefs.groupExpansion?.[g.key] !== undefined
          const expanded = filter !== 'all' && !hasExplicit && children.length > 0 ? true : g.expanded
          return { ...g, expanded: prefs.groupExpansion?.[g.key] !== undefined ? prefs.groupExpansion[g.key] === true : g.expanded, nestedChildren: children }
        })
        .filter(g => {
          if (filter === 'all') return true
          if (g.filteredCount > 0) return true
          const subtreeCount = (g.nestedChildren || []).reduce((acc, c) => acc + subtreeFilteredCount(c), 0)
          return subtreeCount > 0
        })
      const subtreeFilteredCount = (g) => (g.filteredCount || 0) + (g.nestedChildren || []).reduce((acc, c) => acc + subtreeFilteredCount(c), 0)

      if (prefs.groupBy === 'flat') {
        const memberIds = (list?.ids ?? []).filter(id => swSessionVisible(byId[id], currentId, archivedSet, archivedFilter))
        const orderedIds = swAccountOrder(FLAT_ACCOUNT_KEY, memberIds, prefs, byId, pinnedSet, archivedSet, currentBlank)
        const summaries = swSectionMembers(orderedIds.map(id => byId[id]), pinnedSet, archivedSet)
        const decorated = decorateGroup({
          key: FLAT_ACCOUNT_KEY, workspaceId: undefined, path: undefined, createdAt: undefined,
          label: labels.sessions || 'Sessions', members: summaries, nestedChildren: [],
        })
        return {
          groupBy: 'flat',
          groups: filter !== 'all' && decorated.filteredCount === 0 ? [] : [decorated],
          flatGroups: true,
          currentRowId: currentId,
        }
      }

      const accounted = new Set()
      const buckets = []
      for (const ws of workspaces) {
        const memberIds = []
        for (const id of ws.sessionIds ?? []) {
          const summary = byId[id]
          if (summary === undefined) continue
          accounted.add(id)
          if (!swSessionVisible(summary, currentId, archivedSet, archivedFilter)) continue
          memberIds.push(id)
        }
        const orderedIds = swAccountOrder(ws.workspaceId, memberIds, prefs, byId, pinnedSet, archivedSet, currentBlank)
        const summaries = swSectionMembers(orderedIds.map(id => byId[id]).filter(Boolean), pinnedSet, archivedSet)
        buckets.push({
          key: ws.workspaceId,
          workspaceId: ws.workspaceId,
          path: ws.path,
          createdAt: Number.isFinite(Date.parse(ws.createdAt)) ? Date.parse(ws.createdAt) : undefined,
          label: (typeof ws.title === 'string' && ws.title.trim() !== '') ? ws.title : basenameSw(ws.path),
          parentId: prefs.groupBy === 'workspace-tree' ? swNearestParentWorkspace(ws.path, workspaces, ws.workspaceId) : undefined,
          parentKey: prefs.groupBy === 'workspace-tree' ? swNearestParentWorkspace(ws.path, workspaces, ws.workspaceId) : undefined,
          members: summaries,
        })
      }
      // Drop buckets with no visible Sessions in archived-only mode.
      const filteredBuckets = buckets.filter(b => !(archivedFilter === 'only' && b.members.length === 0))
      const stray = (list?.ids ?? [])
        .filter(id => !accounted.has(id) && swSessionVisible(byId[id], currentId, archivedSet, archivedFilter))
      if (stray.length > 0) {
        const orderedIds = swAccountOrder(UNGROUPED_KEY, stray, prefs, byId, pinnedSet, archivedSet, currentBlank)
        const summaries = swSectionMembers(orderedIds.map(id => byId[id]), pinnedSet, archivedSet)
        filteredBuckets.push({
          key: UNGROUPED_KEY, workspaceId: undefined, path: undefined, createdAt: undefined,
          label: labels.ungrouped || 'Ungrouped', parentId: undefined, members: summaries,
        })
      }

      let roots = filteredBuckets
      if (prefs.groupBy === 'workspace-tree') {
        const keys = new Set(filteredBuckets.map(b => b.key))
        const fullParentByKey = new Map(filteredBuckets.map(b => [b.key, b.parentKey ?? undefined]))
        // Resolve nearest rendered ancestor when archived-only pruned an intermediate group.
        const effectiveParent = (b) => {
          let pid = b.parentKey !== undefined ? b.parentKey : b.parentId
          while (pid !== undefined && pid !== null && !keys.has(pid)) {
            const parentBucket = filteredBuckets.find(x => x.key === pid)
            pid = parentBucket?.parentKey ?? parentBucket?.parentId
          }
          return pid ?? undefined
        }
        const ancestorKeysSet = new Set()
        for (const b of filteredBuckets) {
          const p = effectiveParent(b)
          if (p !== undefined) ancestorKeysSet.add(p)
        }
        const byParent = new Map()
        for (const b of filteredBuckets) {
          const pid = effectiveParent(b)
          if (!byParent.has(pid)) byParent.set(pid, [])
          byParent.get(pid).push({ ...b, parentKey: pid })
        }
        const seenKeys = new Set()
        const buildTree = (parentKey) => {
          const out = []
          for (const b of byParent.get(parentKey) ?? []) {
            if (seenKeys.has(b.key)) continue
            seenKeys.add(b.key)
            out.push({ ...b, isAncestorKey: ancestorKeysSet.has(b.key), nestedChildren: buildTree(b.key) })
          }
          return out
        }
        const treeRoots = buildTree(undefined)
        // Cycle guard: attach any unvisited buckets at root.
        for (const b of filteredBuckets) {
          if (!seenKeys.has(b.key)) treeRoots.push({ ...b, isAncestorKey: ancestorKeysSet.has(b.key), nestedChildren: [] })
        }
        const filterTree = (nodes) => nodes
          .map(node => ({ ...node, nestedChildren: filterTree(node.nestedChildren) }))
          .filter(node => {
            if (archivedFilter !== 'only') return true
            const has = (g) => g.members.length > 0 || g.nestedChildren.some(has)
            return has(node)
          })
        roots = filterTree(treeRoots)
        return { groupBy: prefs.groupBy, groups: pruneForFilter(roots.map(decorateGroup)), flatGroups: false, currentRowId: currentId }
      }
      return { groupBy: prefs.groupBy, groups: pruneForFilter(roots.map(decorateGroup)), flatGroups: false, currentRowId: currentId }
    }

    function countRunningChildren(list, summary, statuses) {
      const catalog = list?.projectionsBySession?.[summary.id]?.values?.subagentCatalog
      if (!Array.isArray(catalog)) return 0
      let count = 0
      for (const child of catalog) {
        const running = statuses instanceof Map ? statuses.get(child.id)?.running : list?.byId?.[child.id]?.running
        if (running === true) count += 1
      }
      return count
    }

    /**
     * Pure metadata + optional remote snippet search over non-blank listed Sessions.
     */
    function deriveSwSearch(input) {
      const { list, workspaces = [], archivedSessionIds = [], prefs, query, remoteItems = [], limit = SEARCH_LIMIT } = input
      const byId = list?.byId ?? {}
      const archived = new Set(archivedSessionIds)
      const archivedFilter = prefs?.archivedFilter ?? 'default'
      const terms = foldSearchText(query).split(/\s+/).filter(Boolean)
      if (terms.length === 0) return { items: [], hasMore: false }
      const workspaceTitleBySession = new Map()
      for (const ws of workspaces) {
        for (const id of ws.sessionIds ?? []) {
          if (!workspaceTitleBySession.has(id)) workspaceTitleBySession.set(id, ws.title || basenameSw(ws.path))
        }
      }
      const remoteById = new Map()
      for (const item of remoteItems) {
        if (item && typeof item.sessionId === 'string') remoteById.set(item.sessionId, item.snippet ?? '')
      }
      const candidates = []
      for (const id of list?.ids ?? []) {
        const s = byId[id]
        if (s === undefined || s.blank || s.origin === 'subagent' || s.origin === 'side') continue
        if (archivedFilter === 'default' && archived.has(id)) continue
        if (archivedFilter === 'only' && !archived.has(id)) continue
        const title = s.title?.trim() || s.displayTitle?.trim() || ''
        const wsName = workspaceTitleBySession.get(id) || basenameSw(s.cwd) || ''
        const hayTitle = foldSearchText(title)
        const hayWs = foldSearchText(wsName)
        const hayPath = foldSearchText(s.cwd)
        const hayId = foldSearchText(id)
        const snippet = remoteById.get(id)
        let score = 0
        let allMatched = true
        for (const term of terms) {
          const inTitle = hayTitle.includes(term)
          const inWs = hayWs.includes(term) || hayPath.includes(term)
          const inId = hayId.includes(term)
          if (inTitle) {
            if (hayTitle.startsWith(term)) score = Math.max(score, 100)
            else score = Math.max(score, 80)
          } else if (fuzzyWordStart(hayTitle, term)) {
            score = Math.max(score, 60)
          } else if (inWs) {
            score = Math.max(score, 40)
          } else if (inId) {
            score = Math.max(score, 20)
          } else if (snippet !== undefined) {
            // Remote snippet already matched this term on the Host; keep only
            // when every query term matched somewhere on this Session.
            score = Math.max(score, 30)
          } else {
            allMatched = false
            break
          }
        }
        if (!allMatched) continue
        candidates.push({
          id, title: title || id, workspace: wsName, archived: archived.has(id),
          updatedAt: s.updatedAt ?? 0, score, snippet,
        })
      }
      candidates.sort((a, b) => b.score - a.score || b.updatedAt - a.updatedAt)
      return {
        items: candidates.slice(0, limit),
        hasMore: candidates.length > limit || input.remoteHasMore === true,
      }
    }

    const ComponentBase = React.Component || class {}
    /** Error boundary for one external slot entry. Local fallback only: never abdicates a global ledger entry. */
    class SlotEntryBoundary extends ComponentBase {
      constructor(props) {
        super(props)
        this.state = { failed: false }
      }
      static getDerivedStateFromError() {
        return { failed: true }
      }
      componentDidCatch(error) {
        try { console.warn('session-board: contained external slot entry error', error) } catch { /* noop */ }
        try { this.props.onError?.(error) } catch { /* reporting is best-effort */ }
      }
      render() {
        if (this.state.failed) return this.props.fallback ?? null
        return this.props.children
      }
    }

    function swHookName(name) {
      return `use${name ? name[0].toUpperCase() + name.slice(1) : ''}`
    }

    /**
     * Observe a host observable as a selector hook (mirrors observableHook in the renderer).
     * Kept per-source in a WeakMap so hook identities are stable across renders.
     */
    const swObservableHooks = typeof WeakMap !== 'undefined' ? new WeakMap() : null
    function swObservableHook(source) {
      if (swObservableHooks !== null) {
        const cached = swObservableHooks.get(source)
        if (cached) return cached
      }
      const useBound = (selector, equal) => {
        const full = useSyncExternalStore(
          (cb) => source.subscribe(cb),
          () => source.getSnapshot(),
          () => source.getSnapshot(),
        )
        return selector === undefined ? full : selector(full)
      }
      if (swObservableHooks !== null) swObservableHooks.set(source, useBound)
      return useBound
    }

    /**
     * Render one StoredEntry from `ctx.slots.entriesOfSlot` outside the parent's
     * own children declarations. Used only for root-scoped `list` / `single`
     * seats declared by the shadowed WorkspaceBrowser (whose declaration stays
     * live because shadowing does not dispose the parent entry).
     */
    function renderExternalEntry(ctx, hostProps, slotKey, spec, entry, ownerProps) {
      const Comp = entry.component
      const key = entryKeyOfStored(entry)
      const props = buildExternalEntryProps(ctx, hostProps, slotKey, spec, entry, ownerProps)
      const Tag = spec.inline === true ? 'span' : 'div'
      return h(Tag, { key, style: { display: 'contents' } },
        h(SlotEntryBoundary, {
          key: `${key}:${ctx.slots.getVersion?.(slotKey) ?? 0}`,
          onError: () => {
            // Do NOT call reportEntryError with abdicate:true here: that would remove
            // the entry from the native WorkspaceBrowser too if the user switches back.
          },
        }, h(Comp, props)))
    }

    function entryKeyOfStored(entry) {
      return entry.options?.id ?? entry.options?.key ?? entry.module ?? String(entry.registrant ?? 'entry')
    }

    function buildExternalEntryProps(ctx, hostProps, slotKey, spec, entry, ownerProps) {
      const kit = {}
      // Root standard hooks & plain props (useSessions, useWorkspaces, useSessionStatus, useContextMenu, etc.).
      for (const key of Object.keys(hostProps)) {
        if (key === 'useStore' || key === 'actions' || key === 't' || key === 'renderSlot' || key === 'renderSlotChain'
          || key === 'useSectionScroller' || key === 'wide' || key === 'expandSidebar' || key === 'bridge'
          || key === 'children' || key === 'showArchivedFilterOverride') {
          continue
        }
        if (key.startsWith('use') || typeof hostProps[key] === 'function' || key === 'renderFactorySlot') {
          kit[key] = hostProps[key]
        }
      }
      kit.renderFactorySlot = hostProps.renderFactorySlot
      if (entry.locale) {
        kit.t = ctx.locale.bind(entry.locale)
      }
      // Entry-owned inject (with per-registration caching).
      const injected = cachedSwInject(entry, null)
      // Slot-level common inject (non-hook props only for our flat seats).
      const slotInject = spec.inject
      const slotProps = {}
      if (slotInject && typeof slotInject === 'object') {
        for (const [k, v] of Object.entries(slotInject)) {
          if (k !== 'hooks') slotProps[k] = v
        }
        if (slotInject.hooks && typeof slotInject.hooks === 'object') {
          for (const [name, source] of Object.entries(slotInject.hooks)) {
            if (source && typeof source.subscribe === 'function') slotProps[swHookName(name)] = swObservableHook(source)
          }
        }
      }
      return { ...kit, ...injected, ...slotProps, ...ownerProps }
    }

    const swInjectCache = typeof WeakMap !== 'undefined' ? new WeakMap() : null
    function cachedSwInject(entry) {
      if (swInjectCache !== null) {
        const hit = swInjectCache.get(entry)
        if (hit) return hit
      }
      const value = {}
      try {
        const face = typeof entry.inject === 'function' ? entry.inject() : undefined
        if (face && typeof face === 'object') {
          if (face.hooks && typeof face.hooks === 'object') {
            for (const [name, source] of Object.entries(face.hooks)) {
              if (typeof source === 'function') {
                // SlotHookFactory-style entry hooks are not expected on these root lists;
                // pass a safe empty selector hook rather than calling with unknown args.
                value[swHookName(name)] = (selector) => selector?.(undefined) ?? undefined
              } else if (source && typeof source.subscribe === 'function') {
                value[swHookName(name)] = swObservableHook(source)
              }
            }
          }
          for (const [k, v] of Object.entries(face)) {
            if (k !== 'hooks' && k !== 'keyedHooks') value[k] = v
          }
          if (face.keyedHooks && typeof face.keyedHooks === 'object') {
            for (const [name, sourceFn] of Object.entries(face.keyedHooks)) {
              const hookName = swHookName(name)
              value[hookName] = (key, selector) => {
                const src = sourceFn(key)
                const hasSource = Boolean(src && typeof src.subscribe === 'function')
                const snap = useSyncExternalStore(
                  (cb) => (hasSource ? src.subscribe(cb) : () => {}),
                  () => (hasSource ? src.getSnapshot() : undefined),
                  () => (hasSource ? src.getSnapshot() : undefined),
                )
                if (!hasSource) return undefined
                return selector ? selector(snap) : snap
              }
            }
          }
        }
      } catch (error) {
        try { console.warn('session-board: external slot inject failed', error) } catch { /* noop */ }
      }
      if (swInjectCache !== null) swInjectCache.set(entry, value)
      return value
    }

    /**
     * Generic outlet for a slot declared by the shadowed WorkspaceBrowser.
     * Subscribes to slot version + locale revision and renders live winners.
     */
    function ExternalSlotOutlet({ slotKey, ownerProps, hostProps, ctx, inline, fallback }) {
      const subscribe = useCallback((cb) => ctx.slots.subscribe(slotKey, cb), [ctx, slotKey])
      const getSnapshot = useCallback(() => ctx.slots.getVersion(slotKey), [ctx, slotKey])
      useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
      const subscribeLocale = useCallback((cb) => ctx.locale.subscribe(cb), [ctx])
      const getLocaleSnap = useCallback(() => {
        try { return ctx.locale.getSnapshot?.().revision ?? 0 } catch { return 0 }
      }, [ctx])
      useSyncExternalStore(subscribeLocale, getLocaleSnap, getLocaleSnap)

      const spec = ctx.slots.specDynamic ? ctx.slots.specDynamic(slotKey) : ctx.slots.spec?.(slotKey)
      if (!spec) {
        return inline ? h('span', { style: { display: 'contents' } }, fallback ?? null) : h('div', { style: { display: 'contents' } }, fallback ?? null)
      }
      const entries = ctx.slots.entriesOfSlot(slotKey)
      if (spec.kind === 'single') {
        const entry = entries[0]
        if (!entry) {
          const Tag = spec.inline || inline ? 'span' : 'div'
          return h(Tag, { style: { display: 'contents' } }, fallback ?? null)
        }
        return renderExternalEntry(ctx, hostProps, slotKey, spec, entry, ownerProps)
      }
      if (entries.length === 0) {
        const Tag = spec.inline || inline ? 'span' : 'div'
        return h(Tag, { style: { display: 'contents' } }, fallback ?? null)
      }
      const Tag = spec.inline || inline ? 'span' : 'div'
      const sorted = [...entries].sort((a, b) => (a.options?.order ?? 0) - (b.options?.order ?? 0))
      return h(Tag, { style: { display: 'contents' } },
        sorted.map(entry => renderExternalEntry(ctx, hostProps, slotKey, spec, entry, ownerProps)))
    }

    function SwCaret({ open }) {
      return h('span', { className: `sbws-caret${open ? ' sbws-open' : ''}`, 'aria-hidden': true },
        h('svg', { width: 12, height: 12, viewBox: '0 0 16 16', fill: 'currentColor' },
          h('path', { d: 'M5.5 3.2 11.3 8l-5.8 4.8V3.2Z' })))
    }

    function SwIconButton({ label, onClick, expanded, disabled, children, className, title, onContextMenu, ...rest }) {
      return h(Tooltip, { label: label, side: 'bottom', align: 'center', delayMs: 500, portal: true, disabled: label === undefined || label === '' },
        h('button', {
          type: 'button',
          className: `sbws-iconbtn${className ? ` ${className}` : ''}`,
          'aria-label': label,
          title: title,
          'aria-haspopup': rest['aria-haspopup'],
          'aria-expanded': expanded,
          disabled: disabled === true,
          onClick,
          onContextMenu,
          onPointerDown: (e) => { e.stopPropagation() },
        }, children))
    }

    function useContextMenuOpenerId(ctx) {
      const cm = ctx.get('contextMenus')
      const source = cm?.opener
      const [id, setId] = useState(() => { try { return source?.getSnapshot?.() ?? null } catch { return null } })
      useEffect(() => {
        if (!source || typeof source.subscribe !== 'function') return undefined
        const update = () => { try { setId(source.getSnapshot()) } catch { setId(null) } }
        update()
        return source.subscribe(update)
      }, [source])
      return id
    }

    /** Compact toggle switch for settings / pet rows (reuses token-safe .sb-switch classes). */
    function SwToggle({ checked, disabled, busy, label, onClick }) {
      return h('button', {
        type: 'button',
        role: 'switch',
        className: `sb-switch${busy ? ' sb-pending' : ''}`,
        'aria-checked': checked === true,
        'aria-disabled': disabled === true ? 'true' : 'false',
        'aria-busy': busy === true ? 'true' : undefined,
        'aria-label': label,
        onClick: () => { if (!disabled && !busy) onClick(!checked) },
      })
    }

    /** One modal dialog driven by local state (rename session/workspace, delete, archive confirm). */
    function SwFormDialog(props) {
      const { dialog, busy, error, draft, setDraft, onClose, onSubmit, workspaces, t } = props
      const composingRef = useRef(false)
      if (dialog === null) return null
      if (dialog.kind === 'delete-workspace') {
        return h(Modal, {
          open: true, onClose, closeLabel: t('sw.close'), title: t('sw.delete.workspace'),
          description: t('sw.delete.desc', { name: dialog.label }),
          footer: [
            h(Button, { key: 'c', variant: 'outline', size: 'sm', disabled: busy, onClick: onClose }, t('sw.cancel')),
            h(Button, { key: 'ok', variant: 'primary', size: 'sm', disabled: busy, onClick: onSubmit }, t('sw.delete.confirm')),
          ],
        }, error ? h('div', { className: 'sbws-errtext', role: 'alert' }, error) : null)
      }
      if (dialog.kind === 'archive-active') {
        return h(Modal, {
          open: true, onClose, closeLabel: t('sw.close'), tone: 'warning', title: t('sw.archiveActive.title'),
          description: t('sw.archiveActive.desc', { title: dialog.title || '' }),
          footer: [
            h(Button, { key: 'c', variant: 'outline', size: 'sm', disabled: busy, onClick: onClose }, t('sw.cancel')),
            h(Button, { key: 'ok', variant: 'primary', size: 'sm', disabled: busy, onClick: onSubmit }, t('sw.archiveActive.confirm')),
          ],
        }, error ? h('div', { className: 'sbws-errtext', role: 'alert' }, error) : null)
      }
      const isWs = dialog.kind === 'rename-workspace'
      const trimmed = String(draft ?? '').trim()
      const normName = (v) => String(v ?? '').trim().toLowerCase()
      const duplicate = isWs && trimmed !== '' && (workspaces ?? []).some(w => w.workspaceId !== dialog.workspaceId && normName(w.title) === normName(trimmed))
      const unchanged = dialog.kind === 'rename-workspace' && trimmed === (dialog.storedTitle ?? '')
      const invalid = busy || trimmed === '' || unchanged || duplicate
      return h(Modal, {
        open: true, onClose, closeLabel: t('sw.close'),
        title: isWs ? t('sw.rename.workspace.title') : t('sw.rename.session.title'),
        footer: [
          h(Button, { key: 'c', variant: 'outline', size: 'sm', disabled: busy, onClick: onClose }, t('sw.cancel')),
          h(Button, { key: 'ok', variant: 'primary', size: 'sm', disabled: invalid, onClick: onSubmit }, t('sw.rename.save')),
        ],
      },
      h('label', { className: 'sbws-field' },
        h('span', { className: 'sbws-muted' }, t('sw.rename.field')),
        h('input', {
          className: 'sbws-input', value: draft ?? '', autoFocus: true, 'data-modal-autofocus': true,
          'aria-label': t('sw.rename.field'),
          onFocus: (e) => { e.target.select?.() },
          onChange: (e) => setDraft(e.target.value),
          onCompositionStart: () => { composingRef.current = true },
          onCompositionEnd: () => { composingRef.current = false },
          onKeyDown: (e) => {
            if (e.key === 'Enter' && !composingRef.current && !invalid) { e.preventDefault(); onSubmit() }
          },
        })),
      duplicate ? h('div', { className: 'sbws-errtext', role: 'alert' }, t('sw.rename.conflict', { name: trimmed })) : null,
      error ? h('div', { className: 'sbws-errtext', role: 'alert' }, error) : null)
    }

    /** Compact relative time label for the sidebar row trailing cell (e.g. 刚刚 / 5分 / 3小时 / 2天 or now / 5m / 3h / 2d). */
    function swTimeLabel(updatedAt, now, t) {
      const diff = Math.max(0, now - (updatedAt || 0))
      if (diff < 60_000) return t('time.now')
      if (diff < 3_600_000) return t('sw.time.minutes', { count: String(Math.floor(diff / 60_000)) })
      if (diff < 86_400_000) return t('sw.time.hours', { count: String(Math.floor(diff / 3_600_000)) })
      if (diff < 30 * 86_400_000) return t('sw.time.days', { count: String(Math.floor(diff / 86_400_000)) })
      return timeText(t, updatedAt, now)
    }

    /** State dot indicator matching DSH semantics: warn for pending, ongoing spinner for running, etc. */
    function swRowIndicator(row, t) {
      if (row.archived) return h('span', { style: { width: 8, height: 8, display: 'block' }, 'aria-hidden': true })
      if (row.state === 'needs' || row.pendingKind) {
        return typeof StateDot === 'function'
          ? h(StateDot, { state: 'warning', size: 8, className: 'sbws-dot-corner', 'aria-label': t('sw.state.needs') })
          : h('span', { className: 'sb-dot needs', 'aria-hidden': true })
      }
      if (row.state === 'running') {
        return typeof StateDot === 'function'
          ? h(StateDot, { state: 'ongoing', size: 14, 'aria-label': t('sw.state.running') })
          : h('span', { className: 'sb-spin', 'aria-hidden': true })
      }
      if (row.state === 'failed') {
        return typeof StateDot === 'function'
          ? h(StateDot, { state: 'error', size: 8, 'aria-label': t('sw.state.failed') })
          : h('span', { className: 'sb-dot failed', 'aria-hidden': true })
      }
      if (row.unread) {
        return typeof StateDot === 'function'
          ? h(StateDot, { state: 'done', size: 8, 'aria-label': t('sw.state.idle') })
          : h('span', { className: 'sb-dot done', 'aria-hidden': true })
      }
      return null
    }

    function SwRowContent(props) {
      const { row, t, now, home, ctx, hostProps, listRef, useSessionAccess, actions, suppressHover } = props
      const textRef = useRef(null)
      const marquee = typeof useHoverMarquee === 'function' ? useHoverMarquee(textRef) : { onPointerEnter: () => {}, onPointerLeave: () => {} }
      const displayTitle = row.title
      const target = useMemo(() => row.blank ? undefined : ({ kind: 'session', value: { sessionId: row.id, displayTitle } }), [row.blank, row.id, displayTitle])
      const openerId = useId()
      const useContextMenu = props.useContextMenu
      const bindings = typeof useContextMenu === 'function' ? useContextMenu() : null
      const triggerProps = !row.blank && bindings?.getTriggerProps
        ? bindings.getTriggerProps(target, undefined, openerId)
        : {}
      const contextMenuOpener = hostProps.useContextMenuOpener
        || (hostProps.hooks?.contextMenuOpener ? null : null)
      const openByCtxMenu = props.contextMenuOpenerId === openerId
      const canArchive = typeof useSessionAccess === 'function'
        ? useSessionAccess(row.id, row.archived ? 'workspace/unarchiveSession' : 'workspace/archiveSession')
        : true
      const canRename = typeof useSessionAccess === 'function' ? useSessionAccess(row.id, 'session/rename') : true
      // Hooks must run unconditionally: row.canReorder can flip on a mounted row.
      const canReorderAllowed = typeof useSessionAccess === 'function'
        ? useSessionAccess(row.id, 'workspace/insertSessionBefore') : true
      const canReorder = Boolean(row.canReorder) && canReorderAllowed

      const statusText = row.archived ? t('sw.hover.archived')
        : row.state === 'needs' ? (row.pendingKind === 'question' ? t('sw.state.question') : row.pendingKind === 'plan-review' ? t('sw.state.plan') : t('kind.approval'))
          : row.state === 'running' ? t('sw.state.running')
            : row.state === 'failed' ? t('sw.row.failed') : t('sw.state.idle')
      const statusTone = row.state === 'needs' ? 'warn' : row.state === 'failed' ? 'err' : ''

      const trailingLabel = row.archived ? t('sw.archived.badge')
        : row.state === 'needs'
          ? (row.pendingKind === 'question' ? t('sw.state.question') : row.pendingKind === 'plan-review' ? t('sw.state.plan') : t('sw.state.approval'))
          : row.state === 'failed' && row.unread ? t('sw.state.failed')
            : swTimeLabel(row.updatedAt, now, t)
      const trailingClass = row.state === 'needs' ? 'sbws-time sbws-warn' : row.state === 'failed' && row.unread ? 'sbws-time sbws-err' : 'sbws-time'
      const timeNodeRendered = row.blank ? null : h('span', { className: trailingClass, 'aria-hidden': true }, trailingLabel)
      const childDot = row.runningChildren > 0 && row.state === 'idle'
        ? h('span', { className: 'sbws-submark', title: t('sw.state.running'), role: 'img', 'aria-label': t('sw.state.running') },
          h(IconBranchOutlineRegular, { width: 11, height: 11 }))
        : null
      const pinMark = row.pinned
        ? h('span', { className: 'sbws-pin', title: t('sw.ws.pinHint'), role: 'img', 'aria-label': t('sw.ws.pinHint') },
          h(IconPinFillRegular, { width: 11, height: 11 }))
        : null

      // Hover button strip: ⋯ menu first, then the declared `sidebar.workspaces.session.row.action` list
      // (which carries ui-workspace's own pin & archive hover buttons and third-party actions).
      const actionStripNode = row.blank ? null : h('div', { className: 'sbws-acts' },
        h('span', { style: { display: 'contents' } },
          h(ExternalContextMenuButton, { props: props.hostProps, target, label: t('sw.row.actions', { title: displayTitle }), openerId })),
        h(ExternalSlotOutlet, {
          slotKey: 'sidebar.workspaces.session.row.action',
          ownerProps: { sessionId: row.id, displayTitle },
          hostProps: props.hostProps, ctx,
        }))

      const unarchiveBtn = row.archived && canArchive
        ? h('button', {
          type: 'button', className: 'sbws-unarchive',
          onClick: (e) => { e.stopPropagation(); actions.unarchive(row.id) },
        }, t('sw.restore'))
        : null

      const hoverContent = h('div', { className: 'sbws-hcard' },
        h('div', { className: 'sbws-hcard-title' }, displayTitle),
        row.cwd ? h('div', { className: 'sbws-hcard-path' }, t('sw.hover.dir', { path: abbreviateHome(row.cwd, home) })) : null,
        row.blank ? null : h('div', { className: 'sbws-hcard-time' }, t('time.prompted', { when: timeText(t, row.updatedAt, now) })),
        h('div', { className: `sbws-hcard-status ${statusTone}` }, statusText),
        h(ExternalSlotOutlet, {
          slotKey: 'sidebar.session.row.hover',
          ownerProps: { sessionId: row.id },
          hostProps: props.hostProps, ctx,
        }))

      const [menuHoverOpen, setMenuHoverOpen] = useState(false)
      const onClickMain = () => {
        if (row.archived) { actions.archivedOpenNotice(); return }
        actions.open(row.id)
      }
      const onDoubleClickMain = (e) => {
        e.stopPropagation()
        if (row.archived || !canRename) return
        actions.requestRename(row.id, row.title)
      }

      // Drag & drop for manual reorder + drag-out as session id.
      const dragHandlers = {
        draggable: !row.blank && !row.archived,
        onDragStart: (e) => {
          suppressHover?.()
          if (!e.dataTransfer) return
          e.dataTransfer.effectAllowed = canReorder ? 'copyMove' : 'copy'
          e.dataTransfer.setData(SESSION_DRAG_MIME, String(row.id))
          e.dataTransfer.setData('text/plain', String(row.id))
          actions.setDragSession({ id: row.id, groupKey: row.groupKey, pinned: row.pinned, canReorder })
        },
        onDragEnd: (e) => {
          const externalCopy = e.dataTransfer?.dropEffect === 'copy'
          actions.setDragSession(null)
          actions.clearDropIndicator()
          void externalCopy
        },
        onDragOver: (e) => {
          if (!e.dataTransfer) return
          const types = e.dataTransfer.types
          const hasSession = types && (typeof types.includes === 'function' ? types.includes(SESSION_DRAG_MIME) : Array.from(types).includes(SESSION_DRAG_MIME))
          if (!hasSession) return
          // Native parity: reorder only within the same group account and pinned partition.
          if (dragSession === null || row.blank || dragSession.id === row.id
            || dragSession.groupKey !== row.groupKey || Boolean(dragSession.pinned) !== Boolean(row.pinned)) {
            e.dataTransfer.dropEffect = 'none'
            return
          }
          e.preventDefault()
          e.stopPropagation()
          const rect = e.currentTarget.getBoundingClientRect()
          const after = e.clientY > rect.top + rect.height / 2
          e.dataTransfer.dropEffect = 'move'
          actions.setDropIndicator({ kind: 'row', id: row.id, position: after ? 'after' : 'before' })
        },
        onDrop: (e) => {
          e.preventDefault()
          e.stopPropagation()
          const id = e.dataTransfer?.getData(SESSION_DRAG_MIME)
          actions.setDragSession(null)
          actions.clearDropIndicator()
          if (!id || id === row.id) return
          if (dragSession === null || row.blank || dragSession.groupKey !== row.groupKey || Boolean(dragSession.pinned) !== Boolean(row.pinned)) return
          const rect = e.currentTarget.getBoundingClientRect()
          const after = e.clientY > rect.top + rect.height / 2
          actions.dropSessionOnRow(id, row, after)
        },
      }

      const rowClass = [
        'sbws-row',
        `sbws-${row.state}`,
        row.selected ? 'sbws-selected' : '',
        row.archived ? 'sbws-archived' : '',
        row.unread ? 'sbws-unread' : '',
        props.dropIndicator?.kind === 'row' && props.dropIndicator.id === row.id
          ? (props.dropIndicator.position === 'after' ? 'sbws-drop-after' : 'sbws-drop-before') : '',
        openByCtxMenu || menuHoverOpen ? 'sbws-rowmenu-open' : '',
      ].filter(Boolean).join(' ')

      const rowEl = h('div', {
        className: rowClass,
        style: { '--sbws-indent': `${props.rowIndent ?? (8 + (props.depth ?? 0) * 12)}px` },
        'data-session-id': row.id,
        onPointerEnter: (e) => { marquee.onPointerEnter(e) },
        onPointerLeave: () => { marquee.onPointerLeave(); setMenuHoverOpen(false) },
        ...triggerProps,
        ...dragHandlers,
      },
      // Leading 16px seat: native status dot, or `sidebar.session.row.leading` while idle & non-archived.
      h('span', { className: 'sbws-lead' },
        !row.archived && !row.blank && row.state === 'idle' && !row.unread
          ? h('span', { style: { display: 'contents' } },
            h(ExternalSlotOutlet, {
              slotKey: 'sidebar.session.row.leading',
              ownerProps: { sessionId: row.id },
              hostProps: props.hostProps, ctx,
              inline: true,
              fallback: swRowIndicator(row, t),
            }))
          : swRowIndicator(row, t)),
      // Title button
      h('button', {
        type: 'button',
        className: 'sbws-mainbtn',
        onClick: onClickMain,
        onDoubleClick: onDoubleClickMain,
        onContextMenu: (e) => {
          // Ensure triggerProps' handler runs (it is already spread on parent, so this is a no-op safeguard).
          void e
        },
        'aria-current': row.selected ? 'page' : undefined,
        title: displayTitle,
      },
      h('span', { className: 'sbws-titlebox' },
        MarqueeText
          ? h(MarqueeText, { ref: textRef, className: 'sbws-title-text' }, displayTitle)
          : h('span', { ref: textRef, className: 'sbws-title-text' }, displayTitle))),
      // Trailing rest + hover actions
      h('div', { className: 'sbws-trailing' },
        h('div', { className: 'sbws-trailing-rest' },
          !row.blank && !row.archived
            ? h(ExternalSlotOutlet, {
              slotKey: 'sidebar.session.row.trailing',
              ownerProps: { sessionId: row.id },
              hostProps: props.hostProps, ctx, inline: true,
            }) : null,
          timeNodeRendered, childDot, pinMark),
        row.archived ? (unarchiveBtn || actionStripNode ? h('div', { className: 'sbws-acts' }, unarchiveBtn, actionStripNode) : null) : actionStripNode))

      if (suppressHover || row.archived || typeof HoverCard !== 'function') return rowEl
      return h(HoverCard, {
        anchor: rowEl,
        content: hoverContent,
        openDelayMs: 800,
        grouped: true,
        side: 'end',
        surface: 'theme',
        disabled: openByCtxMenu,
      })
    }

    /** Wrapper around the global `contextMenu.button` Factory. */
    function ExternalContextMenuButton({ props: hostProps, target, label, openerId }) {
      if (typeof hostProps.renderFactorySlot !== 'function') return null
      return hostProps.renderFactorySlot('contextMenu.button', { target, label, size: 'row', opener: openerId })
    }

    /** Workspace group context menu, resolving external `workspace` menu contributions too. */
    function useExternalWorkspaceMenuExtras(ctx, group, open, notify) {
      const [extraItems, setExtraItems] = useState([])
      const resolutionRef = useRef(null)
      useEffect(() => {
        if (!open || group.workspaceId === undefined) return undefined
        const cm = ctx.get('contextMenus')
        if (!cm || typeof cm.resolve !== 'function') return undefined
        const value = {
          workspaceId: group.workspaceId,
          path: group.path || '',
          displayTitle: group.label,
        }
        let res
        try { res = cm.resolve({ kind: 'workspace', value }) } catch { return undefined }
        resolutionRef.current = res
        const update = () => {
          const all = res.source.getSnapshot() || []
          // Keep non-built-in contributions (e.g. open in system file manager).
          const external = []
          const pushView = (view) => {
            const providerId = decodeURIComponent(String(view.id).split('/')[0] || '')
            if (providerId.startsWith('workspace.')) return
            external.push(view)
            for (const child of view.children || []) pushView(child)
          }
          for (const v of all) {
            // Flatten top-level non-built-in actions with icons mapped via contextMenu.icon unavailable here;
            // keep label-only rows so they render cleanly inside our Menu.
            pushView(v)
          }
          setExtraItems(external)
        }
        update()
        const unsub = res.source.subscribe(update)
        return () => { unsub(); res.dispose(); resolutionRef.current = null }
      }, [ctx, group.workspaceId, group.path, group.label, open])

      return {
        extras: extraItems,
        select: (menuId) => {
          // menuId is `<encoded provider>/<encoded action>` with prefix `sb-ext-`
          const raw = menuId.replace(/^sb-ext-/, '')
          // Reconstruct full id used by registry (parent is encoded provider id, action id encoded)
          const fullId = extraItems.find(v => v.id === raw)?.id
          resolutionRef.current?.select(fullId || raw)
        },
      }
    }

    /** Workspace header + nested workspace children + session rows + show more/less. */
    function SwWorkspaceGroup(props) {
      const {
        group, depth = 0, prefs, t, ctx, now, hostProps, actions,
        workspacesService, useSessionAccess, useWorkspaceAccess, home,
        dropIndicator, dragSession, onToggleExpand, onShowMore, onShowLess, pinnedIds, archivedIds,
      } = props
      const [menuOpen, setMenuOpen] = useState(false)
      const headerRef = useRef(null)
      const [headerWidth, setHeaderWidth] = useState(240)
      const externalMenu = useExternalWorkspaceMenuExtras(ctx, group, menuOpen, actions.notify)
      const isFlat = prefs.groupBy === 'flat'
      const wsId = group.workspaceId
      // Hooks must run unconditionally: wsId and prefs.groupBy can change while mounted.
      const hasWsAccessHook = typeof useWorkspaceAccess === 'function'
      const wsKey = wsId ?? ''
      const canCreate = wsId !== undefined && (hasWsAccessHook ? useWorkspaceAccess(wsKey, 'session/create') : true)
      const canRenameWs = wsId !== undefined && (hasWsAccessHook ? useWorkspaceAccess(wsKey, 'workspace/rename') : true)
      const canDeleteWs = wsId !== undefined && (hasWsAccessHook ? useWorkspaceAccess(wsKey, 'workspace/delete') : true)
      const canArchiveAll = wsId !== undefined && (hasWsAccessHook ? useWorkspaceAccess(wsKey, 'workspace/archiveAllSessions') : true)
      const canReorderWsAccess = hasWsAccessHook ? useWorkspaceAccess(wsKey, 'workspace/insertBefore') : true
      const canReorderWs = wsId !== undefined && canReorderWsAccess
      const dragParentKey = group.parentKey ?? undefined
      const draggedWsId = props.dragWorkspace ?? null
      const compatibleWsDrag = draggedWsId !== null && draggedWsId !== wsId
        && (prefs.groupBy !== 'workspace-tree'
          || (props.parentKeyByGroup?.get(draggedWsId) ?? undefined) === dragParentKey)


      const toggleLabel = group.expanded ? t('group.collapse') : t('group.expand')
      const isActiveGroup = group.containsCurrent || group.subtreeContainsCurrent
      const folderIcon = group.workspaceId !== undefined
        ? (group.expanded || isActiveGroup
          ? h(IconFolderOpenRegular, { size: 16 }) : h(IconFolderCloseRegular, { size: 16 }))
        : (prefs.groupBy === 'flat' ? h(IconFlatListOutlineRegular, { size: 14 }) : h(IconQueueOutlineRegular || IconFolderCloseRegular, { size: 14 }))

      const menuItems = []
      if (!isFlat) {
        menuItems.push({ id: 'new-session', label: t('sw.menu.newSession'), icon: h(IconNewChatOutlineRegular, { size: 15 }), disabled: !canCreate })
        menuItems.push({ id: 'toggle-expand', label: group.expanded ? t('sw.menu.collapseWorkspace') : t('sw.menu.expandWorkspace') })
        if (wsId !== undefined) {
          if (canRenameWs) menuItems.push({ id: 'rename-ws', label: t('sw.menu.renameWorkspace'), icon: h(IconEditOutlineRegular, { size: 15 }) })
          if (canArchiveAll) menuItems.push({ id: 'archive-all', label: t('sw.menu.archiveAll'), icon: h(IconArchiveOutlineRegular, { size: 15 }) })
          if (canDeleteWs) menuItems.push({
            id: 'delete-ws', label: t('sw.menu.deleteWorkspace'), icon: h(IconArchiveOffOutlineRegular, { size: 15 }), danger: true,
          })
        }
      } else {
        menuItems.push({ id: 'toggle-expand', label: group.expanded ? t('sw.menu.collapseWorkspace') : t('sw.menu.expandWorkspace') })
      }
      const externalEntries = []
      if (externalMenu.extras.length > 0) {
        if (menuItems.length > 0) externalEntries.push({ type: 'separator', id: 'sb-ext-sep' })
        for (const v of externalMenu.extras) {
          if (v.children && v.children.length > 0) continue
          externalEntries.push({
            id: `sb-ext-${v.id}`,
            label: v.label,
            disabled: v.disabled === true,
            danger: v.danger === true,
          })
        }
      }

      const allMenuItems = [...menuItems, ...externalEntries]
      const handleCreateSession = () => {
        if (wsId === undefined) return
        // Native parity: creating a Session expands its Workspace row so the new row shows.
        if (!group.expanded) onToggleExpand(group.key, true)
        actions.startSession(wsId)
      }
      const onSelectMenu = (id) => {
        setMenuOpen(false)
        if (id === 'new-session') { if (wsId !== undefined) handleCreateSession() }
        else if (id === 'toggle-expand') onToggleExpand(group.key, !group.expanded)
        else if (id === 'rename-ws') actions.requestWsRename(group)
        else if (id === 'archive-all') actions.archiveAll(group)
        else if (id === 'delete-ws') actions.requestWsDelete(group)
        else if (id.startsWith('sb-ext-')) externalMenu.select(id)
      }

      const groupDragHandlers = canReorderWs && dragSession === null
        ? {
          draggable: true,
          onDragStart: (e) => {
            if (!e.dataTransfer) return
            e.dataTransfer.effectAllowed = 'move'
            e.dataTransfer.setData(WORKSPACE_DRAG_MIME, String(wsId))
            e.dataTransfer.setData('text/plain', String(wsId))
            actions.setDragWorkspace(wsId)
          },
          onDragEnd: () => { actions.setDragWorkspace(null); actions.clearDropIndicator() },
        }
        : {}

      const onHeaderDragOver = (e) => {
        const types = e.dataTransfer?.types
        if (!types) return
        const arr = Array.from(types)
        if (canReorderWs && arr.includes(WORKSPACE_DRAG_MIME)) {
          e.preventDefault()
          if (!compatibleWsDrag) {
            e.dataTransfer.dropEffect = 'none'
            if (dropIndicator?.kind === 'ws') actions.clearDropIndicator()
            return
          }
          e.dataTransfer.dropEffect = 'move'
          const rect = e.currentTarget.getBoundingClientRect()
          const after = e.clientY > rect.top + rect.height / 2
          actions.setDropIndicator({ kind: 'ws', id: group.key, position: after ? 'after' : 'before' })
          return
        }
      }
      const onHeaderDrop = (e) => {
        const wsDragId = e.dataTransfer?.getData(WORKSPACE_DRAG_MIME)
        actions.clearDropIndicator()
        actions.setDragWorkspace(null)
        if (wsDragId && canReorderWs && wsDragId !== group.key) {
          e.preventDefault()
          e.stopPropagation()
          const rect = e.currentTarget.getBoundingClientRect()
          const after = e.clientY > rect.top + rect.height / 2
          actions.dropWorkspaceOnWorkspace(wsDragId, wsId, after)
          return
        }
        actions.setDragSession(null)
      }

      const isMenuOpen = menuOpen
      const hasMenuContent = allMenuItems.length > 0
      const indent = isFlat ? 12 : 8 + depth * 12
      const headClass = [
        'sbws-grouphead',
        group.subtreeContainsCurrent && isFlat ? '' : (group.containsCurrent ? 'sbws-contains' : ''),
        dropIndicator?.kind === 'ws' && dropIndicator.id === group.key
          ? (dropIndicator.position === 'after' ? 'sbws-drop-after' : 'sbws-drop-before') : '',
        dropIndicator?.kind === 'group' && dropIndicator.id === group.key ? 'sbws-drop-before' : '',
      ].filter(Boolean).join(' ')

      const groupLabel = group.workspaceId === undefined
        ? (isFlat ? t('sw.section.sessions') : group.label)
        : group.label

      // Child workspaces come first, then the Sessions that ran directly in this
      // workspace: folders before Sessions, like a file tree.
      const renderRows = () => {
        if (!group.expanded) return null
        const rowNodes = []
        for (const row of group.rows) {
          const selected = props.suppressSelected !== true && props.currentRowId === row.id
          rowNodes.push(h(SwRowContent, {
            key: row.id,
            row: { ...row, selected },
            t, now, home, ctx,
            hostProps,
            actions,
            useSessionAccess,
            useContextMenu: hostProps.useContextMenu,
            contextMenuOpenerId: props.contextMenuOpenerId,
            dropIndicator,
            depth: isFlat ? 0 : depth,
            rowIndent: isFlat ? 12 : 8 + depth * 12,
            suppressHover: isMenuOpen || props.menuOpenSessionId === row.id,
          }))
        }
        if (group.hiddenCount > 0) {
          rowNodes.push(h('button', {
            type: 'button', key: 'more', className: 'sbws-morebtn',
            onClick: () => onShowMore(group.key),
          }, t('sw.showMore', { count: String(group.hiddenCount) })))
        } else if (watermarksExpanded(props, group.key) && group.filteredCount > WATERMARK_BASE) {
          rowNodes.push(h('button', {
            type: 'button', key: 'less', className: 'sbws-morebtn',
            onClick: () => onShowLess(group.key),
          }, t('sw.showLess')))
        }
        return h('div', { className: isFlat ? 'sbws-flatbody' : 'sbws-gbody' }, rowNodes)
      }
      const childNodes = !group.expanded ? [] : group.nestedChildren.map(child =>
        h(SwWorkspaceGroup, { ...props, group: child, depth: depth + 1, key: `child:${child.key}` }))

          return h('section', { className: 'sbws-group', 'aria-label': groupLabel },
        isFlat
          ? h('div', { style: { padding: '6px 12px 4px', fontSize: 11, color: 'var(--dsw-alias-label-secondary)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' } },
            h('span', null, groupLabel))
          : h('div', {
            ref: headerRef,
            className: headClass,
            style: { paddingLeft: `${isFlat ? 0 : depth * 12}px` },
            onDragOver: onHeaderDragOver,
            onDragLeave: () => { if (dropIndicator?.id === group.key) actions.clearDropIndicator() },
            onDrop: onHeaderDrop,
          },
          h('button', {
            type: 'button',
            className: 'sbws-gtoggle',
            'aria-expanded': group.expanded,
            title: group.path || toggleLabel,
            onClick: () => onToggleExpand(group.key, !group.expanded, group.nestedChildren),
            ...groupDragHandlers,
            onDoubleClick: (e) => { e.stopPropagation(); if (wsId !== undefined && canRenameWs) actions.requestWsRename(group) },
            onContextMenu: (e) => {
              if (wsId === undefined) return
              e.preventDefault()
              e.stopPropagation()
              setHeaderWidth(headerRef.current?.offsetWidth || 240)
              setMenuOpen(open => !open)
            },
          },
          h('span', { className: 'sbws-leadslot' },
            h('span', { className: `sbws-ficon${isActiveGroup ? ' sbws-active' : ''}` }, folderIcon),
            h('span', { className: 'sbws-chevron-overlay' }, h(SwCaret, { open: group.expanded }))),
          h('span', { className: 'sbws-glabel' }, groupLabel),
          group.needsCount > 0 ? h('span', { className: 'sbws-gbadge', title: t('sw.state.needs') }, String(group.needsCount)) : null),
          h('div', { className: `sbws-ghacts${isMenuOpen ? ' sbws-open' : ''}` },
            canCreate ? h(SwIconButton, {
              label: t('sw.menu.newSession'), onClick: (e) => { e?.stopPropagation?.(); handleCreateSession() },
            }, IconNewChatOutlineRegular ? h(IconNewChatOutlineRegular, { size: 14 }) : h(IconPlusOutlineRegular, { size: 14 })) : null,
            hasMenuContent
              ? h('span', { className: 'sbws-menuanchor' },
                h(Menu, {
                  open: isMenuOpen,
                  anchor: h(SwIconButton, {
                    label: t('sw.ws.actions', { title: groupLabel }),
                    'aria-haspopup': 'menu',
                    expanded: isMenuOpen,
                    onClick: (e) => {
                      e?.stopPropagation?.()
                      setHeaderWidth(headerRef.current?.offsetWidth || 240)
                      setMenuOpen(v => !v)
                    },
                  }, h(IconEllipsisOutlineRegular, { size: 14 })),
                  items: allMenuItems,
                  onSelect: onSelectMenu,
                  onClose: () => setMenuOpen(false),
                  portal: true,
                  autoFocus: true,
                  align: 'start',
                  side: 'bottom',
                  minWidthFromAnchor: false,
                  className: 'sbws-wsmenu',
                }))
              : null)),
        childNodes.length > 0 ? h('div', { className: 'sbws-childgroups', role: 'group' }, childNodes) : null,
        renderRows())
    }

    /** Filter category icon for the left sidebar chip strip (icon + count, never wraps). */
    function SwFilterChipIcon({ filterKey, size }) {
      if (filterKey === 'all') return IconLayersOutlineRegular ? h(IconLayersOutlineRegular, { size }) : null
      if (filterKey === 'recent') return IconClockOutlineRegular ? h(IconClockOutlineRegular, { size }) : null
      if (filterKey === 'running') return IconPlayOutlineRegular ? h(IconPlayOutlineRegular, { size }) : null
      if (filterKey === 'needs') return IconWarningOutlineRegular ? h(IconWarningOutlineRegular, { size }) : null
      return IconCloseCircleFillRegular ? h(IconCloseCircleFillRegular, { size }) : null
    }

    function SwIconChip({ filterKey, active, label, count, onClick }) {
      return h(Tooltip, { label, side: 'bottom', align: 'center', delayMs: 300, portal: true },
        h('button', {
          type: 'button',
          className: `sbws-chip sbws-chip-${filterKey}${active ? ' sbws-on' : ''}`,
          'aria-pressed': active === true,
          'aria-label': label,
          title: label,
          onClick,
        },
        h('span', { className: 'sbws-chip-ico', 'aria-hidden': true }, h(SwFilterChipIcon, { filterKey, size: 13 })),
        h('span', { className: 'sbws-chip-num' }, String(count))))
    }

    function watermarksExpanded(props, key) {
      return props.watermarks && Number.isFinite(props.watermarks[key]) && props.watermarks[key] > WATERMARK_BASE
    }

    /**
     * Board-enhanced workspace browser occupying `sidebar.workspaces` at priority -10.
     * Props from shell (`wide`, `expandSidebar`, `useSectionScroller`) plus
     * standard hooks and our private `{ bridge, ctx }` inject.
     */
    function SidebarWorkspaceBrowser(props) {
      const { wide, expandSidebar, bridge, ctx, t } = props
      const useSectionScroller = props.useSectionScroller
      const sectionScroller = typeof useSectionScroller === 'function' ? useSectionScroller() : { bindScrollerRef: () => {} }
      const list = props.useSessions(s => s)
      const statuses = props.useSessionStatus(s => s)
      const wsSnapshot = props.useWorkspaces(s => s)
      const host = useBridge(bridge)
      const panelInfo = typeof props.usePanelInfo === 'function' ? props.usePanelInfo(info => info) : { activePanelId: null }
      void panelInfo

      const workspaces = wsSnapshot?.items ?? []
      const archivedSessionIds = wsSnapshot?.archivedSessionIds ?? []
      const pinnedSessionIds = wsSnapshot?.pinnedSessionIds ?? []
      const workspacesService = ctx.get('workspaces')
      const sessionsService = ctx.get('sessions')
      const useSessionAccess = props.useSessionAccess
      const useWorkspaceAccess = props.useWorkspaceAccess
      let localeId = 'zh'
      try {
        const snap = ctx.locale?.getLocale?.()
        localeId = typeof snap === 'string' ? snap : (typeof snap?.id === 'string' ? snap.id : 'zh')
      } catch { localeId = 'zh' }
      const langZh = localeId.toLowerCase().startsWith('zh')
      const workspaceDefaultTitle = t('sw.defaultWorkspace')
      const titledWorkspaces = useMemo(() => workspaces.map(ws => ({
        ...ws,
        title: (ws.title && String(ws.title).trim()) ? ws.title : (basenameSw(ws.path) || workspaceDefaultTitle),
      })), [workspaces, workspaceDefaultTitle])

      // Shared native view store: grab the same viewInstance singleton ui-workspace passed as
      // `{ ...viewHandle, create: () => viewInstance }` on its `sidebar.workspaces` entry.
      // Subscribing to it means native Toast actions ("show archived") and pinSession ordering
      // update our browser live, and our writes persist through native's own store engine.
      const nativeView = useMemo(() => {
        try {
          const entries = ctx.slots.entries('sidebar.workspaces') || []
          const nativeEntry = entries.find(e => (e.options?.priority ?? 0) === 0)
          const handle = nativeEntry?.store
          if (handle && typeof handle.create === 'function') {
            const instance = handle.create()
            if (instance && typeof instance.getSnapshot === 'function' && typeof instance.subscribe === 'function') {
              return instance
            }
          }
        } catch { /* fallback to local prefs */ }
        return null
      }, [ctx])
      const fallbackPrefs = useState(() => readSwViewPrefs())
      const prefsRaw = useSyncExternalStore(
        useCallback((cb) => nativeView ? nativeView.subscribe(cb) : () => {}, [nativeView]),
        useCallback(() => nativeView ? nativeView.getSnapshot() : fallbackPrefs[0], [nativeView, fallbackPrefs]),
        useCallback(() => nativeView ? nativeView.getSnapshot() : fallbackPrefs[0], [nativeView, fallbackPrefs]),
      )
      const prefs = useMemo(() => sanitizeSwPrefs(prefsRaw), [prefsRaw])
      const updatePrefs = useCallback((updater) => {
        const current = sanitizeSwPrefs(prefsRaw)
        const next = sanitizeSwPrefs(typeof updater === 'function' ? updater(current) : updater)
        if (!nativeView) {
          fallbackPrefs[1](next)
          writeSwViewPrefs(next)
          return
        }
        const a = nativeView.actions
        if (next.groupBy !== current.groupBy && typeof a.setGroupBy === 'function') a.setGroupBy(next.groupBy)
        if (next.archivedFilter !== current.archivedFilter && typeof a.setArchivedFilter === 'function') {
          a.setArchivedFilter(next.archivedFilter)
        }
        for (const [k, v] of Object.entries(next.groupExpansion)) {
          if (current.groupExpansion?.[k] !== v && typeof a.setGroupExpanded === 'function') {
            a.setGroupExpanded(k, v === true)
          }
        }
        if (next.orderBy !== current.orderBy && typeof a.setOrderBy === 'function') {
          const init = {}
          const collect = (gs) => { for (const g of gs) { init[g.key] = (g.members || []).map(r => r.id); collect(g.nestedChildren || []) } }
          collect(derivedRef.current.groups)
          a.setOrderBy(next.orderBy, init)
        }
        if (next.orderBy === 'manual' && typeof a.setSessionOrder === 'function') {
          const init = {}
          const collect = (gs) => { for (const g of gs) { init[g.key] = (g.members || []).map(r => r.id); collect(g.nestedChildren || []) } }
          collect(derivedRef.current.groups)
          for (const [account, order] of Object.entries(next.sessionOrderByAccount)) {
            if (JSON.stringify(current.sessionOrderByAccount?.[account]) !== JSON.stringify(order)) {
              a.setSessionOrder(account, order, init)
            }
          }
        }
      }, [nativeView, fallbackPrefs, prefsRaw])

      // Local view state.
      const [filter, setFilter] = useState('all')
      const [watermarks, setWatermarks] = useState({})
      const [searchExpanded, setSearchExpanded] = useState(false)
      const [query, setQuery] = useState('')
      const [searchOnExpand, setSearchOnExpand] = useState(false)
      const [remoteSearch, setRemoteSearch] = useState({ query: '', status: 'idle', items: [], hasMore: false })
      const [revealSessionId, setRevealSessionId] = useState(undefined)
      const [now, setNow] = useState(() => Date.now())
      const [menuOpen, setMenuOpen] = useState(false)
      const [dirBusy, setDirBusy] = useState(false)
      const [dirOpen, setDirOpen] = useState(false)
      const [dirError, setDirError] = useState(null)
      const [dialog, setDialog] = useState(null)
      const [draft, setDraft] = useState('')
      const [busy, setBusy] = useState(false)
      const [dialogError, setDialogError] = useState(null)
      const [toast, setToast] = useState(null)
      const [settingsOpen, setSettingsOpen] = useState(false)
      const [dropIndicator, setDropIndicator] = useState(null)
      const [dragSession, setDragSession] = useState(null)
      const [dragWorkspace, setDragWorkspace] = useState(null)
      const [flowOccupied, setFlowOccupied] = useState(() => {
        try { return ctx.slots.entriesOfSlot('sidebar.workspaces.directoryFlow').length > 0 } catch { return false }
      })

      const derivedRef = useRef({ groups: [] })
      const searchInputRef = useRef(null)
      const searchRootRef = useRef(null)
      const listAreaRef = useRef(null)
      const viewButtonRef = useRef(null)
      const expandedRef = useRef(false)

      // Live occupancy of the directory-flow child hole (declared by shadowed WorkspaceBrowser).
      useEffect(() => {
        const update = () => {
          try { setFlowOccupied(ctx.slots.entriesOfSlot('sidebar.workspaces.directoryFlow').length > 0) }
          catch { setFlowOccupied(false) }
        }
        update()
        const unsub = ctx.slots.subscribe('sidebar.workspaces.directoryFlow', update)
        return unsub
      }, [ctx])



      // Subscribe list-area scrolling to shell's scroll handoff.
      useEffect(() => {
        if (wide && sectionScroller && typeof sectionScroller.bindScrollerRef === 'function') {
          sectionScroller.bindScrollerRef(listAreaRef.current)
        }
      }, [wide, sectionScroller, searchExpanded])

      // Clock ticking: 1s while running, 30s otherwise.
      const anyRunning = useMemo(() => {
        for (const id of list?.ids ?? []) {
          const s = list.byId?.[id]
          if (!s || s.blank) continue
          const st = statuses instanceof Map ? statuses.get(id) : undefined
          if (stateOf(st, host.state?.sessions?.[id]) === 'running') return true
        }
        return false
      }, [list, statuses, host.state?.sessions])
      useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), anyRunning ? 1000 : 30_000)
        return () => clearInterval(timer)
      }, [anyRunning])

      const skipOutsideClickRef = useRef(false)

      const focusSearch = useCallback(() => {
        const input = searchInputRef.current
        if (input) { input.focus?.({ preventScroll: true }); input.select?.() }
      }, [])

      const openSearch = useCallback(() => {
        // The search button lives outside the expanded searchRoot and is unmounted
        // by the re-render. Keep its own bubbling click from dismissing the search
        // via the document outside-click listener below.
        skipOutsideClickRef.current = true
        const clearSkip = () => { skipOutsideClickRef.current = false }
        if (typeof queueMicrotask === 'function') queueMicrotask(clearSkip)
        else Promise.resolve().then(clearSkip)
        setDirOpen(false)
        setSearchExpanded(true)
        expandedRef.current = true
        if (!wide) {
          setSearchOnExpand(true)
          expandSidebar?.()
        } else {
          setTimeout(focusSearch, 20)
        }
      }, [wide, expandSidebar, focusSearch])

      const closeSearch = useCallback(() => {
        setSearchExpanded(false)
        setQuery('')
        setRemoteSearch({ query: '', status: 'idle', items: [], hasMore: false })
        searchInputRef.current?.blur?.()
      }, [])

      useEffect(() => {
        if (wide && searchOnExpand) {
          const timer = window.setTimeout(() => {
            focusSearch()
            setSearchOnExpand(false)
          }, EXPAND_SLIDE_MS)
          return () => window.clearTimeout(timer)
        }
        if (wide && searchExpanded && !searchOnExpand) {
          // Already-open search re-focuses after mode change.
        }
        return undefined
      }, [wide, searchOnExpand, searchExpanded, focusSearch])

      // Outside click dismisses an empty open search field.
      useEffect(() => {
        if (!wide || !searchExpanded || searchOnExpand || typeof document === 'undefined') return undefined
        const onClick = (event) => {
          if (skipOutsideClickRef.current) { skipOutsideClickRef.current = false; return }
          // Ignore clicks from nodes already unmounted (e.g. the trigger button itself).
          if (event.target && event.target.isConnected === false) return
          if (searchRootRef.current?.contains(event.target)) return
          if (query !== '') return
          setSearchExpanded(false)
        }
        document.addEventListener('click', onClick)
        return () => document.removeEventListener('click', onClick)
      }, [wide, searchExpanded, searchOnExpand, query])

      // Debounced remote content search (250 ms) over Host session search.
      const normalizedQuery = query.trim()
      useEffect(() => {
        if (normalizedQuery === '') {
          setRemoteSearch({ query: '', status: 'idle', items: [], hasMore: false })
          return undefined
        }
        const controller = new AbortController()
        setRemoteSearch({ query: normalizedQuery, status: 'loading', items: [], hasMore: false })
        const timer = window.setTimeout(() => {
          if (!sessionsService || typeof sessionsService.searchStream !== 'function') return
          void (async () => {
            try {
              const items = []
              let hasMore = false
              for await (const frame of sessionsService.searchStream({ query: normalizedQuery, archived: 'include' }, controller.signal)) {
                if (controller.signal.aborted) return
                if (frame?.type === 'matches' && Array.isArray(frame.items)) {
                  items.push(...frame.items)
                  setRemoteSearch({ query: normalizedQuery, status: 'loading', items: [...items], hasMore: false })
                } else if (frame?.type === 'done') {
                  hasMore = frame.hasMore === true
                }
              }
              if (controller.signal.aborted) return
              setRemoteSearch({ query: normalizedQuery, status: 'ready', items, hasMore })
            } catch {
              if (controller.signal.aborted) return
              setRemoteSearch({ query: normalizedQuery, status: 'error', items: [], hasMore: false })
            }
          })()
        }, SEARCH_DEBOUNCE_MS)
        return () => { window.clearTimeout(timer); controller.abort() }
      }, [normalizedQuery, sessionsService])

      // Keep Host shortcuts' `session.rename`, `session.fork`, `session.archive`, `session.toggleRead` working:
      // they live on `ui-workspace` and render via `shell.overlay`.

      // External control handle: lets the shortcut bridge / settings page trigger search/add on the live instance.
      const externalControlsRef = props.controlsRef
      useEffect(() => {
        if (!externalControlsRef) return undefined
        externalControlsRef.current = {
          openSearch: () => {
            setDirOpen(false)
            setDirBusy(false)
            setSearchExpanded(true)
            if (!wide) { setSearchOnExpand(true); expandSidebar?.() }
            else setTimeout(focusSearch, 20)
          },
          requestAdd: () => {
            if (!wide) expandSidebar?.()
            requestAddWorkspaceRef.current?.()
          },
          focusSearch,
        }
      }, [externalControlsRef, wide, expandSidebar, focusSearch])

      const recentHoursRaw = Number(host.state?.settings?.recentHours)
      const recentHours = Number.isFinite(recentHoursRaw) && recentHoursRaw >= 1 ? recentHoursRaw : DEFAULT_RECENT_HOURS

      // Counts for the compact filter chip bar.
      const filterCounts = useMemo(() => {
        const counts = { running: 0, needs: 0, failed: 0, recent: 0, all: 0 }
        const archived = new Set(archivedSessionIds)
        const horizon = now - recentHours * 3_600_000
        for (const id of list?.ids ?? []) {
          const s = list.byId?.[id]
          if (!s || s.blank || s.origin === 'subagent' || s.origin === 'side' || archived.has(id)) continue
          counts.all += 1
          if ((s.updatedAt ?? 0) >= horizon) counts.recent += 1
          const st = statuses instanceof Map ? statuses.get(id) : undefined
          const state = stateOf(st, host.state?.sessions?.[id])
          if (counts[state] !== undefined) counts[state] += 1
        }
        return counts
      }, [list, statuses, archivedSessionIds, host.state?.sessions, now, recentHours])

      const derived = useMemo(() => deriveSwGroups({
        list, workspaces: titledWorkspaces, archivedSessionIds, pinnedSessionIds, statuses,
        tracked: host.state?.sessions, prefs, filter, now, recentHours, watermarks,
        labels: {
          newSession: t('sw.session.new'), untitled: t('sw.unnamed'),
          ungrouped: t('sw.ungrouped'), sessions: t('sw.section.sessions'),
        },
      }), [list, titledWorkspaces, archivedSessionIds, pinnedSessionIds, statuses, host.state?.sessions, prefs, filter, now, recentHours, watermarks, t])

      derivedRef.current = derived
      const swParentKeyMap = useMemo(
        () => computeGroupParentMap(titledWorkspaces, prefs.groupBy === 'workspace-tree'),
        [titledWorkspaces, prefs.groupBy],
      )

      // Persist current blank to front in manual order, matching native's
      // syncSessionOrders effect so first prompt / switching to native keeps it first.
      useEffect(() => {
        if (list?.phase !== 'ready' || prefs.orderBy !== 'manual') return
        if (wsSnapshot?.phase !== undefined && wsSnapshot.phase !== 'ready') return
        if (wsSnapshot?.state !== undefined && wsSnapshot.state === 'loading') return
        const changed = swBlankOrderUpdates(prefs, derived.groups, derived.currentRowId)
        const keys = Object.keys(changed)
        if (keys.length === 0) return
        if (typeof nativeView?.actions?.syncSessionOrders === 'function') {
          nativeView.actions.syncSessionOrders(changed)
        } else if (!nativeView) {
          updatePrefs(current => ({
            ...current,
            sessionOrderByAccount: { ...current.sessionOrderByAccount, ...changed },
          }))
        }
      }, [nativeView, prefs.orderBy, prefs.sessionOrderByAccount, derived.groups, derived.currentRowId, list?.phase, wsSnapshot?.phase, wsSnapshot?.state, updatePrefs])

      const searchResult = useMemo(() => {
        if (normalizedQuery === '') return { items: [], hasMore: false }
        return deriveSwSearch({
          list, workspaces: titledWorkspaces, archivedSessionIds, prefs,
          query: normalizedQuery, remoteItems: remoteSearch.query === normalizedQuery ? remoteSearch.items : [],
          remoteHasMore: remoteSearch.query === normalizedQuery && remoteSearch.hasMore,
        })
      }, [normalizedQuery, list, titledWorkspaces, archivedSessionIds, prefs, remoteSearch])

      const currentMainId = derived.currentRowId

      const notify = useCallback((text, success = false) => {
        setToast({ text, success, seq: Date.now() })
      }, [])

      // Adopt a picked directory path into a Workspace and open a blank session there.
      const adoptDirectory = useCallback(async (path) => {
        setDirError(null)
        try {
          let workspaceId
          if (workspacesService && typeof workspacesService.create === 'function') {
            const created = await workspacesService.create({ path })
            workspaceId = created?.workspaceId
          }
          setDirOpen(false)
          setDirBusy(false)
          if (workspaceId !== undefined) {
            ctx.uiWorkspace.startSession(workspaceId, { clearPreviousDraft: false })
          }
        } catch (err) {
          setDirBusy(false)
          setDirOpen(false)
          setDirError(String(err?.message ?? err))
        }
      }, [ctx, workspacesService])

      function startDirectoryFlow() {
        setDirError(null)
        // `ExternalSlotOutlet` for directoryFlow is mounted continuously; setting `dirOpen`
        // true triggers its own internal rising-edge arming cleanly (no timer race).
        setDirBusy(false)
        setDirOpen(true)
      }

      const requestAddWorkspaceRef = useRef(null)
      const requestAddWorkspace = useCallback(() => {
        if (!flowOccupied) {
          // Fallback to native OS dialog directly if no composed flow is present.
          void ctx.uiWorkspace.pickDirectory().then(path => { if (path) return adoptDirectory(path); return null })
            .catch(err => notify(t('sw.notice.actionFailed', { error: String(err?.message ?? err) })))
          return
        }
        startDirectoryFlow()
      }, [flowOccupied, ctx, notify, t])
      requestAddWorkspaceRef.current = requestAddWorkspace

      // Guard directory flow when occupant unloads mid-pick.
      useEffect(() => {
        if (dirOpen && !flowOccupied) { setDirOpen(false); setDirBusy(false) }
      }, [dirOpen, flowOccupied])

      // Directory flow busy state (tracked from onPicked/onCancel/adopt).
      const onDirPicked = useCallback((path) => {
        setDirBusy(true)
        void adoptDirectory(path)
      }, [adoptDirectory])
      const onDirCancel = useCallback(() => {
        setDirOpen(false)
        setDirBusy(false)
      }, [])
      const onDirError = useCallback((message) => {
        setDirOpen(false)
        setDirBusy(false)
        setDirError(message)
      }, [])

      const openSessionSafe = useCallback((id) => {
        if (archivedSessionIds.includes(id)) { notify(t('sw.notice.archivedOpen')); return }
        ctx.uiWorkspace.openSession(id)
      }, [ctx, archivedSessionIds, notify, t])

      // Find all groups that contain a given session (for reveal).
      const revealInTree = useCallback((sessionId) => {
        const nextExpansion = { ...prefs.groupExpansion }
        const expandFor = (g) => {
          const inSelf = (g.members || []).some(s => s.id === sessionId)
          let childHit = false
          for (const c of g.nestedChildren || []) if (expandFor(c)) childHit = true
          if (inSelf || childHit) nextExpansion[g.key] = true
          return inSelf || childHit
        }
        for (const g of derived.groups) expandFor(g)
        setWatermarks(current => {
          const next = { ...current }
          const findGroup = (gs) => {
            for (const g of gs) {
              const idx = g.members.findIndex(s => s.id === sessionId)
              if (idx >= 0) next[g.key] = Math.max(next[g.key] ?? WATERMARK_BASE, idx + 1, WATERMARK_BASE)
              findGroup(g.nestedChildren)
            }
          }
          findGroup(derived.groups)
          return next
        })
        updatePrefs({ ...prefs, groupExpansion: nextExpansion })
        setRevealSessionId(sessionId)
        setTimeout(() => {
          const el = listAreaRef.current?.querySelector?.(`[data-session-id="${CSS.escape(String(sessionId))}"]`)
          el?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
          setRevealSessionId(undefined)
        }, 80)
      }, [derived.groups, prefs, updatePrefs])

      const actions = useMemo(() => ({
        open: (id) => { ctx.uiWorkspace.openSession(id) },
        archivedOpenNotice: () => notify(t('sw.notice.archivedOpen')),
        startSession: (wsId) => { ctx.uiWorkspace.startSession(wsId) },
        notify,
        unarchive: async (id) => {
          try { await ctx.uiWorkspace.unarchiveSession(id) }
          catch (err) { notify(t('sw.notice.actionFailed', { error: String(err?.message ?? err) })) }
        },
        requestRename: (id, currentTitle) => {
          setDialog({ kind: 'rename-session', sessionId: id })
          setDraft(currentTitle === t('sw.unnamed') ? '' : currentTitle)
          setDialogError(null)
        },
        requestWsRename: (group) => {
          const ws = workspaces.find(w => w.workspaceId === group.workspaceId)
          const stored = typeof ws?.title === 'string' ? ws.title : group.label
          setDialog({ kind: 'rename-workspace', workspaceId: group.workspaceId, storedTitle: stored, label: group.label })
          setDraft(stored)
          setDialogError(null)
        },
        requestWsDelete: (group) => {
          setDialog({ kind: 'delete-workspace', workspaceId: group.workspaceId, label: group.label })
          setDraft('')
          setDialogError(null)
        },
        archiveAll: async (group) => {
          if (!ctx.uiWorkspace || typeof ctx.uiWorkspace.archiveAllSessions !== 'function') return
          try {
            const archived = await ctx.uiWorkspace.archiveAllSessions(group.workspaceId)
            notify(t('sw.notice.archivedAllOk', { count: String(archived?.length ?? 0) }), true)
          } catch (err) {
            const code = err?.rpcError?.code || err?.code
            notify(code === 'workspace/sessions-active'
              ? t('sw.archiveActive.desc', { title: group.label })
              : t('sw.notice.actionFailed', { error: String(err?.message ?? err) }))
          }
        },
        setDragSession,
        setDragWorkspace,
        setDropIndicator,
        clearDropIndicator: () => setDropIndicator(null),
        dropWorkspaceOnWorkspace: (sourceWsId, targetWsId, after) => {
          if (!workspacesService || sourceWsId === targetWsId) return
          const parentMap = computeGroupParentMap(workspaces, prefs.groupBy === 'workspace-tree')
          const anchor = computeWorkspaceReorderAnchor(workspaces, parentMap, sourceWsId, targetWsId, after)
          if (anchor === NO_WORKSPACE_MOVE) return
          void reorderWorkspaceBefore(workspacesService, sourceWsId, anchor).catch(err => {
            notify(t('sw.notice.actionFailed', { error: String(err?.message ?? err) }))
          })
        },
        dropSessionOnRow: (sourceId, targetRow, after) => {
          // Reorder only within the same account (group key) and partition (pinned vs ordinary).
          if (targetRow.blank || sourceId === targetRow.id) return
          const sourceGroupKey = dragSession?.groupKey
          if (sourceGroupKey !== undefined && sourceGroupKey !== targetRow.groupKey) {
            // Cross-group move: assign to target workspace if it's a real workspace, else manual order in target account.
            const targetGroup = findGroupByKey(derived.groups, targetRow.groupKey)
            actions.moveSessionToWorkspace(sourceId, targetGroup, 'manual', prefs.sessionOrderByAccount, targetRow, after)
            return
          }
          const group = findGroupByKey(derived.groups, targetRow.groupKey)
          const allMembers = (group?.members ?? []).map(r => r.id)
          const saved = prefs.sessionOrderByAccount?.[targetRow.groupKey]
          const byId = list.byId || {}
          const ordered = prefs.orderBy === 'manual'
            ? swReconcileManualOrder(allMembers, saved, byId, new Set(pinnedSessionIds), new Set(archivedSessionIds))
            : swOrderByRecency(allMembers, byId)
          // Respect partition boundaries (pinned with pinned, ordinary with ordinary) like native.
          const pinned = !archivedSessionIds.includes(sourceId) && pinnedSessionIds.includes(sourceId)
          const next = ordered.filter(id => id !== sourceId)
          let targetIdx = next.indexOf(targetRow.id)
          if (targetIdx < 0) return
          const targetIsPinned = !archivedSessionIds.includes(targetRow.id) && pinnedSessionIds.includes(targetRow.id)
          if (pinned !== targetIsPinned) {
            // Move to edge of matching partition instead of crossing.
            if (pinned) {
              // Place right after last pinned (or at front after blank).
              let insertAt = 0
              while (insertAt < next.length) {
                const cid = next[insertAt]
                const isBlank = byId[cid]?.blank === true
                const isPinned = !archivedSessionIds.includes(cid) && pinnedSessionIds.includes(cid)
                if (!isBlank && !isPinned) break
                insertAt += 1
              }
              next.splice(insertAt, 0, sourceId)
            } else {
              // Place right before first pinned? Ordinary goes after pinned block.
              let insertAt = next.length
              while (insertAt > 0) {
                const cid = next[insertAt - 1]
                const isPinned = !archivedSessionIds.includes(cid) && pinnedSessionIds.includes(cid)
                if (isPinned) break
                insertAt -= 1
              }
              next.splice(insertAt, 0, sourceId)
            }
          } else {
            if (after) targetIdx += 1
            next.splice(targetIdx, 0, sourceId)
          }
          persistSessionOrder(targetRow.groupKey, next)
        },
        moveSessionToWorkspace: (sessionId, targetGroup, orderBy, savedOrders, targetRow, after) => {
          if (!targetGroup || targetGroup.workspaceId === undefined) {
            // Ungrouped drop: only local manual order update in ungrouped account.
            persistSessionOrder(UNGROUPED_KEY, (targetGroup?.members ?? []).map(r => r.id).filter(id => id !== sessionId).concat([sessionId]))
            return
          }
          const memberIds = (targetGroup.members ?? []).map(r => r.id).filter(id => id !== sessionId)
          let anchorId = undefined
          if (targetRow !== undefined && memberIds.includes(targetRow.id)) {
            const idx = memberIds.indexOf(targetRow.id)
            anchorId = after ? memberIds[idx + 1] : targetRow.id
          }
          const beforeArg = anchorId
          if (workspacesService && typeof workspacesService.insertSessionBefore === 'function') {
            Promise.resolve(workspacesService.insertSessionBefore(targetGroup.workspaceId, sessionId, beforeArg)).catch(err => {
              notify(t('sw.notice.actionFailed', { error: String(err?.message ?? err) }))
            })
          }
          // Update local manual account mirror too so manual view reflects immediately.
          const nextOrder = [...memberIds]
          let insertAt = beforeArg !== undefined ? nextOrder.indexOf(beforeArg) : nextOrder.length
          if (insertAt < 0) insertAt = nextOrder.length
          nextOrder.splice(insertAt, 0, sessionId)
          persistSessionOrder(targetGroup.workspaceId, nextOrder, false)
        },
      }), [ctx, list, derived.groups, dragSession, prefs, workspaces, pinnedSessionIds, archivedSessionIds, notify, t])

      function persistSessionOrder(accountKey, order) {
        updatePrefs(current => {
          const allAccounts = {}
          // Rebuild all accounts' current orders snapshot when switching from updated to manual,
          // preserving any pre-existing saved orders for accounts not on screen.
          if (current.orderBy !== 'manual') {
            const collect = (gs) => { for (const g of gs) { allAccounts[g.key] = (g.members || []).map(r => r.id); collect(g.nestedChildren || []) } }
            collect(derived.groups)
          }
          const sessionOrderByAccount = { ...current.sessionOrderByAccount, ...allAccounts, [accountKey]: [...order] }
          return { ...current, orderBy: 'manual', sessionOrderByAccount }
        })
      }

      const findGroupByKey = (groups, key) => {
        for (const g of groups) {
          if (g.key === key) return g
          const sub = findGroupByKey(g.nestedChildren || [], key)
          if (sub) return sub
        }
        return undefined
      }

      const closeDialog = useCallback(() => {
        if (busy) return
        setDialog(null)
        setDialogError(null)
      }, [busy])

      const submitDialog = useCallback(async () => {
        if (dialog === null || busy) return
        setBusy(true)
        setDialogError(null)
        try {
          if (dialog.kind === 'rename-session') {
            const trimmed = String(draft ?? '').trim()
            if (trimmed !== '') {
              const res = await ctx.sessions.using(dialog.sessionId, { source: 'workspaceOperation' },
                ref => ref.binding.session.rename(trimmed))
              if (res && typeof res === 'object' && res.ok === false) throw new Error(res.error?.message || 'rename failed')
            }
            setDialog(null)
          } else if (dialog.kind === 'rename-workspace') {
            const trimmed = String(draft ?? '').trim()
            if (trimmed !== '' && workspacesService) await workspacesService.rename(dialog.workspaceId, trimmed)
            setDialog(null)
            notify(t('sw.notice.wsRenamed'), true)
          } else if (dialog.kind === 'delete-workspace') {
            if (workspacesService) await workspacesService.delete(dialog.workspaceId)
            setDialog(null)
            notify(t('sw.notice.wsDeleted'), true)
          } else if (dialog.kind === 'archive-active') {
            await ctx.uiWorkspace.archiveSession(dialog.sessionId, { stopActivity: true })
            setDialog(null)
          }
        } catch (err) {
          setDialogError(String(err?.message ?? err))
        } finally {
          setBusy(false)
        }
      }, [dialog, busy, draft, ctx, workspacesService, notify, t])

      // Native hover archive/pin buttons come from `sidebar.workspaces.session.row.action`
      // (rendered through ExternalSlotOutlet) and use shell.overlay confirmations.
      // The shared contextMenu popup (⋯ and right-click) renders the native menu overlay
      // in shell.overlay as well. Track its opener id so the triggering ⋯ keeps its open style.
      const cmOpenerId = useContextMenuOpenerId(ctx)
      void cmOpenerId

      // View options menu items.
      const viewMenuItems = useMemo(() => {
        const groupSub = ['workspace', 'workspace-tree', 'flat'].map(mode => ({
          id: `group:${mode}`, label: t(`sw.view.group.${mode}`), current: prefs.groupBy === mode,
        }))
        const orderSub = ['updated', 'manual'].map(mode => ({
          id: `order:${mode}`, label: t(`sw.view.order.${mode}`), current: prefs.orderBy === mode,
        }))
        const archiveSub = ['default', 'show', 'only'].map(mode => ({
          id: `archive:${mode}`, label: t(`sw.view.archive.${mode}`), current: prefs.archivedFilter === mode,
        }))
        return [
          { type: 'label', id: 'lbl-group', text: t('sw.view.groupBy') },
          ...groupSub.map(item => ({ ...item, label: item.label })),
          { type: 'separator', id: 'sep-order' },
          { type: 'label', id: 'lbl-order', text: t('sw.view.orderBy') },
          ...orderSub,
          { type: 'separator', id: 'sep-arch' },
          { type: 'label', id: 'lbl-arch', text: t('sw.view.archived') },
          ...archiveSub,
          { type: 'separator', id: 'sep-tools' },
          { id: 'expand-all', label: t('sw.expandAll') },
          { id: 'collapse-all', label: t('sw.collapseAll') },
          { id: 'open-settings', label: t('sw.pet.settings') },
          { id: 'switch-native', label: t('sw.view.nativeReset'), icon: h(IconCloseFillRegular, { size: 12 }) },
        ]
      }, [prefs.groupBy, prefs.orderBy, prefs.archivedFilter, t])

      const onViewMenuSelect = useCallback((id) => {
        if (id.startsWith('group:')) {
          const mode = id.slice(6)
          updatePrefs(current => ({ ...current, groupBy: mode }))
          return // Keep menu open like a settings menu? Native closes; close for clarity:
        }
        if (id.startsWith('order:')) {
          const mode = id.slice(6)
          updatePrefs(current => {
            if (mode === current.orderBy) return current
            const initOrders = {}
            for (const g of derived.groups) initOrders[g.key] = (g.members || []).map(r => r.id)
            return {
              ...current, orderBy: mode,
              sessionOrderByAccount: mode === 'manual' ? { ...current.sessionOrderByAccount, ...initOrders } : {},
            }
          })
        } else if (id.startsWith('archive:')) {
          const mode = id.slice(8)
          updatePrefs(current => ({ ...current, archivedFilter: mode }))
        } else if (id === 'expand-all' || id === 'collapse-all') {
          const expand = id === 'expand-all'
          updatePrefs(current => {
            const nextExpansion = { ...current.groupExpansion }
            const walk = (groups) => { for (const g of groups) { nextExpansion[g.key] = expand; walk(g.nestedChildren || []) } }
            walk(derived.groups)
            return { ...current, groupExpansion: nextExpansion }
          })
        } else if (id === 'open-settings') {
          setSettingsOpen(true)
        } else if (id === 'switch-native') {
          setMenuOpen(false)
          void Promise.resolve(bridge.saveSettings({ takeoverWorkspace: false })).then(res => {
            if (res && res.ok === false) notify(t('takeover.saveFailed', { error: res.error || '' }))
          }).catch(err => notify(t('takeover.saveFailed', { error: String(err?.message ?? err) })))
          return
        }
        setMenuOpen(false)
      }, [updatePrefs, derived.groups, bridge])

      // Render the directory flow hole via ExternalSlotOutlet (passing DirectoryFlowOwnerProps).
      // Props of ExternalSlotOutlet include `renderFactorySlot` from hostProps; DirectoryFlowOutlet (the occupant)
      // only needs `{ open, busy, onPicked, onCancel, onError, renderFactorySlot }` which buildExternalEntryProps passes.
      const directoryFlowNode = flowOccupied ? h(ExternalSlotOutlet, {
        slotKey: 'sidebar.workspaces.directoryFlow',
        ownerProps: {
          open: dirOpen, busy: dirBusy, onPicked: onDirPicked, onCancel: onDirCancel, onError: onDirError,
        },
        hostProps: props,
        ctx,
      }) : null

      // Rail state: two 36px icon buttons (search, add).
      if (!wide) {
        return h('div', { className: 'sbws-root sbws-rail' },
          h('style', null, `${STYLE}${SIDEBAR_STYLE}`),
          h(SwIconButton, { label: t('sw.search.sessions'), className: 'sbws-railbtn', onClick: openSearch },
            IconSearchOutlineRegular ? h(IconSearchOutlineRegular, { size: 17 }) : h('span', null, 'S')),
          h(SwIconButton, {
            label: t('sw.add.workspace'), className: 'sbws-railbtn', onClick: requestAddWorkspace,
          }, h(IconPlusOutlineRegular, { size: 17 })),
          directoryFlowNode)
      }

      const showChips = !searchExpanded || query === ''
      const allCollapsed = derived.groups.length > 0 && derived.groups.every(g => !g.expanded)
      const toggleExpandAll = () => {
        updatePrefs(current => {
          const next = { ...current.groupExpansion }
          const walk = (gs) => { for (const g of gs) { next[g.key] = allCollapsed; walk(g.nestedChildren || []) } }
          walk(derived.groups)
          return { ...current, groupExpansion: next }
        })
      }
      const toggleGroupExpand = (key, expanded, childGroups) => {
        if (!expanded) {
          // Folding a workspace resets its watermark and its nested children's watermarks.
          setWatermarks(current => {
            const next = { ...current }
            const reset = (gs) => {
              for (const g of gs) {
                if (g.key === key) {
                  delete next[g.key]
                  for (const c of g.nestedChildren) { delete next[c.key]; reset([c]) }
                } else reset(g.nestedChildren)
              }
            }
            reset(derived.groups)
            return next
          })
        }
        // Native GroupProjectRow.toggle: only the clicked row's expansion changes;
        // collapsing merely hides children without overwriting their own state.
        updatePrefs(current => ({ ...current, groupExpansion: { ...current.groupExpansion, [key]: expanded } }))
      }

      const searchHasActiveResults = normalizedQuery !== ''
      const searchEmpty = searchHasActiveResults && searchResult.items.length === 0

      return h('div', {
        className: `sbws-root sbws-wide${searchExpanded ? ' sbws-searching' : ''}`,
        ref: props.rootRef,
      },
        h('style', null, `${STYLE}${SIDEBAR_STYLE}`),
        // 36px section toolbar
        h('div', {
          className: 'sbws-head',
          'data-sidebar-workspace-header': '',
          ref: searchRootRef,
        },
          searchExpanded
            ? h('div', { style: { display: 'flex', alignItems: 'center', flex: '1 1 auto', minWidth: 0, height: 32 } },
              h('div', { className: 'sbws-searchbox', style: { width: '100%' } },
                IconSearchOutlineRegular ? h(IconSearchOutlineRegular, { size: 14 }) : null,
                h('input', {
                  ref: searchInputRef,
                  className: 'sbws-searchinput',
                  value: query,
                  placeholder: t('sw.search.placeholder'),
                  'aria-label': t('sw.search.sessions'),
                  onChange: (e) => setQuery(e.target.value),
                  onKeyDown: (e) => {
                    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSearch() }
                    else if (e.key === 'Enter' && searchResult.items.length > 0) {
                      e.preventDefault()
                      const first = searchResult.items[0]
                      if (first.archived) notify(t('sw.notice.archivedOpen'))
                      else { openSessionSafe(first.id); setRevealSessionId(first.id); closeSearch() }
                    }
                  },
                }),
                query !== '' ? h('button', {
                  type: 'button', className: 'sbws-searchclear', 'aria-label': t('sw.search.clear'),
                  onClick: () => { setQuery(''); focusSearch() },
                }, h(IconCloseFillRegular, { size: 12 })) : null))
            : h('div', { className: 'sbws-titlewrap' },
              h('h2', { className: 'sbws-title' }, prefs.groupBy === 'flat' ? t('sw.section.sessions') : t('sw.section.workspaces')),
              filterCounts.needs > 0
                ? h('button', {
                  type: 'button', className: 'sbws-headwarn', title: t('filter.needs'),
                  onClick: () => setFilter(current => (current === 'needs' ? 'all' : 'needs')),
                }, String(filterCounts.needs))
                : (filterCounts.failed > 0
                  ? h('button', {
                    type: 'button', className: 'sbws-headwarn sbws-err', title: t('filter.failed'),
                    onClick: () => setFilter(current => (current === 'failed' ? 'all' : 'failed')),
                  }, String(filterCounts.failed)) : null)),
          h('div', { className: 'sbws-headactions' },
            !searchExpanded
              ? h(SwIconButton, {
                label: allCollapsed ? t('sw.expandAll') : t('sw.collapseAll'),
                className: 'sbws-expandallbtn',
                onClick: toggleExpandAll,
                disabled: derived.groups.length === 0,
              }, IconChevronsUpDownOutlineRegular
                ? h(IconChevronsUpDownOutlineRegular, { size: 15 })
                : h('span', { 'aria-hidden': true }, '↕'))
              : null,
            !searchExpanded
              ? h(SwIconButton, { label: t('sw.search.sessions'), onClick: openSearch },
                IconSearchOutlineRegular ? h(IconSearchOutlineRegular, { size: 15 }) : h('span', null, '⌕'))
              : h(SwIconButton, { label: t('sw.search.close'), onClick: closeSearch },
                h(IconCloseFillRegular, { size: 13 })),
            !searchExpanded
              ? h('span', { style: { display: 'inline-flex' } },
                h(Menu, {
                  open: menuOpen,
                  anchor: h('button', {
                    ref: viewButtonRef,
                    type: 'button',
                    className: `sbws-iconbtn${menuOpen || filter !== 'all' || prefs.archivedFilter !== 'default' ? ' sbws-on' : ''}`,
                    'aria-label': t('sw.view.options'),
                    'aria-haspopup': 'menu',
                    'aria-expanded': menuOpen,
                    title: t('sw.view.options'),
                    onClick: () => setMenuOpen(v => !v),
                  }, h(IconSlidersTwoOutlineRegular, { size: 15 })),
                  items: viewMenuItems,
                  onSelect: onViewMenuSelect,
                  onClose: () => setMenuOpen(false),
                  portal: true,
                  autoFocus: true,
                  align: 'end',
                  side: 'bottom',
                  selection: 'check',
                  selectedIds: [
                    `group:${prefs.groupBy}`,
                    `order:${prefs.orderBy}`,
                    `archive:${prefs.archivedFilter}`,
                  ],
                  className: 'sbws-viewmenu',
                }))
              : null,
            h(SwIconButton, {
              label: t('sw.add.workspace'), onClick: requestAddWorkspace, disabled: dirBusy,
            }, h(IconPlusOutlineRegular, { size: 16 })))),

        // Compact board status filter chips: icon + count so the row never wraps or overflows.
        !searchExpanded ? h('div', { className: 'sbws-chips', role: 'group', 'aria-label': t('sw.view.boardFilter') },
          FILTERS.map(key => h(SwIconChip, {
            key,
            filterKey: key,
            active: filter === key,
            label: `${t(`filter.${key}`)} (${String(filterCounts[key] ?? 0)})`,
            count: filterCounts[key] ?? 0,
            onClick: () => setFilter(key),
          })))
          : null,

        // Main scrolling list area
        h('div', {
          className: 'sbws-listarea',
          ref: listAreaRef,
          'data-sidebar-list-area': '',
          onDragLeave: (e) => { if (e.currentTarget === e.target) setDropIndicator(null) },
        },
          dirError ? h('div', { className: 'sbws-inline-error', role: 'alert' },
            h('div', null, dirError),
            h('button', {
              type: 'button', className: 'sbws-morebtn', style: { paddingLeft: 0 },
              onClick: () => { setDirError(null); requestAddWorkspace() },
            }, t('pet.retry'))) : null,

          // Search results view
          searchHasActiveResults
            ? h('div', { className: 'sbws-srchwrap' },
              remoteSearch.status === 'error' && remoteSearch.query === normalizedQuery
                ? h('div', { style: { padding: '6px 12px', fontSize: 11, color: 'var(--dsw-alias-state-warn-primary)', lineHeight: 16 } },
                  h('span', null, t('sw.search.errorHint')))
                : null,
              h('div', { className: 'sbws-srchhead' },
                h('span', null, remoteSearch.status === 'loading' ? t('sw.search.searching') : `${searchResult.items.length}`),
                (searchResult.hasMore || remoteSearch.hasMore)
                  ? h('span', null, t('sw.search.more')) : null),
              searchEmpty
                ? h('div', { className: 'sbws-empty' },
                  h('div', { className: 'sbws-empty-icon' }, IconSearchOutlineRegular ? h(IconSearchOutlineRegular, { size: 22 }) : null),
                  h('h3', null, t('sw.search.empty')))
                : searchResult.items.map(item => {
                  const s = list.byId?.[item.id]
                  const summaryStatus = s ? (statuses instanceof Map ? statuses.get(item.id) : undefined) : undefined
                  const st = s ? stateOf(summaryStatus, host.state?.sessions?.[item.id]) : 'idle'
                  const rowObj = {
                    id: item.id, title: item.title, groupKey: '__search__', state: st,
                    blank: false, pinned: pinnedSessionIds.includes(item.id), archived: item.archived,
                    unread: summaryStatus?.completionUnread === true, canReorder: false, updatedAt: item.updatedAt,
                  }
                  return h('div', {
                    key: item.id, className: `sbws-row sbws-${st}${item.archived ? ' sbws-archived' : ''}`,
                    style: { height: item.snippet ? 46 : 32 },
                    'data-session-id': item.id,
                    onClick: () => {
                      if (item.archived) { notify(t('sw.notice.archivedOpen')); return }
                      closeSearch()
                      revealInTree(item.id)
                      openSessionSafe(item.id)
                    },
                    ...({ onContextMenu: (e) => {
                      const cm = ctx.get('contextMenus')
                      if (cm && typeof cm.open === 'function') {
                        e.preventDefault()
                        cm.open({ kind: 'session', value: { sessionId: item.id, displayTitle: item.title } }, { x: e.clientX, y: e.clientY })
                      }
                    } }),
                  },
                  h('span', { className: 'sbws-lead' }, swRowIndicator(rowObj, t)),
                  h('div', { style: { flex: '1 1 auto', minWidth: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' } },
                    h('div', { className: 'sbws-srchtitle' },
                      h('span', { className: 'sbws-title-text' }, item.title),
                      item.workspace ? h('span', { className: 'sbws-srchws' }, item.workspace) : null),
                    item.snippet ? h('div', { className: 'sbws-srchsnippet' }, item.snippet) : null),
                  item.archived
                    ? h('button', {
                      type: 'button', className: 'sbws-unarchive',
                      onClick: (e) => { e.stopPropagation(); actions.unarchive(item.id) },
                    }, t('sw.restore'))
                    : h('span', { className: 'sbws-time' }, swTimeLabel(item.updatedAt, now, t)))
                }))
            : null,

          // Normal browsing body
          !searchHasActiveResults
            ? (derived.groups.length === 0
              ? h('div', { className: 'sbws-empty' },
                h('div', { className: 'sbws-empty-icon' }, h(IconFolderCloseRegular, { size: 24 })),
                h('h3', null, prefs.archivedFilter === 'only' ? t('sw.empty.archived') : (filter !== 'all' ? t('sw.empty.filtered') : t('sw.empty.title'))),
                prefs.archivedFilter === 'only' || filter !== 'all'
                  ? h('button', {
                    type: 'button', className: 'sbws-morebtn', style: { paddingLeft: 0, textAlign: 'center' },
                    onClick: () => {
                      if (filter !== 'all') setFilter('all')
                      else updatePrefs(cur => ({ ...cur, archivedFilter: 'default' }))
                    },
                  }, t('sw.showArchivedAll'))
                  : h('p', null, t('sw.empty.body')))
              : h(HoverCardGroup ? HoverCardGroup : React.Fragment, { as: 'div' },
                derived.groups.map(group => h(SwWorkspaceGroup, {
                  key: `g:${group.key}`,
                  group,
                  depth: 0,
                  prefs,
                  t,
                  ctx,
                  now,
                  home: undefined,
                  suppressSelected: panelInfo?.activePanelId !== null,
                  hostProps: props,
                  actions,
                  workspacesService,
                  useSessionAccess,
                  useWorkspaceAccess,
                  dropIndicator,
                  dragSession,
                  dragWorkspace,
                  parentKeyByGroup: swParentKeyMap,
                  currentRowId: currentMainId,
                  contextMenuOpenerId: cmOpenerId,
                  watermarks,
                  onToggleExpand: toggleGroupExpand,
                  onShowMore: (key) => setWatermarks(cur => ({ ...cur, [key]: (cur[key] ?? WATERMARK_BASE) + 5 })),
                  onShowLess: (key) => setWatermarks(cur => {
                    const next = { ...cur }
                    delete next[key]
                    return next
                  }),
                })))) : null),


        // Directory flow (native chooser or browse dialog, renderless or portaled)
        directoryFlowNode,

        // Rename / delete dialogs
        h(SwFormDialog, {
          dialog, busy, error: dialogError, draft, setDraft,
          onClose: closeDialog, onSubmit: submitDialog, workspaces, t,
        }),

        // Reminder settings modal (opened from the 视图与筛选 menu)
        h(ReminderSettingsModal, {
          open: settingsOpen,
          settings: host.state?.settings,
          t,
          onSave: (next) => bridge.saveSettings(next),
          onClose: () => setSettingsOpen(false),
        }),

        // Toast (portaled by primitive)
        toast ? h(Toast, {
          key: toast.seq, text: toast.text, tone: toast.success ? 'success' : undefined,
          onDone: () => setToast(current => (current?.seq === toast.seq ? null : current)),
        }) : null)
    }

    const TAKEOVER_LOCAL_CACHE_KEY = 'session-board.takeoverWorkspace'

    function readCachedTakeover() {
      try {
        if (typeof localStorage === 'undefined') return true
        const value = localStorage.getItem(TAKEOVER_LOCAL_CACHE_KEY)
        return value === null ? true : value !== 'false'
      } catch { return true }
    }

    function writeCachedTakeover(enabled) {
      try { if (typeof localStorage !== 'undefined') localStorage.setItem(TAKEOVER_LOCAL_CACHE_KEY, enabled ? 'true' : 'false') } catch { /* noop */ }
    }

    /**
     * Locate the shadowed native `priority: 0` entry in `sidebar.workspaces`
     * and extract its private shortcut state observable (`workspaceShortcuts`).
     * Subscribing to it receives `session.search` and `workspace.add` commands
     * regardless of how they were dispatched (DOM keys, Electron native menu
     * accelerators, custom keybindings, or another plugin), after native's own
     * conflict/modal/permission guards have already run.
     */
    function findNativeWorkspaceShortcutsSource(ctx) {
      try {
        const entries = ctx.slots.entries('sidebar.workspaces') || []
        for (const entry of entries) {
          if ((entry.options?.priority ?? 0) !== 0 || typeof entry.inject !== 'function') continue
          const face = entry.inject()
          const source = face?.hooks?.workspaceShortcuts
          if (source && typeof source.subscribe === 'function' && typeof source.getSnapshot === 'function') {
            return source
          }
        }
      } catch (err) {
        try { console.warn('session-board: could not read native workspaceShortcuts source', err) } catch { /* noop */ }
      }
      return null
    }

    /**
     * Manages the priority -10 occupant of `sidebar.workspaces` and the bridge
     * from native workspace shortcut requests to our browser controls.
     */
    function createTakeoverController(ctx, bridge, t) {
      let active = false
      let disposed = false
      let disposeSlot = null
      let disposeShortcutBridge = null
      const controlsRef = { current: null }
      const listeners = new Set()

      const notify = () => {
        for (const fn of [...listeners]) { try { fn(active) } catch { /* noop */ } }
      }

      const startShortcutBridge = () => {
        disposeShortcutBridge?.()
        disposeShortcutBridge = null
        const source = findNativeWorkspaceShortcutsSource(ctx)
        if (!source) return
        let lastSearchRequest = Number(source.getSnapshot()?.searchRequest ?? 0) || 0
        let lastSnap = source.getSnapshot()
        const off = source.subscribe(() => {
          if (!active || disposed) return
          const snap = source.getSnapshot()
          if (!snap || snap === lastSnap) return
          lastSnap = snap
          const searchReq = Number(snap.searchRequest ?? 0) || 0
          if (searchReq !== lastSearchRequest) {
            lastSearchRequest = searchReq
            controlsRef.current?.openSearch?.()
          }
          if (snap.addRequested === true) {
            // Forward to our own directory flow and clear the native flag via its store action
            // (if accessible), or simply consume each transition to true / repeated requests.
            if (controlsRef.current?.requestAdd) {
              controlsRef.current.requestAdd()
            }
          }
        })
        // Allow addRequested repeated clicks to re-trigger even if value stayed true:
        // native `controls.add()` sets a NEW state object on every call, and our
        // reference check above (`snap === lastSnap`) already fires on each call.
        disposeShortcutBridge = off
      }

      const reconcile = () => {
        if (disposed) return
        const settings = bridge.getSnapshot().state?.settings
        const desired = settings?.takeoverWorkspace !== undefined ? settings.takeoverWorkspace !== false : readCachedTakeover()
        writeCachedTakeover(desired)
        if (desired === active) return
        if (desired) {
          active = true
          disposeSlot = ctx.slots.inject('sidebar.workspaces', () => ctx.slots.register({
            name: 'sidebar.workspaces',
            priority: -10,
            locale: NS,
            inject: () => ({ bridge, ctx, controlsRef }),
          }, SidebarTakeoverRoot))
          startShortcutBridge()
        } else {
          active = false
          controlsRef.current = null
          disposeShortcutBridge?.()
          disposeShortcutBridge = null
          const dispose = disposeSlot
          disposeSlot = null
          if (dispose) { try { dispose() } catch (err) { console.warn('session-board: takeover dispose failed', err) } }
        }
        notify()
      }

      return {
        getActive: () => active,
        controls: controlsRef,
        subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
        start: () => {
          ctx.effect(() => {
            const unsubBridge = bridge.subscribe(reconcile)
            reconcile()
            return () => {
              unsubBridge()
              disposeShortcutBridge?.()
              disposeShortcutBridge = null
              disposed = true
              controlsRef.current = null
              active = false
              if (disposeSlot) {
                const d = disposeSlot
                disposeSlot = null
                try { d() } catch { /* already torn down */ }
              }
            }
          }, 'session-board: sidebar workspace takeover')
          return reconcile
        },
        reconcileNow: reconcile,
      }
    }

    /** Hook bound into components that show a live "take over" switch. */
    function useTakeoverState(takeoverCtl) {
      const [active, setActive] = useState(() => takeoverCtl?.getActive?.() ?? true)
      useEffect(() => {
        if (!takeoverCtl) return undefined
        setActive(takeoverCtl.getActive())
        return takeoverCtl.subscribe(next => setActive(next))
      }, [takeoverCtl])
      return active
    }

    /**
     * Non-abdicating crash guard around our sidebar browser: if an unexpected render
     * error occurs, keep our slot entry alive and show an inline recovery card with a
     * one-click "restore native workspaces" button instead of abdicating to priority 0.
     */
    class SidebarCrashGuard extends ComponentBase {
      constructor(props) {
        super(props)
        this.state = { error: null }
      }
      static getDerivedStateFromError(error) {
        return { error: error instanceof Error ? (error.stack || error.message) : String(error) }
      }
      componentDidCatch(error) {
        try { console.error('session-board: sidebar takeover render crashed (kept mounted in recovery mode)', error) } catch { /* noop */ }
      }
      render() {
        if (this.state.error === null) return this.props.children
        const { bridge, t } = this.props
        return h('div', { style: { padding: 12, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12, color: 'var(--dsw-alias-label-primary)' }, 'data-sbws-error': '' },
          h('div', { style: { fontWeight: 600 } }, t('sw.crash.title')),
          h('pre', { style: { margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: 10, color: 'var(--dsw-alias-state-error-primary)', maxHeight: 180, overflow: 'auto' } }, String(this.state.error)),
          h('div', { style: { display: 'flex', gap: 8 } },
            h('button', {
              type: 'button', className: 'sb-gear',
              onClick: () => this.setState({ error: null }),
            }, t('pet.retry')),
            h('button', {
              type: 'button', className: 'sb-gear',
              onClick: () => { void bridge.saveSettings({ takeoverWorkspace: false }) },
            }, t('sw.view.nativeReset'))))
      }
    }

    function SidebarTakeoverRoot(props) {
      return h(SidebarCrashGuard, props, h(SidebarWorkspaceBrowser, props))
    }

    /** Required client services: slots, copy, the Session status table, and Session opening. */
    const inject = [
      'slots', 'locale', 'uiSession', 'uiSession:sessionStatus', 'uiWorkspace', 'sessions', 'workspaces', 'shortcuts',
    ]
    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'session-board: dictionaries')
      const t = ctx.locale.bind(NS)
      const bridge = createHostBridge()
      ctx.effect(() => {
        bridge.start()
        return () => { bridge.stop() }
      }, 'session-board: Host state polling')
      const takeoverCtl = createTakeoverController(ctx, bridge, t)
      takeoverCtl.start()
      ctx.effect(() => {
        // A navigation intent remains pending until its result is posted. A
        // page reload therefore retries rather than losing the user's click.
        const settled = new Set()
        return bridge.subscribe(() => {
          const snapshot = bridge.getSnapshot().state
          if (snapshot === null || snapshot === undefined) return
          const request = snapshot.openRequest
          const id = typeof request?.requestId === 'string' ? request.requestId : ''
          if (id === '' || settled.has(id) || typeof request.sessionId !== 'string' || request.sessionId === '') return
          settled.add(id)
          if (settled.size > 100) settled.delete(settled.values().next().value)
          const acknowledge = (ok, error) => {
            void fetch('session-board/open-result', {
              method: 'POST',
              headers: { 'content-type': 'application/json', accept: 'application/json' },
              credentials: 'same-origin',
              body: JSON.stringify({ requestId: id, ok, error }),
            }).catch(() => {})
          }
          void Promise.resolve()
            .then(() => ctx.uiWorkspace.openSession(request.sessionId))
            .then(() => { acknowledge(true, '') })
            .catch((error) => {
              const message = error instanceof Error ? error.message : String(error)
              try { console.warn('session-board: desktop pet navigation failed', error) } catch { /* no console */ }
              acknowledge(false, message || t('pet.openFailed'))
            })
        })
      }, 'session-board: desktop pet navigation')
      ctx.effect(() => {
        if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return () => {}
        const onGesture = () => { unlockAudio() }
        window.addEventListener('pointerdown', onGesture, { passive: true })
        window.addEventListener('keydown', onGesture)
        return () => {
          window.removeEventListener('pointerdown', onGesture)
          window.removeEventListener('keydown', onGesture)
          try { audioContext?.close?.() } catch { /* best-effort */ }
          audioContext = null
        }
      }, 'session-board: audio unlock')
      const panel = {
        openSession: (id) => { ctx.uiWorkspace.openSession(id) },
        markRead: async (id) => {
          try {
            await ctx.uiSession.sessionStatus.mark(id, false)
          } catch {
            // A refused mark leaves the reminder in place; the next status fact repaints the row.
          }
        },
        /** Pin or unpin one Session through the workspace service. */
        setPinned: async (id, pinned) => {
          if (pinned === true) await ctx.uiWorkspace.unpinSession(id)
          else await ctx.uiWorkspace.pinSession(id)
        },
        /** Archive one Session; the Host refuses while work is running. */
        archive: async (id) => {
          await ctx.uiWorkspace.archiveSession(id)
        },
        /** Fork one Session, keeping the source as it is. */
        fork: async (id) => {
          await ctx.uiWorkspace.forkSession(id, undefined, { allowMigration: false })
        },
        /** Toggle the shared reading mark for one Session. */
        setUnread: async (id, unread) => {
          await ctx.uiSession.sessionStatus.mark(id, unread)
        },
        /** Copy a Session id, the same value the sidebar's menu copies. */
        copyId: async (id) => {
          await writeClipboard(String(id))
        },
        /**
         * Rename one Session through its retained Session face, which appends
         * the durable `session/title` record the sidebar's rename also writes.
         * @returns the accepted title, or undefined when the Host refused.
         */
        rename: async (id, title) => {
          const trimmed = String(title ?? '').trim()
          if (trimmed === '') return undefined
          const result = await ctx.sessions.using(
            id,
            { source: 'workspaceOperation' },
            reference => reference.binding.session.rename(trimmed),
          )
          if (result !== null && typeof result === 'object' && 'ok' in result && result.ok === false) {
            throw new Error(String(result.error?.message ?? 'rename refused'))
          }
          return trimmed
        },
      }
      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist',
        id: PANEL_ID,
        order: 30,
        locale: NS,
        label: () => t('panel'),
      }, BoardIcon))
      ctx.slots.inject('sidebar.panellist.trailing', () => ctx.slots.register({
        name: 'sidebar.panellist.trailing',
        id: PANEL_ID,
        locale: NS,
        inject: () => ({ bridge }),
      }, SessionBoardBadge))
      ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main',
        key: PANEL_ID,
        locale: NS,
        // The panel reads its mutation verbs from `actions`, so they must be
        // grouped under that key; spreading them flat left `actions` undefined
        // and every row-menu command threw before reaching a service.
        inject: () => ({ ...panel, actions: panel, bridge, takeoverCtl, ctx }),
      }, SessionBoardPanel))
      ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay',
        id: 'session-board.reminder',
        order: 20,
        locale: NS,
        inject: () => ({ bridge, openSession: panel.openSession }),
      }, ReminderOverlay))
    }

    return { inject, apply }
  },
})
