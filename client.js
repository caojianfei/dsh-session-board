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
 *  - `main` (`key: session-board`) — the board (default filter: running) with
 *    the desktop-pet toggle in its header and an inline reminder-settings form.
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
    const {
      IconPinFillRegular,
      IconPinOutlineRegular,
      IconEditOutlineRegular,
      IconMailReadOutlineRegular,
      IconMailUnreadOutlineRegular,
      IconBranchOutlineRegular,
      IconCopyOutlineRegular,
      IconArchiveOutlineRegular,
    } = require('@deepseek-ai/dsh-client-ui-primitives/client')
    const h = React.createElement
    const { useEffect, useMemo, useRef, useState } = React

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
      'settings.close': '收起',
      'settings.events': '提醒事件',
      'settings.notifyCompleted': '任务完成',
      'settings.notifyFailed': '任务失败或输出达到上限',
      'settings.notifyNeedsHuman': '需要人工处理（工具审批、提问）',
      'settings.channels': '提醒方式与声音',
      'settings.windowsToast': 'Windows 系统通知',
      'settings.windowsToastNote': '即使 DSH 窗口不在前台也能收到；需要 DSH 正在运行。',
      'settings.windowsToastUnavailable': '当前宿主不在 Windows 上，无法使用 Windows 系统通知。',
      'settings.sound': '提醒音效',
      'settings.soundNote': 'DSH 页面在前台且已点击或输入过时由页面播放提示音；否则由 Windows 系统通知播放系统提示音（需开启 Windows 系统通知）。',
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
      'settings.close': 'Close',
      'settings.events': 'Notify me about',
      'settings.notifyCompleted': 'Finished tasks',
      'settings.notifyFailed': 'Failed tasks or output-limit stops',
      'settings.notifyNeedsHuman': 'Needs a person (tool approval, questions)',
      'settings.channels': 'Channels and sound',
      'settings.windowsToast': 'Windows system notification',
      'settings.windowsToastNote': 'Arrives even when the DSH window is in the background; DSH must be running.',
      'settings.windowsToastUnavailable': 'The Host is not on Windows, so Windows notifications are unavailable.',
      'settings.sound': 'Reminder sound',
      'settings.soundNote': 'When the DSH page is in front and has been clicked or typed in, it plays the chime; otherwise the Windows notification plays the system sound (with Windows notifications on).',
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
      'settings.languageNote': 'Applies to system notifications, webhook text, and blocking details only; the page itself follows the DSH language.',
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
    }

    /** Urgency order: blocked on a person first, then failed results that need a
      * decision, then live work, then idle Sessions.
      */
    const RANK = { needs: 0, failed: 1, running: 2, idle: 3 }

    /** Filters lead with the urgent states, then 最近 and 全部. */
    const FILTERS = ['running', 'needs', 'failed', 'recent', 'all']

    /** New boards open on what is executing right now. */
    const DEFAULT_FILTER = 'running'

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
.sb-petwrap { position: relative; display: inline-flex; align-items: center; }
.sb-petbar { display: inline-flex; align-items: center; gap: 8px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); border-radius: 10px; padding: 5px 10px; font-size: 12px; line-height: 18px; }
.sb-petbar.sb-petbusy { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 7%, var(--dsw-alias-bg-layer-1)); border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 32%, transparent); }
.sb-petbar.sb-petfailed { border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 40%, transparent); }
.sb-petinfo { display: inline-flex; align-items: center; gap: 5px; color: var(--dsw-alias-label-secondary); cursor: help; }
.sb-petlabel { font-weight: 500; white-space: nowrap; }
.sb-petstatus { box-sizing: border-box; width: 96px; justify-content: flex-start; font-size: 11px; color: var(--dsw-alias-label-secondary); white-space: nowrap; font-variant-numeric: tabular-nums; display: inline-flex; align-items: center; border-radius: 5px; padding: 1px 3px; }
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
.sb-chiprow { display: flex; flex-wrap: wrap; gap: 6px; padding: 10px 24px; border-bottom: 1px solid var(--dsw-alias-border-l1); }
.sb-chip { appearance: none; border: 1px solid var(--dsw-alias-border-l1); background: transparent; color: var(--dsw-alias-label-secondary); border-radius: 999px; padding: 4px 10px; font: inherit; font-size: 12px; cursor: pointer; font-variant-numeric: tabular-nums; }
.sb-chip:hover { background: var(--dsw-alias-bg-layer-2); }
.sb-chip.sb-on { border-color: var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.sb-chip:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.sb-expandbtn { margin-left: auto; }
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
.sb-settings { padding: 14px 24px 18px; border-bottom: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); }
.sb-settings-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 10px; }
.sb-settings-title { margin: 0; font-size: 13px; font-weight: 600; }
.sb-form { display: flex; flex-direction: column; gap: 12px; }
.sb-fieldset { border: 0; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.sb-legend { padding: 0; margin-bottom: 2px; font-size: 11px; font-weight: 600; color: var(--dsw-alias-label-secondary); }
.sb-check { display: flex; align-items: flex-start; gap: 8px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-primary); cursor: pointer; }
.sb-check input { margin: 3px 0 0; accent-color: var(--dsw-alias-brand-primary); }
.sb-check.sb-disabled { cursor: default; color: var(--dsw-alias-label-secondary); }
.sb-note { font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-secondary); }
.sb-row2 { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 10px 14px; }
.sb-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-primary); }
.sb-field.sb-wide { grid-column: 1 / -1; }
.sb-input { box-sizing: border-box; width: 100%; font: inherit; font-size: 12px; line-height: 18px; padding: 5px 8px; border-radius: 6px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); }
.sb-input:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.sb-input:disabled { opacity: .55; }
.sb-formfoot { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; }
.sb-save { appearance: none; border: 1px solid var(--dsw-alias-brand-primary); background: transparent; color: var(--dsw-alias-brand-primary); border-radius: 6px; padding: 5px 12px; font: inherit; font-size: 12px; line-height: 18px; font-weight: 600; cursor: pointer; }
.sb-save:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent); }
.sb-save:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.sb-save:disabled { opacity: .5; cursor: default; }
.sb-msg-ok { font-size: 12px; line-height: 18px; color: var(--dsw-alias-state-success-primary); }
.sb-msg-err { font-size: 12px; line-height: 18px; color: var(--dsw-alias-state-error-primary); }
@media (max-width: 720px) { .sb-row2 { grid-template-columns: 1fr; } }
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

    /**
     * Resolve the project each Session belongs to, from directories alone.
     *
     * Sessions are often run in a subfolder of a project (`lcti/part1`,
     * `豆包推广/packages/web`). Those folders are not registered Workspaces, so
     * grouping by the leaf directory name would invent a top-level project for
     * every subfolder. Instead a folder is absorbed into its outermost ancestor
     * that is itself meaningful:
     *
     *  1. a registered Workspace containing it, or
     *  2. an ancestor directory that has its own Sessions, or
     *  3. the folder itself when neither applies.
     *
     * Rule 2 is what merges `lcti/part1` into `lcti`: the parent holds Sessions
     * of its own, so the child is one of its folders. A folder whose parent has
     * no Sessions of its own stays its own project, so unrelated siblings are
     * never merged into one bucket.
     *
     * @returns project resolver over one Workspace snapshot and Session list.
     */
    function createProjectResolver(workspaces, list, t) {
      const registered = []
      for (const item of workspaces?.items ?? []) {
        if (typeof item?.path !== 'string' || item.path === '') continue
        registered.push({ path: normalizePath(item.path), title: typeof item.title === 'string' ? item.title : '' })
      }
      // Directories that actually hold Sessions.
      const inhabited = new Set()
      for (const id of list?.ids ?? []) {
        const cwd = list?.byId?.[id]?.cwd
        if (typeof cwd === 'string' && cwd !== '') inhabited.add(normalizePath(cwd))
      }
      const registeredByPath = new Map(registered.map(entry => [entry.path, entry.title]))

      return (summary) => {
        const cwd = typeof summary?.cwd === 'string' ? normalizePath(summary.cwd) : ''
        if (cwd === '') return { project: t('project.unknown'), folder: '' }
        const chain = ancestorsOf(cwd)
        // 1. The shallowest registered Workspace containing this folder.
        const workspaceRoot = chain.find(path => registeredByPath.has(path))
        if (workspaceRoot !== undefined) {
          const title = registeredByPath.get(workspaceRoot)
          const label = title !== undefined && title !== '' ? title : baseName(workspaceRoot)
          return {
            project: label,
            root: workspaceRoot,
            folder: cwd === workspaceRoot ? '' : cwd.slice(workspaceRoot.length + 1),
          }
        }
        // 2. The shallowest ancestor that holds Sessions of its own, else self.
        let root = cwd
        for (const path of chain) {
          if (inhabited.has(path)) { root = path; break }
        }
        const name = baseName(root)
        return {
          project: name === '' ? t('project.unknown') : name,
          root,
          folder: cwd === root ? '' : cwd.slice(root.length + 1),
        }
      }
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
    function buildBoard(list, statuses, workspaces, t, filter, now, hostSessions, recentHours) {
      const archived = new Set(workspaces?.archivedSessionIds ?? [])
      const pinned = new Set(workspaces?.pinnedSessionIds ?? [])
      const projectOf = createProjectResolver(workspaces, list, t)
      const groups = new Map()
      const counts = { running: 0, needs: 0, failed: 0, idle: 0 }
      const rows = []
      // The 最近 view keeps only Sessions active inside its span; every other
      // filter takes the full catalog.
      const horizon = filter === 'recent' ? now - recentHours * 3_600_000 : null
      for (const id of list?.ids ?? []) {
        const summary = list?.byId?.[id]
        if (!isListed(summary)) continue
        if (archived.has(id)) continue
        const status = statuses instanceof Map ? statuses.get(id) : undefined
        const tracked = hostSessions?.[id]
        const state = stateOf(status, tracked)
        counts[state] += 1
        // 全部 and 最近 both list every state; the others match one state.
        if (filter !== 'all' && filter !== 'recent' && state !== filter) continue
        if (horizon !== null && (summary.updatedAt ?? 0) < horizon) continue
        const unread = status?.completionUnread === true || status?.completionFailed === true
        const pending = state === 'needs'
          ? (pendingText(t, status) || (typeof tracked?.detail === 'string' && tracked.detail !== '' ? tracked.detail : ''))
          : ''
        const where = projectOf(summary)
        rows.push({
          id,
          title: summary.displayTitle ?? summary.title ?? String(id),
          project: where.project,
          folder: where.folder,
          state,
          pending,
          unread,
          pinned: pinned.has(id),
          // A normal finish returns to idle; the outcome is only worth showing
          // when the reply was cut off by the output limit.
          truncated: tracked?.outcome === 'max-tokens',
          startedAt: typeof tracked?.startedAt === 'number' ? tracked.startedAt : null,
          finishedAt: typeof tracked?.finishedAt === 'number' ? tracked.finishedAt : null,
          promptedAt: summary.updatedAt,
        })
        const bucket = groups.get(where.project) ?? { project: where.project, items: [] }
        bucket.items.push(rows[rows.length - 1])
        groups.set(where.project, bucket)
      }
      // Pinned Sessions float to the top of their own project, then normal
      // urgency order applies.
      const compare = (left, right) => RANK[left.state] - RANK[right.state]
        || (right.pinned === true ? 1 : 0) - (left.pinned === true ? 1 : 0)
        || (right.promptedAt ?? 0) - (left.promptedAt ?? 0)
      rows.sort(compare)
      // Each project becomes a folder tree, mirroring the workspace sidebar:
      // Sessions that ran at the project root sit under the project itself,
      // and Sessions in subfolders nest under those folders' names.
      const ordered = [...groups.values()].map(group => ({
        project: group.project,
        items: group.items.slice().sort(compare),
        tree: buildFolderTree(group.items.slice().sort(compare), t),
      }))
      ordered.sort((left, right) => {
        const leftRank = Math.min(...left.items.map(item => RANK[item.state]))
        const rightRank = Math.min(...right.items.map(item => RANK[item.state]))
        return leftRank - rightRank || left.project.localeCompare(right.project)
      })
      return { counts, groups: ordered, rows, now }
    }

    /** Rank of one folder node: its most urgent descendant decides. */
    function rankOfNode(node) {
      let rank = node.items.length > 0 ? Math.min(...node.items.map(item => RANK[item.state])) : 4
      for (const child of node.children) rank = Math.min(rank, rankOfNode(child))
      return rank
    }

    /**
     * Build the folder tree of one project from its Sessions' relative folders.
     *
     * A relative folder such as `part1/sub` nests as `part1` → `sub`, so a
     * project that runs work in several dated or numbered subfolders reads like
     * the workspace tree instead of a flat list of every Session.
     *
     * @param items - Sessions of one project, already sorted.
     * @returns root nodes: direct root Sessions first (`folder === ''`), then
     * the folders themselves, both in urgency order.
     */
    function buildFolderTree(items, t) {
      const rootItems = []
      const rootFolders = new Map()
      for (const item of items) {
        const folder = typeof item.folder === 'string' ? item.folder.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') : ''
        if (folder === '') {
          rootItems.push(item)
          continue
        }
        const segments = folder.split('/').filter(segment => segment !== '')
        let level = rootFolders
        let node = null
        for (const segment of segments) {
          node = level.get(segment)
          if (node === undefined) {
            node = { name: segment, path: '', items: [], children: [], folders: new Map() }
            level.set(segment, node)
          }
          level = node.folders
        }
        node.items.push(item)
      }
      // Freeze the folder maps into sorted child arrays.
      const finalize = (node, parentPath) => {
        node.path = parentPath === '' ? node.name : `${parentPath}/${node.name}`
        node.items.sort((left, right) => RANK[left.state] - RANK[right.state]
          || (right.pinned === true ? 1 : 0) - (left.pinned === true ? 1 : 0)
          || (right.promptedAt ?? 0) - (left.promptedAt ?? 0))
        node.children = [...node.folders.values()].map(child => finalize(child, node.path))
        node.children.sort((left, right) => rankOfNode(left) - rankOfNode(right)
          || left.name.localeCompare(right.name))
        delete node.folders
        return node
      }
      const folders = [...rootFolders.values()].map(node => finalize(node, ''))
      folders.sort((left, right) => rankOfNode(left) - rankOfNode(right) || left.name.localeCompare(right.name))
      return { items: rootItems, folders }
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
      let listening = false

      const publish = (patch) => {
        if (patch.state !== undefined && patch.state !== null) reconcilePetCtlFrom(patch.state)
        current = { ...current, ...patch }
        for (const listener of [...listeners]) {
          try { listener() } catch { /* a subscriber failure must not stop polling */ }
        }
      }

      async function refresh() {
        if (stopped || inflight) return
        inflight = true
        try {
          const response = await fetch(chimeReady() ? 'session-board/state?chime=ready' : 'session-board/state', {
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
        }
      }

      const wake = () => {
        if (typeof document === 'undefined' || document.visibilityState === 'visible') void refresh()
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
        sound: settings.sound === true,
        language: settings.language === 'en' ? 'en' : 'zh',
        webhookKind: settings.webhookKind === 'json' ? 'json' : 'feishu',
        webhookUrl: typeof settings.webhookUrl === 'string' ? settings.webhookUrl : '',
        cooldownMs: String(settings.cooldownMs ?? ''),
        recentHours: String(settings.recentHours ?? DEFAULT_RECENT_HOURS),
      }
    }

    /** One checkbox row of the settings form. */
    function CheckField(props) {
      const { label, checked, disabled, onChange } = props
      return h('label', { className: `sb-check${disabled ? ' sb-disabled' : ''}` },
        h('input', {
          type: 'checkbox',
          checked,
          disabled: disabled === true,
          onChange: event => { onChange(event.target.checked) },
        }),
        h('span', null, label))
    }

    /** Inline reminder-settings form, rendered inside the board page. */
    function SettingsForm(props) {
      const { settings, t, onSave, onClose } = props
      // Only fields managed by this form reset its draft — pet toggles and pet
      // lifecycle fields (desktopPet, desktopPetStatus, desktopPetError) must
      // never wipe half-typed webhook URLs or cooldown values.
      const signature = JSON.stringify(draftOf(settings))
      const [draft, setDraft] = useState(() => draftOf(settings))
      const [busy, setBusy] = useState(false)
      const [feedback, setFeedback] = useState(null)
      useEffect(() => { setDraft(draftOf(settings)) }, [signature])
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
      return h('form', { className: 'sb-settings', onSubmit: submit, 'aria-label': t('settings.title') },
        h('div', { className: 'sb-settings-head' },
          h('h2', { className: 'sb-settings-title' }, t('settings.title')),
          h('button', { type: 'button', className: 'sb-gear', onClick: onClose }, t('settings.close'))),
        settings.editable !== true
          ? h('p', { className: 'sb-note' }, t('settings.readonly'))
          : null,
        h('div', { className: 'sb-form' },
          h('fieldset', { className: 'sb-fieldset', disabled: fieldsetDisabled },
            h('legend', { className: 'sb-legend' }, t('settings.events')),
            h(CheckField, { label: t('settings.notifyCompleted'), checked: draft.notifyCompleted, disabled: !editable, onChange: value => { set('notifyCompleted', value) } }),
            h(CheckField, { label: t('settings.notifyFailed'), checked: draft.notifyFailed, disabled: !editable, onChange: value => { set('notifyFailed', value) } }),
            h(CheckField, { label: t('settings.notifyNeedsHuman'), checked: draft.notifyNeedsHuman, disabled: !editable, onChange: value => { set('notifyNeedsHuman', value) } })),
          h('fieldset', { className: 'sb-fieldset', disabled: fieldsetDisabled },
            h('legend', { className: 'sb-legend' }, t('settings.channels')),
            h(CheckField, {
              label: t('settings.windowsToast'),
              checked: osAvailable && draft.windowsToast,
              disabled: !editable || !osAvailable,
              onChange: value => { set('windowsToast', value) },
            }),
            osAvailable
              ? h('span', { className: 'sb-note' }, t('settings.windowsToastNote'))
              : h('span', { className: 'sb-note' }, t('settings.windowsToastUnavailable')),
            h(CheckField, { label: t('settings.sound'), checked: draft.sound, disabled: !editable, onChange: value => { set('sound', value) } }),
            h('span', { className: 'sb-note' }, t('settings.soundNote'))),
          h('div', { className: 'sb-row2' },
            h('label', { className: 'sb-field' }, t('settings.language'),
              h('select', {
                className: 'sb-input', value: draft.language, disabled: !editable,
                onChange: event => { set('language', event.target.value) },
              },
              h('option', { value: 'zh' }, t('settings.languageZh')),
              h('option', { value: 'en' }, t('settings.languageEn')),
              h('span', { className: 'sb-note' }, t('settings.languageNote')))),
            h('label', { className: 'sb-field' }, t('settings.cooldown'),
              h('input', {
                className: 'sb-input', type: 'number', min: 0, max: 60000, step: 100,
                value: draft.cooldownMs, disabled: !editable,
                onChange: event => { set('cooldownMs', event.target.value) },
              }),
              h('span', { className: 'sb-note' }, t('settings.cooldownHint'))),
            h('label', { className: 'sb-field' }, t('settings.recent'),
              h('input', {
                className: 'sb-input', type: 'number', min: 1, max: 168, step: 1,
                value: draft.recentHours, disabled: !editable,
                onChange: event => { set('recentHours', event.target.value) },
              }),
              h('span', { className: 'sb-note' }, t('settings.recentHint'))),
            h('label', { className: 'sb-field' }, t('settings.webhookKind'),
              h('select', {
                className: 'sb-input', value: draft.webhookKind, disabled: !editable,
                onChange: event => { set('webhookKind', event.target.value) },
              },
              h('option', { value: 'feishu' }, t('settings.webhookKindFeishu')),
              h('option', { value: 'json' }, t('settings.webhookKindJson')))),
            h('label', { className: 'sb-field sb-wide' }, t('settings.webhook'),
              h('input', {
                className: 'sb-input', type: 'url', inputMode: 'url', autoComplete: 'off', spellCheck: false,
                value: draft.webhookUrl, placeholder: t('settings.webhookPlaceholder'), disabled: !editable,
                onChange: event => { set('webhookUrl', event.target.value) },
              }))),
          h('div', { className: 'sb-formfoot' },
            h('button', { type: 'submit', className: 'sb-save', disabled: !editable }, busy ? t('settings.saving') : t('settings.save')),
            feedback === null ? null : h('span', { className: feedback.ok ? 'sb-msg-ok' : 'sb-msg-err', role: 'status' }, feedback.text))))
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
      const { useSessions, useSessionStatus, useWorkspaces, openSession, markRead, actions, bridge, t } = props
      const list = useSessions(snapshot => snapshot)
      const statuses = useSessionStatus(snapshot => snapshot)
      const workspaces = useWorkspaces(snapshot => snapshot)
      const host = useBridge(bridge)
      const [filter, setFilter] = useState(DEFAULT_FILTER)
      const [showSettings, setShowSettings] = useState(false)
      // Group keys the user explicitly collapsed or expanded; anything else
      // follows the default for the active filter.
      const [overrides, setOverrides] = useState(() => new Map())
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
      const board = useMemo(
        () => buildBoard(list, statuses, workspaces, t, filter, now, host.state?.sessions, recentHours),
        [list, statuses, workspaces, t, filter, now, host.state?.sessions, recentHours],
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
      // 全部 holds the long, least urgent list, so it starts folded.
      const defaultCollapsed = filter === 'all'
      const collapsed = useMemo(() => {
        const set = new Set()
        for (const group of board.groups) {
          const forced = overrides.get(`${filter}:${group.project}`)
          if (forced === undefined ? defaultCollapsed : forced) set.add(group.project)
        }
        return set
      }, [board.groups, overrides, filter, defaultCollapsed])
      // One switch over every project group; a group toggled by hand keeps
      // its own override until the next switch resets them all.
      const [expandAllKey, setExpandAllKey] = useState(0)
      const toggleExpandAll = () => {
        setExpandAllKey((key) => {
          const nextKey = key + 1
          setOverrides(() => {
            const next = new Map()
            for (const group of board.groups) next.set(`${filter}:${group.project}`, expandAllKey % 2 === 0)
            return next
          })
          return nextKey
        })
      }
      const toggleGroup = (project) => {
        setOverrides((current) => {
          const next = new Map(current)
          const key = `${filter}:${project}`
          const forced = current.get(key)
          const isCollapsed = forced === undefined ? defaultCollapsed : forced
          next.set(key, !isCollapsed)
          return next
        })
      }
      // Folders inside a project start folded like the workspace tree: one
      // click opens that folder only, never its descendants. Toggling a group
      // or filter starts a fresh generation, so stale fold keys never leak.
      const [foldedFolders, setFoldedFolders] = useState(() => new Set())
      const [foldGeneration, setFoldGeneration] = useState({ filter, group: null })
      useEffect(() => {
        setFoldGeneration((current) => {
          if (current.filter === filter && current.group === null) return current
          return { filter, group: null }
        })
        setFoldedFolders(() => new Set())
      }, [filter])
      const toggleFolder = (key) => {
        setFoldGeneration((current) => {
          if (current.group === null) return { filter: current.filter, group: key }
          return current
        })
        setFoldedFolders((current) => {
          const next = new Set(current)
          if (next.has(key)) next.delete(key)
          else next.add(key)
          return next
        })
      }
      // Opening a whole group folds none of its folders; collapsing one folds
      // every folder inside it, so the next expansion shows only the first level.
      const toggleGroupWithFolders = (project) => {
        const willCollapse = !collapsed.has(project)
        toggleGroup(project)
        setFoldedFolders(() => {
          if (!willCollapse) return new Set()
          const group = board.groups.find(item => item.project === project)
          const keys = new Set()
          const walk = (nodes) => {
            for (const node of nodes ?? []) {
              keys.add(`${project}/${node.path}`)
              walk(node.children)
            }
          }
          walk(group?.tree?.folders)
          return keys
        })
      }
      // One row menu at a time, anchored to the button that opened it.
      const [menu, setMenu] = useState(null)
      const [busy, setBusy] = useState(false)
      const [renaming, setRenaming] = useState(null)
      const [notice, setNotice] = useState(null)
      const closeMenu = () => { setMenu(null) }
      const openMenu = (row, anchor) => {
        setMenu(current => (current !== null && current.row.id === row.id ? null : { row, anchor }))
      }
      const announce = (ok, key) => {
        setNotice({ ok, key, seq: Date.now() })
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
      return h('div', { className: 'sb-root' },
        h('style', null, STYLE),
        h('div', { className: 'sb-head' },
          h('div', { className: 'sb-headtop' },
            h('div', null,
              h('h1', { className: 'sb-title' }, t('title')),
              h('p', { className: 'sb-sub' }, t('subtitle'))),
            h('div', { className: 'sb-headactions' },
              h(PetSwitch, {
                view: petView,
                t,
                onToggle: () => requestPetToggle(),
                onStatusClick: () => requestPetToggle(),
              }),
              h('button', {
                type: 'button',
                className: 'sb-gear',
                'aria-expanded': showSettings,
                onClick: () => { setShowSettings(open => !open) },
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
        showSettings
          ? (settings === undefined
            ? h('div', { className: 'sb-settings' }, h('p', { className: 'sb-note' }, t('settings.disconnected')))
            : h(SettingsForm, { settings, t, onSave: save, onClose: () => { setShowSettings(false) } }))
          : null,
        h('div', { className: 'sb-chiprow', role: 'group', 'aria-label': t('title') },
          FILTERS.map(key => h('button', {
            key,
            type: 'button',
            className: `sb-chip${filter === key ? ' sb-on' : ''}`,
            'aria-pressed': filter === key,
            onClick: () => { setFilter(key) },
          }, `${t(`filter.${key}`)} ${String(filterCounts[key])}`))),
        h('div', { className: 'sb-body' }, bodyOf({
          board, filter, t, openSession, markRead,
          collapsed, onToggleGroup: toggleGroupWithFolders,
          collapsedFolders: foldedFolders, onToggleFolder: toggleFolder,
          expandAllKey, onToggleExpandAll: toggleExpandAll,
          menuRowId: menu?.row?.id ?? null,
          onMenuToggle: openMenu,
        })),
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
          h('span', { className: notice.ok ? 'sb-msg-ok' : 'sb-msg-err' }, t(notice.key))),
      )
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
      const { row, t, now, openSession, markRead, menuOpen, onMenuToggle, depth } = props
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
      // Inside a folder tree the row is indented instead of repeating the
      // folder name as a chip: the tree already shows which folder it is in.
      const indent = typeof depth === 'number' && depth > 0 ? { marginLeft: `${String(depth * 26)}px` } : undefined
      return h('div', { className: `sb-row sb-${row.state}${row.unread === true ? ' sb-unread' : ''}`, style: indent },
        indicator,
        h('div', { className: 'sb-main' },
          // The title button's ::after covers the whole row, so a click
          // anywhere on the row opens the Session; the mark button sits above.
          h('button', {
            type: 'button',
            className: 'sb-open',
            title: row.title,
            'aria-label': t('open', { title: row.title }),
            onClick: () => { openSession(row.id) },
          }, row.unread === true
            ? [h('span', { className: 'sb-unreaddot', 'aria-hidden': true }), row.title]
            : row.title),
          h('div', { className: 'sb-meta' }, tag)),
        when === null ? null : h('span', { className: `sb-when${row.state === 'running' ? ' sb-elapsed' : ''}` }, when),
        pin,
        mark,
        menu)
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
        collapsed, onToggleGroup, collapsedFolders, onToggleFolder,
        expandAllKey, onToggleExpandAll,
      } = props
      if (board.rows.length === 0) return emptyState(t, filter)
      const rowProps = (row, depth) => ({
        key: row.id, row, t, now: board.now, openSession, markRead, depth,
        menuOpen: menuRowId === row.id, onMenuToggle,
      })
      /**
       * Render one folder node and its descendants. Folder rows use the same
       * chevron interaction as project headings; a folder starts folded like
       * the workspace tree, so expanding one level never floods the page.
       */
      const folderNodes = (nodes, depth, project) => nodes.map(node => {
        const key = `${project}/${node.path}`
        const isFolded = collapsedFolders.has(key)
        const count = countNode(node)
        const bodyId = `sb-folder-${encodeURIComponent(key)}`
        return h('div', { key, className: `sb-folder-node${isFolded ? ' sb-collapsed' : ''}` },
          h('div', { className: 'sb-folderhead', style: { paddingLeft: `${String(8 + depth * 26)}px` } },
            h('button', {
              type: 'button',
              className: 'sb-grouptoggle sb-folder-toggle',
              'aria-expanded': !isFolded,
              'aria-controls': bodyId,
              title: isFolded ? t('group.expand') : t('group.collapse'),
              onClick: () => { onToggleFolder(key) },
            },
            h(CaretIcon, { open: !isFolded }),
            h('span', { className: 'sb-folder-icon', 'aria-hidden': true },
              h('svg', { width: 12, height: 12, viewBox: '0 0 16 16', fill: 'none' },
                h('path', {
                  d: 'M1.5 4.2c0-.7.6-1.2 1.2-1.2h3l1.4 1.6h6.2c.7 0 1.2.6 1.2 1.2v6.1c0 .7-.6 1.2-1.2 1.2H2.7c-.7 0-1.2-.6-1.2-1.2V4.2Z',
                  stroke: 'currentColor', strokeWidth: 1.2, strokeLinejoin: 'round',
                }))),
            h('span', { className: 'sb-foldername' }, node.name),
            h('span', { className: 'sb-groupcount' }, count === 1
              ? t('project.countOne')
              : t('project.count', { count: String(count) })))),
          isFolded
            ? null
            : h('div', { id: bodyId },
              // The workspace tree leads with its own subfolders, then lists
              // the Sessions that ran directly inside this folder.
              folderNodes(node.children, depth + 1, project),
              node.items.map(row => h(BoardRow, rowProps(row, depth + 1)))))
      })
      if (filter === 'recent') {
        return h('div', null,
          h(RecentHeading, { t, windowHours: board.windowHours ?? DEFAULT_RECENT_HOURS }),
          board.groups.map(group => {
            const headingId = `sb-group-${encodeURIComponent(group.project)}`
            const tree = group.tree ?? { items: group.items, folders: [] }
            // The recent list is small and time-scoped, so every group opens.
            return h('section', {
              key: group.project, className: 'sb-group', 'aria-label': group.project,
            },
            h('div', { className: 'sb-grouphead' },
              h('button', {
                type: 'button',
                className: 'sb-grouptoggle',
                'aria-expanded': true,
                'aria-controls': headingId,
                title: t('group.collapse'),
                onClick: () => { onToggleGroup(group.project) },
              },
              h(CaretIcon, { open: true }),
              h('h2', { className: 'sb-groupname' }, group.project),
              h('span', { className: 'sb-groupcount' }, group.items.length === 1
                ? t('project.countOne')
                : t('project.count', { count: String(group.items.length) })))),
            h('div', { id: headingId, className: 'sb-groupbody' },
              folderNodes(tree.folders, 0, group.project),
              tree.items.map(row => h(BoardRow, rowProps(row, 0)))))
          }))
      }
      const allCollapsed = board.groups.length > 0 && board.groups.every(group => collapsed.has(group.project))
      return h('div', null,
        h('div', { className: 'sb-chiprow' },
          h('button', {
            type: 'button',
            className: 'sb-chip sb-expandbtn',
            'aria-pressed': !allCollapsed,
            onClick: () => { onToggleExpandAll?.() },
          }, allCollapsed ? t('expand.all') : t('collapse.all'))),
        board.groups.map(group => {
        const isCollapsed = collapsed.has(group.project)
        const headingId = `sb-group-${encodeURIComponent(group.project)}`
        const tree = group.tree ?? { items: group.items, folders: [] }
        return h('section', {
          key: group.project, className: `sb-group${isCollapsed ? ' sb-collapsed' : ''}`, 'aria-label': group.project,
        },
        h('div', { className: 'sb-grouphead' },
          h('button', {
            type: 'button',
            className: 'sb-grouptoggle',
            'aria-expanded': !isCollapsed,
            'aria-controls': headingId,
            title: isCollapsed ? t('group.expand') : t('group.collapse'),
            onClick: () => { onToggleGroup(group.project) },
          },
          h(CaretIcon, { open: !isCollapsed }),
          h('h2', { className: 'sb-groupname' }, group.project),
          h('span', { className: 'sb-groupcount' }, group.items.length === 1
            ? t('project.countOne')
            : t('project.count', { count: String(group.items.length) })))),
        isCollapsed
          ? null
          : h('div', { id: headingId, className: 'sb-groupbody' },
            // Folders first, mirroring the workspace tree; Sessions that ran
            // at the project root follow.
            folderNodes(tree.folders, 0, group.project),
            tree.items.map(row => h(BoardRow, rowProps(row, 0)))))
      }))
    }

    /** Number of Sessions in one folder node, including its descendants. */
    function countNode(node) {
      let total = node.items.length
      for (const child of node.children) total += countNode(child)
      return total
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
        setCards(current => [...raised, ...current].slice(0, REMIND_MAX))
        const settings = state.settings ?? {}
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

    /** Required client services: slots, copy, the Session status table, and Session opening. */
    const inject = ['slots', 'locale', 'uiSession', 'uiSession.sessionStatus', 'uiWorkspace', 'sessions']

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'session-board: dictionaries')
      const t = ctx.locale.bind(NS)
      const bridge = createHostBridge()
      ctx.effect(() => {
        bridge.start()
        return () => { bridge.stop() }
      }, 'session-board: Host state polling')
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
        inject: () => ({ ...panel, actions: panel, bridge }),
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
