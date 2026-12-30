# @caojianfei/dsh-session-board / 会话看板

**@caojianfei/dsh-session-board** (Session board) is a plugin for DeepSeek Harness (DSH). It solves one core problem: **when many Sessions run concurrently, you cannot easily tell which one is still working and which one is waiting for you.** It brings every main Session across projects onto a single board plus an enhanced left workspace list, separating running, awaiting-approval, failed, and idle work at a glance. When an operation finishes, fails, hits its output limit, or needs your input, it reminds you promptly through a native Windows toast, in-page reminder cards, a chime, or a webhook (Feishu custom bot or raw JSON). An optional Windows desktop Ragdoll cat pet mirrors the live state on your desktop.

> [!IMPORTANT]
> **Windows-only plugin (please read before installing)**
>
> - **This plugin works only on Windows** — macOS, Linux, and other operating systems are not supported.
> - **The author does not own a Mac**, so there is no macOS environment for development, adaptation, or testing.
> - **This project is developed on Windows 11, and only Windows 11 is guaranteed to work properly.** Windows 10 and other OS versions are untested and come with no compatibility guarantee. Do not install on non-Windows systems.

中文版说明：[README.zh-CN.md](README.zh-CN.md)。

![Session board](docs/会话看板.png)

## Highlights

- **Cross-project Session overview**: groups main Sessions by registered Workspace, with tree nesting, a flat list, and five filters (All / Recent / Running / Awaiting approval / Failed).
- **Left workspace takeover (on by default)**: replaces the left workspace browser without disabling native `ui-workspace`, keeping native grouping, ordering, search, menus, shortcuts, and workspace management while adding board status signals.
- **Timely multi-channel reminders**: native Windows toasts branded as DeepSeek Harness, in-page reminder cards, Web Audio chimes (coordinated with system toast sounds so audio never plays twice), and Feishu or raw JSON webhooks.
- **Failed results survive restarts**: failed Sessions are cached on disk, verified after restart against their latest durable `turn/end` via `sessionQuery`, and restored without mounting old Sessions or replaying old reminders.
- **Desktop pet (optional)**: an always-on-top Windows desktop Ragdoll cat with three-state animation, click bubbles, a compact board, edge tucking, and per-monitor DPI support.

## Installation

> **Before installing: Windows only, and guaranteed only on Windows 11 (the author has no Mac; macOS and Linux are not supported).**

DSH plugins install as bundles. There are four ways to install this plugin:

### Option 1: install from npm (recommended)

On DSH's **Plugins** page, click **Add plugin** and enter `@caojianfei/dsh-session-board`; or ask an agent to install it through the `plugin_manager` tool with `@caojianfei/dsh-session-board` as the target. npm installs come with version management and upgrades.

You can also install it from the profile directory on the command line:

```bash
pnpm add @caojianfei/dsh-session-board
```

### Option 2: install from a local directory

1. Clone this repository:

   ```bash
   git clone https://github.com/caojianfei/dsh-session-board.git
   ```

2. Open the **Plugins** page in DSH, click **Add plugin**, and pick the cloned `dsh-session-board` directory. DSH runs `pnpm install` for you (`node-notifier` powers Windows toasts and `@deepseek-ai/schemastery` validates config) and registers the bundle.
3. Confirm the bundle row is enabled on the **Plugins** page; the **会话看板 / Session board** entry then appears in the left navigation.

### Option 3: reference it from your profile config

If you manage your profile's `cordis.patch.yml` directly, mount this directory as a local package there. A local-directory install is linked, so source edits take effect at the next profile recomposition.

### Option 4: through the plugin market (Discover page)

This repository ships a DSH plugin market format-1 index at `market/index.json` (npm source, automatically synced with every npm release for version and `engines.dsh`). Add it as an index source under DSH's **Plugins → Discover** or settings (optional; enable the **custom plugin indexes** experimental bundle first):

```text
git+https://github.com/caojianfei/dsh-session-board.git?path=market%2Findex.json
```

The plugin then appears on the Discover page for one-click installation.

> Release and DSH version-compatibility workflow for maintainers: see [RELEASE.md](RELEASE.md).

### Requirements

- **Operating system (mandatory)**: **Windows only, and guaranteed only on Windows 11**. The author has no Mac computer; this project was developed on Windows 11 and **has not been tested on macOS, Linux, or Windows 10 — none of which are supported or guaranteed**.
- DSH `^0.4.0-rc.1` (see `engines.dsh` in `package.json`).
- **Windows toasts** use the Windows-native `snoretoast-x64.exe` helper and are only supported on Windows.
- **The desktop pet** additionally requires **Windows Desktop DSH** (an Electron Host with `ELECTRON_RUN_AS_NODE=1`). When using a regular browser on Windows, the board and Windows toasts work, but the desktop pet switch shows as unavailable.

## Session states and completion detection

### Four states

The board has exactly four states:

| State | Meaning |
|---|---|
| **Running** | The main Session's Agent is executing; the row shows a spinner and elapsed time (s / m / h / d) |
| **Awaiting approval** | A tool approval, user question, or plan review is pending; shown in amber with the specific blocker (approval / answer / plan review) |
| **Failed** | The last operation ended with `error` or `blocked`; marked as failed and counted in the navigation badge until marked read |
| **Idle** | Nothing is executing and nothing is pending. If the last run stopped on `max-tokens`, an **Idle · output limit** tag is shown |

There is no "Completed" state: completion is an **event**, not a state. A finished operation returns the Session to Idle and raises a completion reminder.

### How one operation is measured

The Host treats one **operation** as one continuous running interval of an Agent:

```text
agent/status: running ──▶ agent/status: idle   =   one operation ended
```

The Host listens to `agent/status`, `session/event`, `agent/created`, `agent/error`, and `session/disposed`, and registers `approval/request` and `user-questions/request` with `prepend` (observing each request and delegating with `next()`):

| Outcome when the interval ends | Board state | Reminder |
|---|---|---|
| Last closed turn `completed` | Idle | Completion reminder |
| Last closed turn `max-tokens` | Idle (with an output-limit tag) | Output-limit warning (controlled by `notifyFailed`) |
| `running → idle`, last turn `error` or `blocked` | Failed | Failure reminder |
| `running → idle`, last turn `aborted` or `interrupted` | Idle (stopped manually, not a completion) | None |
| Approval or question pending (including plan review) | Awaiting approval | Needs-human reminder |
| Approval answered / question settled | Back to Running until the Agent goes `idle` | None |
| No closed turn in that running interval | Idle | None |
| `forked` | Idle | None |

A lone `turn/end: completed` does not fire a reminder, because one running interval can contain several turns. If `idle` arrives before its matching `turn/end` has been observed, the Host reads the last closed turn back from the Session log rather than guessing.

### Main Sessions only

The board, the badge, and every reminder ignore child Sessions spawned by a main Session. A Session is treated as a child when any of these holds:

- `origin` is `subagent` or `side`
- it carries a `parentId` (the Host also checks `parentSession`)
- `delegationDepth` is greater than 0

The parent main Session is tracked normally, so delegated work still completes and reminds you once, when its own running interval ends. Blank placeholder Sessions (`blank`) and archived Sessions do not appear on the board (archived visibility in the taken-over sidebar follows the archive filter).

Lifecycle tracking deliberately does not depend on the shared unread-completion mark (which clears as soon as you open the Session). At startup, the Host seeds the latest known result from live Session logs without firing reminders for historical results.

## Interface and usage

### 1. Left workspace takeover (default on)

By default the plugin registers into `sidebar.workspaces` at `priority: -10`, taking over the native left workspace browser while keeping `ui-workspace` services, overlays, and state alive. As shown on the left of the screenshot above, the enhanced sidebar provides:

- **Toolbar and attention badges**: small amber/red count badges next to the section title show pending-approval count (preferred) or failed count, and clicking one toggles that filter. On the right are one-click expand/collapse, search, the View & filter menu (sliders icon), and Add workspace (`+`).
- **Icon filter chips**: compact icon-plus-count chips in **All / Recent / Running / Awaiting approval / Failed** order, with full labels on hover. Non-`All` filters hide workspace groups with zero matches, expand matching groups, and hide blank placeholder rows; switching back to `All` restores the full workspace inventory.
- **Native workspace features preserved**:
  - Grouping by **Workspace / Workspace tree / Flat list**, ordering by **Recently updated / Manual order**, and archive filters **Hide archived / Show all (including archived) / Only archived**. View preferences are shared with native through `dsh.workspace.view.v5`.
  - **Search**: opened via the search icon or the `session.search` shortcut (automatically following DSH's shortcut settings). Matches titles, workspace names, paths, and session ids immediately, then merges debounced (250 ms) content-search snippets (up to 20 results, with a fallback notice and retry when content search fails). `Enter` opens the first result, `Esc` closes search, and clicking a result reveals it in the tree and opens it.
  - **Add workspace**: uses the composed native directory-picker flow (`directoryFlow`) and supports the `workspace.add` shortcut.
  - **Session menus and shortcuts**: `⋯` and right-click open the host's shared `contextMenus` menu (pin, rename, read/unread, fork, copy Session ID, archive/unarchive, plus third-party items). Host shortcuts such as `session.rename`, `session.fork`, `session.archive`, and `session.toggleRead` keep working, as do leading/trailing/hover-action slots.
  - **Workspace management**: hovering a group header offers new-session creation and a menu for expand/collapse, rename, archive all (active sessions are stopped after confirmation before archiving), and delete workspace, while preserving third-party `workspace` menu contributions (such as "Reveal in file manager"). Pinned Sessions lead in non-manual order; sibling workspaces and sessions within an account can be drag-reordered.
  - **Geometry, scrolling, and safety**: 32 px rows, a 36 px toolbar, a 5-row base watermark ("Show more / Show less", auto-expanding up to 50 for attention items), rail-mode search/add icons when the sidebar is collapsed, and an error boundary that isolates rendering faults without affecting Session data.

To **switch back to the native workspace list** (both apply immediately without a page reload and persist `takeoverWorkspace` to the profile patch):

1. In the left workspace header, choose **View & filters (sliders icon) → Switch back to native workspace list**.
2. On the **Session board** page, turn off **接管左侧工作区 / Take over left workspace** in the top-right quick-toggles group.

### 2. Standalone Session board page

Click **会话看板** in the left navigation to open the full-size board page (shown in the screenshot above):

- **Top quick-toggles group and settings button**: the combined control on the top right houses the **Desktop pet** switch (with live status text and click-to-retry on failure) and the **Take over left workspace** switch. Both are `.volatile()` settings, so toggling either never remounts the board plugin. Next to it, **提醒设置** opens the reminder-settings modal.
- **Summary and filter tabs**: below the subtitle, a live summary shows `N running · N awaiting approval · N failed · N idle`. Tabs are ordered **All / Recent / Running / Awaiting approval / Failed**. First visit defaults to **All**, and the last clicked tab is remembered in `localStorage` (`dsh.session-board.filter.v1`).
- **Workspace-aligned tree grouping**: the board uses the same grouping rules as the sidebar — a Session belongs to the registered Workspace whose `sessionIds` contains it (never to an unregistered intermediate folder), child workspaces render before their parent's own Sessions, group order follows the Host workspace order (sibling workspaces can be drag-reordered), and Sessions within a group follow the shared recency/manual ordering preference with pinned Sessions first.
  - Expansion defaults follow the view mode (in tree mode, parents with child workspaces open while leaf workspaces follow view preferences; in Workspace mode groups open). Non-`All` filters expand matching groups by default, and a manual toggle always wins afterwards.
  - Right-side buttons offer **Expand all / Collapse all** (available on every tab, including batch archive mode), **Batch archive** (on the **All** tab only), **Add workspace**, and **New session**.
- **Row display and actions**:
  - Running rows show a spinner and elapsed time (`已运行 Xs/Xm/Xh`), awaiting-approval rows show the blocking detail, failed rows show a failure tag, and idle rows show last-finished or last-prompted time; idle rows that hit `max-tokens` carry an amber output-limit tag. Unread rows show a dot and offer **Mark read**.
  - Clicking the row opens the Session. Right-click or **⋯** prefers the host's `contextMenu.button` / `contextMenus` native menu (falling back to the board's own menu), supporting pin/unpin, rename, mark read/unread, fork, copy Session ID, and archive — all backed by the same public Client services the sidebar uses (`uiWorkspace`, `uiSession.sessionStatus`, and Session services).
- **Batch archive**: on the **All** tab, click **批量归档** to enter selection mode and select individual rows or whole project groups (with Select all / Deselect all). Confirmation shows how many selected Sessions still have active work, and those Sessions are stopped before being archived. Archived Sessions can be restored by switching the left archive filter to "Show all (including archived)".
- **Project group menu**: each workspace header provides a new-session button and a **⋯** menu (new session, expand/collapse, archive this project's sessions, rename workspace, delete workspace); right-clicking the header opens the native workspace menu.
- **Recent filter**: the **Recent** tab shows main Sessions active within the last `recentHours` hours (default 6, configurable from 1–168 in reminder settings) and labels the active time window above the list.

### 3. Sidebar navigation badge

The trailing badge on the **会话看板** row (`sidebar.panellist.trailing`) counts **Sessions awaiting approval + unread failed Sessions**:

- It is amber when approvals are pending, otherwise red, and hidden when the count is zero.
- Marking a failed row as read removes it from the badge; the row itself stays **Failed** until its next run.
- In collapsed rail mode, the badge shrinks to a small status dot.

### 4. In-page reminder cards

When `inAppNotification` is on, fresh notices from the Host raise cards centered at the top of the page with project, title, blocking detail, and an **Open session** action:

- Each card has its own 9-second deadline, at most 3 stack at once, and cards can be dismissed manually.
- The first connection and the first sync after a Host restart only establish a baseline sequence — historical notices never pop up.
- Turning `inAppNotification` off clears current cards and stops new ones (without affecting Windows toasts or webhooks).

### 5. Failed outcomes survive DSH restarts

Failed Session records are cached in `~/.dsh/cache/session-board/failed-sessions.json` (up to 30 items, 7-day TTL, written with a 300 ms debounce). After a DSH restart, the Host uses the official read-only `sessionQuery` service to verify that each Session's latest durable `turn/end` is still `error` or `blocked` (Sessions that succeeded before quitting are not resurrected) and restores them to the failed list without mounting all of those old Sessions as live Agents.

## Reminder settings

![Reminder settings](docs/会话看板设置.png)

Click **提醒设置** at the top-right of the board, or choose **提醒设置** in the sidebar's **View & filters** menu — both open the same modal dialog. It uses grouped cards inside a scrollable body with a fixed footer: close it with `Esc`, the `×` button, the mask, or **Cancel**, and submit with **Save settings**. The form saves through the profile's config editor (`ctx.configEditor.edit`) into this plugin's row in `~/.dsh/profiles/<profile>/cordis.patch.yml`, taking effect immediately without editing YAML by hand. If config editing is unavailable in the current environment, the modal shows a read-only notice at the top and disables the form.

The modal is organized into three sections:

- **Reminder events**: finished tasks (`notifyCompleted`), failed tasks or output-limit stops (`notifyFailed`), and human attention needed — approvals/questions (`notifyNeedsHuman`).
- **Reminder channels & sound**: Windows toast (`windowsToast`), in-app notification (`inAppNotification`), and reminder sound (`sound`).
- **Push & advanced**: notice language (`language`), message format (`webhookKind`), per-kind cooldown in milliseconds (`cooldownMs`), recent window in hours (`recentHours`), and webhook URL (`webhookUrl`).

> **Note**: `desktopPet` and `takeoverWorkspace` are intentionally **not** in this form. Their switches live in the quick-toggles group at the top of the board page, save independently in real time, and never wipe half-typed fields in the settings draft.

Full configuration reference (all fields can also be set directly in the profile patch):

| Field | Default | Description |
|---|---|---|
| `notifyCompleted` | `true` | Remind when an operation finishes normally. |
| `notifyFailed` | `true` | Remind on failure, `blocked`, or an output-limit (`max-tokens`) stop. |
| `notifyNeedsHuman` | `true` | Remind when a tool approval or user question (including plan review) is pending. |
| `windowsToast` | `true` | Send a native Windows toast from the Host (only when the Host runs on Windows). |
| `inAppNotification` | `true` | Show reminder cards inside the DSH page; independent of `windowsToast` — enable either or both. |
| `sound` | `true` | Play a reminder sound (see sound coordination below). |
| `language` | `'zh'` | Wording language for system toasts, webhook text, and blocking details: `zh` or `en`. Affects reminder text only; the page UI still follows DSH's language setting. |
| `cooldownMs` | `1500` | Minimum gap for the same kind on one Session (integer, 0–60000 ms). |
| `recentHours` | `6` | Time window for the **Recent** tab (integer, 1–168 hours). |
| `webhookKind` | `'feishu'` | `feishu` posts `{msg_type:'text',content:{text}}`; `json` posts the raw notice object. |
| `webhookUrl` | `''` | Webhook URL (`http(s)://...` or empty). Empty disables webhook push. |
| `desktopPet` | `false` | Enable the Windows desktop Ragdoll cat pet (volatile, toggled from the board header). |
| `takeoverWorkspace` | `true` | Take over the native left workspace list (volatile, toggled from the board header or sidebar view menu). |

## Reminder delivery details

### Windows toast notifications

When `windowsToast` is enabled and the Host runs on Windows, the Host sends native toasts through `node-notifier` using the bundled `snoretoast-x64.exe` helper — **no PowerShell is involved**, so antivirus rules against hidden PowerShell execution do not fire.

- **App identity**: toasts pass DSH's registered AppUserModelID `com.deepseek.dsh` as `node-notifier`'s `appName` (snoretoast's `-appID`), so the banner header reads **DeepSeek Harness** with the DSH icon rather than SnoreToast with the bread icon.
- **Body icon**: the plugin explicitly passes its bundled DSH logo (`assets/toast-icon.png`, 128 KB — within snoretoast's 200 KB limit), preventing snoretoast from embedding its fallback logo.
- **Works in the background**: because the Host process sends them, banners appear even when the DSH window is minimized or covered by another app, as long as DSH is running.

Caveats:

- Windows Focus Assist / Do Not Disturb and notification settings can suppress banners. Allow notifications for `DeepSeek Harness` under **Windows Settings → System → Notifications** (per-app rules previously set for `SnoreToast` do not carry over).
- `snoretoast-x64.exe` is unsigned; an antivirus may ask about it on first run — allow it once and it is remembered.
- Clicking a toast banner is handled by Windows through DSH's Start Menu shortcut (normally bringing DSH to front), not by opening a specific Session. Use the in-page card's **Open session** action or click a board row to jump directly.

### Sound coordination (play once)

With `sound` on, each reminder sounds at most once:

- If a DSH page has **`inAppNotification` enabled, is visible and focused, and has unlocked browser audio via a click or key press**, it polls the Host with `?chime=ready` to claim sound playback. That page plays a two-note Web Audio chime (rising for needs-human and completed, falling for failed/truncated), and the Windows toast is sent silent.
- In every other case (window minimized or unfocused, page not clicked since a refresh, browser audio still blocked, in-app notifications off, or no open page), the Windows toast carries the system notification sound instead.
- Turning `sound` off silences both channels. If `windowsToast` is off and no page is audio-ready, nothing plays. Sound playback is best-effort and never blocks delivery.

### Webhook push

Configure it in the **Push & advanced** section of the settings modal, or preconfigure the row in your profile's `cordis.patch.yml`:

```yaml
- insert:
    - id: session-board
      name: '@caojianfei/dsh-session-board'
      config:
        webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/xxxxxxxx'
        webhookKind: feishu
        language: zh
```

Delivery behavior:

- **Fire-and-forget**: 5-second timeout. Network errors and non-2xx responses are logged to the Host log (`session-board: webhook ...`) and never disrupt a Session.
- **Payloads**:
  - `feishu`: `{ "msg_type": "text", "content": { "text": "..." } }`, where text includes the headline (e.g. `✅ 会话完成｜title`), `Project: ...`, and blocker/error detail.
  - `json`: a raw JSON object with `kind` (`completed` / `failed` / `truncated` / `attention`), `sessionId`, `title`, `project`, `text`, `detail`, `reason`, and `at` (ISO timestamp).
- Webhooks respect the same `cooldownMs` de-duplication window. The Host notice feed keeps at most 50 recent notices, caps titles at 200 characters and details at 500 characters.

## Desktop pet

Turn on **Desktop pet** in the quick-toggles group at the top-right of the **Session board home page** (no need to open reminder settings) to place an original Ragdoll cat on your Windows desktop. At **88×88 DIP** (2× supersampled anti-aliased frames), it is compact, draggable, always on top, and never appears on the taskbar. Its real state follows **Waiting > Running > Idle**:

| Actual state | What the Ragdoll cat does |
|---|---|
| Work is running and nothing waits for you | **Side-view** Ragdoll on a lilac floor cushion at a small desk: profile sapphire eye locked onto the screen, both paws alternating strictly on visible keycaps (left paw on far-left keys, right paw on near-right keys) as struck keys sink and glow mint. Each tap writes code onto the display with finished lines scrolling up, alongside a `</>` bubble. It types briskly for ~2.6 s, then pauses ~0.85 s to think (head tilted, half-closed lids, cursor blinking, bubble switching to `...`). |
| Any main Session awaits approval or an answer (even while work runs) | Sits facing you with both front paws neatly on the ground, breathing and blinking gently under a bright amber `!` badge. |
| No running or waiting Session | Curls into a round ball wrapped in its fluffy tail, eyes closed, breathing slowly with floating lilac Zzz. Old failed or output-limit records alone do not wake it. |

Interactions:

- **Single-click only pops a speech bubble — it never changes state**: sleeping pops a playful dream-talk bubble, working pops short coding quips, and waiting pops an approval nudge. Bubbles last ~2.4 s, never repeat the previous line back-to-back, never interrupt the current animation, and never toggle the board. Dragging never triggers a single-click effect, and hovering over the cat shows no status card.
- **Double-click or right-click for the compact board**: double-clicking the cat within the OS double-click interval (without firing the first click's bubble) or choosing **Open/Hide session board** from the right-click menu toggles a slim card (**286 DIP** default width, **320 DIP** max height). Waiting rows come first with highlighted blockers; running rows show live elapsed time. Clicking a row switches DSH to that Session and collapses the board. `×`, `Esc`, or right-clicking the board hides it; **Turn off pet** at the bottom saves the setting and closes the pet.
- **Right-click menu & edge tuck**: the right-click menu offers `Open/Hide session board`, `Tuck against screen edge`, and `Hide and turn off pet`. Edge tuck slides the cat to its nearest left/right screen border leaving ~36 DIP peeking out; hovering slides it fully out and leaving for 1.1 s tucks it back. Dragging it away exits tuck mode. Turning off has a 4-second local fallback so a broken bridge never leaves a stuck window.
- **Edge avoidance & mixed displays**: the compact board prefers right, then left, below, and above, flips away from screen edges and aligns its pointer to the cat. Physical-pixel anchoring respects each monitor's real work area and per-monitor DPI scaling, including negative-coordinate monitors and 100%–200% scaling.
- **Dragging, persistence & accessibility**: drag by visible pixels; the position is clamped into the work area and saved in `pet-window.json`, returning to the nearest usable monitor on restore even after unplugging a display. Assistive technology can invoke the cat button (popping the matching bubble). When Windows animations are turned off, the pet keeps distinct static postures and badges.
- **Authority boundary & runtime**: approvals, answers, and plan reviews stay in DSH — the pet never grants permission. It runs on built-in Windows WPF and PowerShell 5.1 (no browser, Electron, or Python needed at runtime) and reads bundled PNG frames; `pet/tools/cat_art.py` is only an authoring script.
- **Guarded start/stop transitions**: `desktopPet` persists via `.volatile()` config without remounting the board plugin. During transitions the switch shows `正在开启… / 正在关闭…` and locks against rapid clicks until the pet window reports ready or the old process has truly exited. Re-enabling during shutdown waits for the old process to exit first, so two pets never overlap. Startup timeouts or rejected config writes roll the switch back to off with a visible reason. Crashes retry after 2 s, stopping after five consecutive failures (a dismissible error banner on the board explains what happened).

## Development checks

With dependencies installed (`pnpm install`), run the repository's Node test suites:

```bash
node --test tests/*.test.mjs pet/tests/layout.test.mjs pet/tests/release.test.mjs
```

PowerShell 5.1 test suites for the desktop pet (generate shared layout cases with `node pet/tools/layout_cases.mjs` first):

- `pet/tests/animation.tests.ps1`
- `pet/tests/interaction.tests.ps1`
- `pet/tests/layout.tests.ps1`

Additional review and contract tools: `pet/tests/preview_board.ps1` renders the actual views offline for design review; `pet/tests/contract_preview.py` and `pet/tests/drive_pet.py` use temporary loopback tokens and isolated temporary data directories, never your real DSH profile or saved pet position.

## Turning it off

Disable or remove the bundle on the **Plugins** page in DSH. No Session state depends on this plugin: read/unread marks belong to `ui-session-status`, and disabling this bundle does not affect your Session data or reading marks.

## License

MIT
