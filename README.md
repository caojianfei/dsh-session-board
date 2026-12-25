# @caojianfei/dsh-session-board / 会话看板

**@caojianfei/dsh-session-board** (Session board) is a plugin for the DeepSeek Harness (DSH).
It solves one core problem: **when many Sessions run concurrently, you cannot
tell which one is still working and which one is waiting for you.** The board
collects every main Session across all projects into one sidebar panel, so at a
glance you see which Session is running, awaiting your approval, or failed —
and the moment an operation finishes, fails, or needs you, it raises a timely
reminder: a native Windows toast, an in-page card, a chime, or even a Feishu
group bot via webhook. No more switching between Sessions to check progress, and
no more missed approvals. Chinese version: [README.zh-CN.md](README.zh-CN.md).

![Running view](docs/running.png)

## Installation / 安装

DSH plugins install as bundles. Three ways to install this plugin:

### Option 1: install from npm (recommended)

On DSH's **Plugins** page, click **Add plugin** and enter the package name
`@caojianfei/dsh-session-board`; or ask an agent to install it through the
`plugin_manager` tool with `@caojianfei/dsh-session-board` as the target. npm
installs come with version management and upgrades.

You can also install it from the profile directory with the command line:

```bash
pnpm add @caojianfei/dsh-session-board
```

### Option 2: install from a local directory

1. Clone this repository:

   ```bash
   git clone https://github.com/caojianfei/dsh-session-board.git
   ```

2. Open the **Plugins** page in DSH, click **Add plugin**, and pick the cloned
   `dsh-session-board` directory. DSH runs `pnpm install` for you (the only
   dependency is `node-notifier`, used for Windows toasts) and registers the
   bundle.
3. Confirm the bundle row is enabled on the **Plugins** page; the Session board
   icon then appears in the sidebar.

### Option 3: reference it from your profile config

If you manage your profile's `cordis.patch.yml` directly, mount this directory
as a local package there; a local-directory install is linked, so edits to the
files take effect at the next profile recomposition.

### Option 4: through the plugin market (Discover page)

This repository ships a DSH plugin market format-1 index at `market/index.json`
(git source, commit-pinned). Add it as an index source in DSH's
**Plugins → Discover** or settings (optional; enable the **custom plugin
indexes** experimental bundle first):

```text
git+https://github.com/caojianfei/dsh-session-board.git?path=market%2Findex.json
```

The plugin then appears in the Discover page for one-click installation.

### Requirements

- DSH `^0.3.0-rc.4` (see `engines.dsh` in `package.json`).
- Windows toasts require the Host to run on Windows; everything else (the
  board, in-page reminder cards, webhook push) is platform-independent.

## States / 状态

The board has exactly four states:

| State | Meaning |
|---|---|
| 进行中 (running) | The main Session's Agent is executing; the row shows a spinner and running time |
| 待审批 (waiting for approval) | A tool approval, question, or plan review is pending |
| 失败 (failed) | The last operation ended with an error or a rejected step |
| 空闲 (idle) | Nothing is executing |

There is no 已完成 state: finishing is an **event**, not a state. A completed
operation simply returns the Session to 空闲 and raises a reminder.

## How a finish is detected / 完成如何判定

One **operation** is one running interval of an Agent:

```
agent/status: running ──▶ agent/status: idle      = a finished operation
```

The Host half follows `agent/status`, `turn/start`, `turn/end`, `agent/error`,
`approval/request`, and `user-questions/request` (registered with `prepend` so
it observes every request and still delegates with `next()`):

| Closed turn of the interval | Board state | Reminder |
|---|---|---|
| `completed` | 空闲 | 完成 |
| `max-tokens` (reply cut off) | 空闲 · 输出达上限 (amber tag) | output-limit warning |
| `running → idle`, last turn `error` or `blocked` | 失败 | 失败 |
| `running → idle`, last turn `aborted` or `interrupted` | 空闲 (stopped, not a completion) | none |
| approval or question pending | 待审批 (amber) | 待审批提醒 |
| approval answered / question settled | back to 进行中 until the Agent goes idle | none |
| no closed turn at all in that running interval | 空闲 | none |
| `forked` | 空闲 | none |

`turn/end: completed` alone does not raise a reminder: one running interval may
hold several turns, so the notice fires when the Agent reports `idle`. If that
`idle` arrives before its own `turn/end` was observed, the Host reads the last
closed turn back from the Session log instead of guessing, so a real completion
is never mistaken for 空闲.

## Only main Sessions / 只看主会话

The board, the badge, and every reminder ignore Sessions that a main Session
created. A Session is treated as a child when any of these holds:

- `origin` is `subagent` or `side`
- it carries a `parentId` / `parentSession`
- its `delegationDepth` is greater than 0

The main Session that owns those children is tracked normally, so a task that
delegates work still finishes once and reminds you once.

The lifecycle deliberately does **not** use the shared unread-completion mark,
which is hidden while you are looking at the Session and cleared as soon as you
open it. The Host also seeds the last known outcome from each live Session's log
at startup, without firing reminders for old results.

## What you see / 界面

![Recent view](docs/nearly.png)

- **侧边栏 → 会话看板**: opens on **进行中** by default. Rows are grouped by
  project. A running row shows a spinner and 已运行 Ns/Nm, a 待审批 row shows an
  amber ring and the blocking detail, a failed row shows the error, and an idle row
  shows its last finish time. Filter chips carry counts: 进行中 / 待审批 / 失败 /
  最近 / 全部. Click anywhere on a row to open the Session; an unread row
  (a shared reading mark or an unread failed result) shows a dot, and the
  failed one also offers **标记已读**.
- **Projects collapse**: each project heading is a toggle. 全部 opens
  collapsed (its list is long and least urgent); 进行中, 待审批, 失败, and 最近
  open expanded. A manual toggle wins for as long as that filter stays selected.
- **Workspace-shaped tree**: projects are resolved from directory structure, not
  from the leaf folder name, and Sessions inside a project are shown as a folder
  tree the way the sidebar shows workspaces. A folder is absorbed into the
  shallowest ancestor that is either a registered Workspace or itself holds
  Sessions, so `lcti/part1` and `lcti/part2` group under `lcti` and
  `豆包推广/packages/web` renders as `豆包推广 → packages → web`. Sessions that ran
  at the project root list first, then its folders in urgency order; each folder
  row shows its own Session count and folds with its own caret. A folder whose
  parent holds no Sessions of its own (`C:/w/part4`) stays its own group, so
  unrelated siblings never merge.
- **Row actions**: the ⋯ button opens this panel's own menu — pin / unpin,
  rename, mark read/unread, fork, copy Session id, archive. Each item calls the
  same public Client service the sidebar uses (`uiWorkspace` for pin/archive/
  fork, `uiSession.sessionStatus` for reading marks, the retained Session face
  for rename), so results match while the menu itself stays owned by this page.
  Rename opens a small dialog; the other items act immediately and report the
  outcome in a notice, and a real failure is logged to the console as well.
  Pinned Sessions show a pin marker and float to the top of their project.
- **导航行计数**: Sessions 待审批 plus unread failed ones. Marking a failed row
  read clears its count; the row keeps the 失败 state until its next run.
- **顶部居中提醒卡片**: raised from the Host notice feed with project, title,
  and blocking detail. Each card expires after 9 s on its own deadline; at most
  3 stack. The first connection and Host restarts only establish a baseline.
- Blank, subagent, side, and archived Sessions stay hidden, exactly as in the
  sidebar.

## Reminder settings / 提醒设置

![Reminder settings](docs/setting.png)

Click **提醒设置** at the top-right of the board. The form edits the Host row's
config through the profile's config editor (`ctx.configEditor.edit`) and saves
to your profile patch — no YAML editing needed:

| Field | Default | Meaning |
|---|---|---|
| `notifyCompleted` | `true` | Remind when an operation finishes. |
| `notifyFailed` | `true` | Remind on failure, `blocked`, or output-limit stops. |
| `notifyNeedsHuman` | `true` | Remind when tool approval or a user question is pending. |
| `windowsToast` | `true` | Send a native Windows toast from the Host (Windows only). |
| `sound` | `true` | Play a sound. A focused DSH page whose audio is unlocked plays its own two-note chime (rising for input needed, falling for failures); otherwise the Windows toast carries the system sound. |
| `desktopPet` | `false` | Enable the always-on-top desktop pet for DSH Desktop on Windows (**toggle lives on the board's top-right header, not in this form**, and applies immediately). |
| `language` | `zh` | Wording of toasts, webhook text, and pending details: `zh` or `en`. |
| `cooldownMs` | `1500` | Minimum gap (0–60000) for the same kind on one Session. |
| `webhookKind` | `feishu` | `feishu` posts `{msg_type:'text',content:{text}}`; `json` posts the raw notice. |
| `webhookUrl` | `''` | Any `http(s)` URL enables webhook push; empty disables it. |

## Desktop pet / 桌面宠物

Enable **桌面宠物 / Desktop pet** with the switch at the top-right of the **session board
home page** (no need to open reminder settings) to place an original
Ragdoll cat on the Windows desktop. At **88×88 DIP** with anti-aliased 2× supersampled
frames, it is compact, draggable, always on top, and never occupies the taskbar. Its
real state follows **waiting > running > idle**:

| Actual state | What the Ragdoll cat does |
|---|---|
| Work is running and nothing waits for you | **Side-view** Ragdoll on a lilac floor cushion at a small desk: clean profile face with one sapphire eye whose pupil is vector-locked onto the screen, both front legs reaching from the shoulders onto visible keycaps (left paw on far-left keys, right paw on near-right keys — strictly alternating, never overlapping). Struck keys sink and glow mint, and **each tap writes code onto the display with finished lines scrolling up**, alongside a `</>` bubble. It types briskly for ~2.6 s (~75% of the loop), then pauses ~0.85 s to think: paws rest on the keys, head tilts down looking at the work with half-closed lids, code holds still while the cursor blinks, and the bubble switches in place to `...`. Edge tuck shows the cat's face on both screen borders. |
| Any Session awaits approval or an answer, even if work is also running | Faces you with both front paws resting neatly on the ground (no waving), breathing and blinking gently under a bright amber `!` badge. |
| No running or waiting Session | Curls into a round ball wrapped in its fluffy tail, eyes closed, breathing slowly with floating lilac Zzz. Failed or output-limit records alone do not wake it. |

- **Single-click always pops a speech bubble, never switches state.**
  Clicking while idle pops a cute, goofy sleep-talk bubble (in a lilac theme, e.g.
  "Zzz…别戳，正在梦里抓蝴蝶…" / "Zzz… don't poke, catching butterflies…") without
  starting cheer. Clicking while work is running (or waiting for approval) also pops
  a short random bubble ("忙着呢~" / "Busy coding!", or "等你拍板呢！" / "Need your OK!").
  Bubbles last ~2.4 s and never repeat the previous line twice in a row, never enter
  cheer or interrupt the current animation, and never toggle the board. Dragging never
  triggers single-click effects. Hovering over the cat does not pop up any status card
  or reminder.
- **Double-click or right-click for the compact board.** Double-clicking the cat within the
  OS double-click interval toggles the board without firing the first click's single-click
  effect (or use its right-click menu). It toggles a slim card (**286 DIP** default width, up to **320 DIP**
  tall) with waiting rows first, amber blocking detail, and live elapsed time on running
  rows. Clicking a row opens the Session in DSH. **×**, **Esc**, or right-click on the
  board hides it; **Turn off pet** at the bottom saves the setting and closes the pet.
- **Right-click menu & edge tuck.** Right-clicking the cat offers `Open/Hide session board`,
  `Tuck against screen edge`, and `Hide and turn off pet`. Edge tuck slides the cat to its
  nearest left/right screen border leaving ~36 DIP peeking out; hovering slides it fully
  out and leaving for 1.1 s tucks it back. Dragging it away exits tuck mode. Turning off
  has a 4-second local fallback so a broken bridge never leaves a stuck window.
- **Edges and mixed displays.** The board prefers right, then left, below and above, flips
  away from edges/taskbars and aligns its pointer to the cat. Physical-pixel anchoring
  handles negative-coordinate monitors and 100%–200% per-monitor scaling.
- **Dragging, accessibility and motion settings.** Drag by visible pixels; position is
  saved in `pet-window.json` and clamped into a usable work area on restore. Assistive
  technology can invoke the cat button (pops the matching speech bubble). Windows animation-off keeps
  distinct static postures and badges.
- Approvals and answers stay in DSH; the pet never grants authority. Off by default and
  Windows Desktop only. Runtime uses Windows WPF and built-in PowerShell 5.1 (no browser,
  Electron or Python needed). Artwork under `pet/tools/cat_art.py` is an optional
  authoring script; the pet reads only bundled PNGs.
- The header switch persists through a `.volatile()` config field, so toggling it
  **never remounts the board plugin or interrupts page state**. Because starting and
  stopping the WPF process takes a moment, the switch guards every transition:
  after a click it enters `正在开启… / 正在关闭…` and **locks itself against rapid
  clicks** (keeping keyboard focus and tooltips available), unlocking only once the pet window has
  truly reported ready or the old process has truly exited. Flipping back on during
  shutdown starts the new pet strictly after the old process exits, so two pets never
  overlap. On startup timeout or a rejected config write the switch falls back to off
  and shows the reason so you can click to retry. Crashes are retried with a 2 s delay,
  stopping after five consecutive failures.

Checks: `node --test pet/tests/layout.test.mjs pet/tests/release.test.mjs tests/switch-and-toast.test.mjs` (with dependencies installed); run the
PowerShell 5.1 scripts `pet/tests/animation.tests.ps1`, `interaction.tests.ps1` and `layout.tests.ps1` (generate
the shared cases with `node pet/tools/layout_cases.mjs` first). `preview_board.ps1`
renders the actual views offline for design review. `contract_preview.py` and
`drive_pet.py` use temporary loopback tokens and isolated temporary data directories,
never the DSH profile or your saved pet position.

## Windows notifications / Windows 系统通知

When `windowsToast` is on, the Host raises a native Windows toast through
`node-notifier`, whose Windows backend is the bundled `snoretoast-x64.exe`
helper (no PowerShell is involved, so antivirus "hidden PowerShell execution"
rules never fire). Toasts use the AppID `com.deepseek.dsh`. Because the Host
sends them, they appear even when the DSH window is minimized or another
application has focus.

`com.deepseek.dsh` is passed as node-notifier's `appName` (snoretoast's `-appID`),
so the toast's top banner reads **DeepSeek Harness** with the DSH icon rather than
`SnoreToast` with the bread icon.

No setup is needed: the toast image is DSH's logo shipped with the plugin
(`assets/toast-icon.png`, PNG, 128 KB — within snoretoast's 200 KB limit).
Without an explicit image snoretoast embeds its own baked-in bread logo
(`%TEMP%\snoretoast\<version>\logo.png`), so the plugin always passes its own.
To swap the icon, replace that file; a fresh install picks it up
automatically. The top banner's application name and icon resolve through the
AppID `com.deepseek.dsh` registered by DSH Desktop (under
`HKCU\Software\Classes\AppUserModelId\com.deepseek.dsh` and its Start Menu
shortcut).

Requirements and limits:

- The Host must be running on Windows; closing DSH stops reminders.
- Windows Focus Assist / Do Not Disturb and notification settings for the app
  can suppress toasts.
- Sound plays once. Only a page that is visible, focused, and has had its audio
  unlocked by a click or key press tells the Host `?chime=ready`; that page
  plays the chime and the Windows toast is sent silent. In every other case —
  no page, minimized window, unfocused window, a page not yet clicked after a
  refresh, or audio blocked by the browser — the toast carries the system
  notification sound instead. Turning `sound` off disables both. With
  `windowsToast` off and no focused, audio-ready page, no sound is played.
- In a plain browser the in-page chime may stay silent until you have clicked or
  typed in the page once (browser autoplay policy).
- The toast itself is informational: clicking the banner is handled by Windows
  through DSH's Start Menu shortcut (normally bringing DSH to front), not by
  opening a specific Session. Use the board or the in-page card's 打开会话 action
  to jump to a Session.
- Windows Settings → System → Notifications now lists a separate
  `DeepSeek Harness` entry. Earlier per-app toggles for `SnoreToast` do not carry
  over — allow notifications for `DeepSeek Harness` in Windows Settings if
  banners are suppressed. Notifications raised before this fix keep their old
  `SnoreToast` label in Action Center until you clear them manually; every new
  toast uses `DeepSeek Harness`.
- `snoretoast-x64.exe` is unsigned; an antivirus may ask once about it on first
  run — allow once and it is remembered. The dependency ships with the plugin
  (`node-notifier` in `package.json`).

## Webhook push / 外部推送

Configure it from the settings form or preconfigure the Host row in your profile
patch:

```yaml
- id: session-board
  name: '@caojianfei/dsh-session-board'
  config:
    webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/xxxxxxxx'
    webhookKind: feishu
    language: zh
```

Webhook notices are fire-and-forget with a 5 s timeout; a failed delivery is
logged and never disturbs the Session. `max-tokens` is reported as an
output-limit warning rather than a failure. Host-side notices are
operation-level: one notice per finished running interval.

## Turning it off / 关闭

Disable the bundle in **Plugins**. No Session state depends on it. Reading marks
belong to `ui-session-status`, not to this plugin.

## License

MIT
