# Session Board — @caojianfei/dsh-session-board

**Session Board** is a workspace-enhancement and session-management plugin for **DeepSeek Harness (DSH)**. It solves one core problem: **when many Sessions run concurrently across projects, it is hard to tell at a glance which ones are still working, which are waiting for your approval, and which finished ones should be cleaned up.**

It takes over the left native workspace list by default (while keeping native capabilities intact), adds a full-size cross-project Session board, and layers on multi-channel reminders and live status visualization.

> [!NOTE]
> **Platform support**
> - **Core board & workspace features work cross-platform**: left workspace takeover, the standalone board, status grouping/filtering, one-click expand/collapse, batch archive, in-page reminder cards, sounds, and webhook push are OS-independent and follow DSH's platform.
> - **Windows-only features**:
>   - **Native Windows toast notifications** (relies on the Windows notification system; the setting is automatically disabled on non-Windows hosts);
>   - **Desktop Ragdoll cat pet** (additionally requires **Windows Desktop DSH** — an Electron Host with `ELECTRON_RUN_AS_NODE=1`; unavailable in regular browser mode).
> - **Development environment**: the author primarily develops and verifies on Windows 11 (does not own a Mac; macOS and Linux are not fully tested, and Windows 10 is less verified). Core features should work on other platforms, and compatibility reports are welcome.

中文版说明：[README.zh-CN.md](README.zh-CN.md)

![Session board](docs/会话看板.png)

---

## Highlights: what native Workspaces cannot do

These capabilities go beyond DSH's built-in left workspace browser — they are the main reasons to install this plugin:

### 1. One-click Expand / Collapse All
Native lists require expanding groups one by one. Session Board gives you global expansion controls:
- **Sidebar toolbar**: the expand/collapse icon button on the right of the workspace header expands or collapses every group at once, including nested child workspaces.
- **View & filters menu**: explicit **Expand all / Collapse all** menu items are also available inside the left **View & filters** menu.
- **Smart toggle on the standalone board**: the button on the right of the filter tabs switches label automatically based on current state — **Expand all** when everything is collapsed, otherwise **Collapse all**. It works on every tab (including batch-archive mode), and expansion state is persisted in the shared view preferences (`groupExpansion`).

### 2. Group & Organize Sessions by State
Native grouping only offers *Workspace / Workspace tree / Flat list*, mixing running, blocked, failed, and idle sessions together. Session Board makes state a first-class organizing dimension:
- **Five status filter tabs (sidebar icon chips + board tabs)**: **All / Recent / Running / Awaiting approval / Failed**, each with a live count.
- **Status-focused grouping**: under **All**, sessions group by project/workspace tree (using exact native workspace membership, including ungrouped sessions and nested trees). Switching to any non-`All` status filter keeps only groups that contain matching sessions, prunes empty groups, auto-expands parent groups with matches, and hides blank placeholder rows — effectively collecting the state you care about into one focused view.
- **In-row state overlays in the sidebar**: even while browsing by project under **All**, every row shows a state dot or running spinner, trailing tags such as *Awaiting approval / Awaiting answer / Plan review / Failed*, elapsed or last-active time, and a subagent-running branch marker. Group headers show an amber pending-approval count badge.
- **Navigation badge**: the **Session board** entry in the main left navigation carries a badge counting **Sessions awaiting approval + unread failed Sessions** (amber when approvals are pending, red otherwise; shrinks to a status dot in collapsed rail mode).

### 3. Batch Archive
Native lists archive sessions one row at a time (or via a single workspace's "archive all"). Cleaning up dozens of old sessions across projects is tedious; Session Board adds a dedicated multi-select mode:
- On the standalone board, click **批量归档 / Batch archive** on the **All** tab to enter selection mode.
- Select individual rows, whole project groups (including child workspaces, with tri-state checkboxes), or use **Select all / Deselect all** on the batch bar.
- Live selected-count summary; the confirmation dialog warns how many selected sessions still have active work and **stops those active sessions before archiving**.
- Also supports single-group archiving from the project header **⋯ → Archive this project's sessions…** or the sidebar workspace menu's **Archive all sessions**.
- Restore anytime by switching the left archive filter to **Show all (including archived)** (archived rows show a **Restore** button). Partial failures report *"Archived X, failed Y"* explicitly.

### 4. Native Windows Toast Notifications (Windows only)
Native UI relies on you watching the window or spotting unread marks — easy to miss when minimized. On Windows, Session Board sends native toasts directly from the Host process (on other platforms, use in-page cards, sounds, and webhooks below):
- **Branded as DSH**: uses DSH's registered AppUserModelID `com.deepseek.dsh`, so banners show **DeepSeek Harness** and the DSH icon (not SnoreToast's name and bread logo). The toast body icon is also the bundled DSH logo.
- **Works in the background, zero PowerShell**: powered by `node-notifier` invoking the bundled `snoretoast-x64.exe` — no PowerShell process is spawned, avoiding antivirus rules against hidden PowerShell. Banners appear as long as DSH is running, even minimized or covered.
- **Click to jump straight into the Session**: clicking a toast restores and focuses the main DSH window and opens the exact Session that raised the notification.
- **Smart sound coordination (rings at most once)**: when a DSH page is visible, focused, has `inAppNotification` enabled, and has unlocked browser audio via a click/keypress, that page plays a Web Audio chime and the Windows toast is sent silent. Otherwise (minimized/unfocused, audio locked, etc.), the Windows toast plays the system sound.
- **Independent channels & webhooks**: in-page reminder cards (9s auto-dismiss, max 3 stacked, one-click jump), Feishu custom bot webhooks, and raw JSON webhooks all have independent toggles and cooldowns.

### 5. Desktop Pet (Windows Desktop exclusive)
An original Ragdoll cat living on your Windows desktop turns session status into ambient awareness without switching windows:
- **88×88 DIP always-on-top widget**: 2× supersampled anti-aliased artwork, transparent-pixel hit testing, draggable, never on the taskbar. Position persists across restarts and adapts to multi-monitor work areas and 100%–200% DPI scaling (including negative-coordinate monitors).
- **Three live states (priority: Waiting > Running > Idle)**:
  - **Running**: side-view cat typing briskly at a tiny desk — keycaps sink and glow, code scrolls on screen with a `</>` bubble, typing ~2.6 s then thinking ~0.85 s.
  - **Waiting**: sits facing you with gentle breathing/blinking and an amber `!` badge. Old failed or output-limit records alone do not wake or stress it.
  - **Idle**: curled into a fluffy ball, eyes closed, floating lilac Zzz.
- **Click for bubbles, double-click/right-click for compact board**: single click only pops a playful speech bubble (never interrupts animation or changes state). Double-click or right-click opens a slim compact board (286 DIP default width) with waiting rows first and highlighted blockers; clicking a row safely restores and focuses the DSH main window and opens that Session.
- **Edge tuck & screen avoidance**: tuck against the nearest left/right screen edge showing ~36 DIP of face (hover to slide out, retract 1.1 s after leaving). The compact board flips placement to stay on-screen with its pointer aimed at the cat.
- **Guarded start/stop**: toggled from the quick-toggles group at the top-right of the board page (`.volatile()` config — no plugin remount). Buttons lock during transitions to prevent overlapping cats; startup timeouts or rejected writes roll back to off; crashes retry after 2 s up to 5 consecutive failures with a dismissible error banner on the board.

> **Permission boundary**: the pet only displays status and opens Sessions. Approvals, answers, and plan reviews always stay inside DSH — the pet never grants permission.

### 6. Left Workspace Takeover (on by default)
Rebuilds the left workspace list with higher information density while preserving native behavior:
- **Full native parity**: grouping (**Workspace / Workspace tree / Flat list**), ordering (**Recently updated / Manual order**), and archive filters (**Hide archived / Show all / Only archived**) share native `dsh.workspace.view.v5` preferences. Keeps native directory picking (`directoryFlow`), shared `contextMenus` on `⋯` and right-click, host shortcuts (`session.search`, `workspace.add`, `session.rename`, `session.fork`, `session.archive`, `session.toggleRead`), leading/trailing/hover-action slots, and third-party menu contributions.
- **Enhanced search**: instant match on title, workspace name, path, and session ID, merged with debounced (250 ms) content-search snippets (up to 20 results, graceful fallback and retry on failure). `Enter` opens the first result, `Esc` closes search, and clicking a result reveals it in the tree and opens it.
- **Status filter chips**: compact icon-plus-count chips ordered **All / Recent / Running / Awaiting approval / Failed** with hover labels. Amber/red header badges jump straight to approval or failed filters.
- **Tree & watermark ergonomics**: drag-reorder sibling workspaces and sessions within a group; the group holding the current Session starts open, and collapsed groups use a "Show more (N left) / Show less" watermark (base 5 rows, auto-raised for attention items and current session up to 50).
- **Switch back anytime**: instant live toggle with no page reload; native `ui-workspace` services and state remain alive underneath.

### 7. Failed Outcomes Survive DSH Restarts
Failed Session records persist to `~/.dsh/cache/session-board/failed-sessions.json` (max 30 items, 7-day TTL, 300 ms debounced writes). After a restart, the Host uses the official read-only `sessionQuery` service to verify each Session's latest durable `turn/end` is still `error` or `blocked` (Sessions that succeeded before quitting are not resurrected) and restores them without mounting old Sessions as live Agents or replaying historical notifications.

---

## Installation & Requirements

- **DSH**: `^0.4.0-rc.1` (verified on DSH 0.4.0-rc.2; see `engines.dsh` in `package.json`).
- **OS**: core board and workspace features are OS-independent; **Windows 11** is the author's primary development environment, while macOS, Linux, and Windows 10 are not fully tested.
- **Windows-only feature requirements**:
  - **Windows toast notifications**: Host must run on Windows (uses the bundled `snoretoast-x64.exe`).
  - **Desktop pet**: additionally requires **Windows Desktop DSH** (an Electron Host with `ELECTRON_RUN_AS_NODE=1`). In regular browser mode, the desktop pet switch shows as unavailable.

### Option 1: npm (recommended)
On DSH's **Plugins** page, click **Add plugin** and enter `@caojianfei/dsh-session-board` (or ask an agent to install that target via `plugin_manager`). npm installs come with version management and upgrades.

You can also install from a profile directory via CLI:

```bash
pnpm add @caojianfei/dsh-session-board
```

### Option 2: local directory
1. Clone the repository:
   ```bash
   git clone https://github.com/caojianfei/dsh-session-board.git
   ```
2. On DSH's **Plugins** page, click **Add plugin** and select the cloned `dsh-session-board` directory. DSH runs `pnpm install` (`node-notifier` and `@deepseek-ai/schemastery`) and registers the bundle.
3. Confirm the bundle is enabled on the **Plugins** page; **Session board** appears in the left navigation.

### Option 3: reference in profile config
If you manage your profile's `cordis.patch.yml` directly, mount this directory as a local package there. Local-directory installs are linked, so source edits take effect on the next profile recomposition.

### Option 4: plugin market index (Discover page)
`market/index.json` ships a format-1 market index (npm source, synced on every npm release with version and `engines.dsh`). Add it as an index source under **Plugins → Discover** or settings (requires the **custom plugin indexes** experimental bundle enabled):

```text
git+https://github.com/caojianfei/dsh-session-board.git?path=market%2Findex.json
```

> Maintainer release and DSH compatibility workflow: see [RELEASE.md](RELEASE.md).

---

## Usage Guide

### Left enhanced workspace (default on)
Registered into `sidebar.workspaces` at `priority: -10` without disabling native `ui-workspace`.

- **Header toolbar**: amber/red badges next to the title show approval count (preferred) or failed count — click to toggle that filter. On the right: **Expand/Collapse all**, **Search**, **View & filters** (sliders icon), and **Add workspace (+)**.
- **View & filters menu**:
  - Group by: Workspace / Workspace tree / Flat list
  - Order by: Recently updated / Manual order
  - Archived sessions: Hide archived / Show all (including archived) / Only archived
  - Actions: Expand all, Collapse all, Reminder settings, **Switch back to native workspace list**
- **Switching back to native** (instant and persisted via `takeoverWorkspace` in the profile patch):
  1. Left workspace **View & filters → Switch back to native workspace list**.
  2. On the **Session board** page, turn off **Take over left workspace** in the top-right quick-toggles group.

### Standalone Session board page
Click **Session board** in the main left navigation:

- **Top-right quick toggles**: houses **Desktop pet** (live status text; click failed status to retry) and **Take over left workspace**, plus a separate **Reminder settings** button. Both switches are `.volatile()` and never remount the board plugin.
- **Summary and filter tabs**: live summary `N running · N awaiting approval · N failed · N idle`. Tabs are **All / Recent / Running / Awaiting approval / Failed** with counts; defaults to **All** and remembers the last clicked tab in `localStorage` (`dsh.session-board.filter.v1`).
- **Grouping and ordering**: shares workspace membership and view preferences (`prefs.groupBy`, `prefs.orderBy`, `groupExpansion`) with the sidebar — sessions belong to the registered workspace whose `sessionIds` includes them (others land in **Ungrouped**). *Flat list* merges everything into one session list; *Workspace tree* nests child workspaces before a parent's own sessions; *Workspace* keeps groups flat. Pinned sessions lead non-manual ordering; sibling workspaces can be drag-reordered.
  - Expansion defaults: in tree mode, parents with child workspaces open by default while leaves start folded (except the group containing the current Session); in Workspace mode groups open. Non-`All` filters expand matching groups by default; manual toggles always win afterwards.
- **Row display**: running rows show a spinner and elapsed time (`已运行 Xs/Xm/Xh`); awaiting-approval rows show the blocker (approval / answer / plan review); failed rows show a failure tag; idle rows show last-finished or last-prompted time; `max-tokens` stops add an amber output-limit tag. Unread rows show a dot and offer **Mark read**.
- **Row actions & group menus**: click a row title to open the Session. Right-click or **⋯** uses the host's `contextMenu` / `contextMenus` menu (pin, rename, read/unread, fork, copy sessionId, archive). Project headers offer a new-session button, drag reordering, and a **⋯** menu (new session, expand/collapse, archive project sessions, rename workspace, delete workspace); right-click opens the native workspace menu.
- **Recent filter**: shows main Sessions active within the last `recentHours` hours (default 6, configurable 1–168 in reminder settings) with the active time window labeled above the list.

---

## Session States & Completion Detection

### Four states
The board has exactly four states. There is **no "Completed" state** — completion is an **event**, not a state. A finished operation returns the Session to Idle and fires a completion reminder.

| State | Meaning |
|---|---|
| **Running** | Main Session's Agent is executing; spinner and elapsed time shown. |
| **Awaiting approval** | Tool approval, user question, or plan review pending; amber highlight with the specific blocker. |
| **Failed** | Last operation ended with `error` or `blocked`; failure tag shown and counted in the navigation badge until marked read. |
| **Idle** | Nothing executing and nothing pending. If the last run stopped on `max-tokens`, an output-limit tag is shown. |

### How one operation is measured
The Host defines one **operation** as one continuous running interval of an Agent: `running ──▶ idle` ends an operation. It listens to `agent/status`, `session/event`, `agent/created`, `agent/error`, and `session/disposed`, and registers `approval/request` and `user-questions/request` with `prepend` (observing then delegating via `next()`, never blocking approval flow).

| Outcome when the interval ends | Board state | Reminder |
|---|---|---|
| Last closed turn `completed` | Idle | Completion reminder |
| Last closed turn `max-tokens` | Idle (output-limit tag) | Output-limit warning (under `notifyFailed`) |
| Last turn `error` or `blocked` | Failed | Failure reminder |
| Last turn `aborted` or `interrupted` (manual stop) | Idle | None |
| Approval or question pending (incl. plan review) | Awaiting approval | Needs-human reminder |
| Approval answered / question settled | Back to Running until Agent goes `idle` | None |
| No closed turn in interval, or `forked` | Idle | None |

A lone `turn/end: completed` does not fire a reminder because one interval can contain several turns. If `idle` arrives before its matching `turn/end` is observed, the Host reads the last closed turn back from the Session log rather than guessing.

### Main Sessions only
The board, badge, and reminders ignore child Sessions (`origin` of `subagent` or `side`, having `parentId`/`parentSession`, or `delegationDepth > 0`). Parent main Sessions are tracked normally, so delegated work completes and reminds you once when its own running interval ends. Blank placeholders (`blank`) and archived Sessions stay off the board (archived visibility in the sidebar follows the archive filter). Lifecycle tracking does not rely on the unread-completion mark and seeds recent results on startup without firing historical reminders.

---

## Reminder Settings & Delivery Details

![Reminder settings](docs/会话看板设置.png)

Open **Reminder settings** from the top-right of the board or from **View & filters → Reminder settings** in the taken-over sidebar. Form submissions go through `ctx.configEditor.edit` into this plugin's row in `~/.dsh/profiles/<profile>/cordis.patch.yml` and take effect immediately. If config editing is unavailable, a read-only notice appears and disables the form.

Sections: **Reminder events** (completed / failed & output-limit / needs-human), **Reminder channels & sound** (Windows toast / in-app notification / sound), and **Push & advanced** (language / webhook format / cooldown / recent window hours / webhook URL).

> `desktopPet` and `takeoverWorkspace` are intentionally excluded from this form — their switches live in the board header's quick-toggles group and save independently without overwriting draft fields.

### Configuration reference

All fields can also be set directly in your profile's `cordis.patch.yml`:

| Field | Default | Description |
|---|---|---|
| `notifyCompleted` | `true` | Remind when an operation finishes normally. |
| `notifyFailed` | `true` | Remind on failure, `blocked`, or output limit (`max-tokens`). |
| `notifyNeedsHuman` | `true` | Remind when tool approval, user question, or plan review is pending. |
| `windowsToast` | `true` | Send native Windows toast from the Host (Host must run on Windows). |
| `inAppNotification` | `true` | Show reminder cards at the top of the DSH page; independent of `windowsToast`. |
| `sound` | `true` | Play reminder sound (coordinates page chime and system sound automatically). |
| `language` | `'auto'` | Wording language for Windows toasts, webhook text, and blocker details: `'auto'` (default — follows the current DSH interface language) or any official DSH locale `'zh'`, `'en'`, `'ja'`, `'es'`, `'fr'`, `'de'`, `'ru'`, `'pt'`. The board/sidebar UI, desktop pet, and plugin detail metadata always follow DSH's current interface language (`zh`, `en`, `ja`, `es`, `fr`, `de`, `ru`, `pt`). |
| `cooldownMs` | `1500` | Minimum gap for the same kind on one Session (integer, 0–60000 ms). |
| `recentHours` | `6` | Time window for the **Recent** tab (integer, 1–168 hours). |
| `webhookKind` | `'feishu'` | `'feishu'` posts `{msg_type:'text',content:{text}}`; `'json'` posts the raw notice object. |
| `webhookUrl` | `''` | Webhook URL (`http(s)://...`). Empty disables webhook push. |
| `desktopPet` | `false` | Enable the Windows desktop Ragdoll cat (`.volatile()`, toggled from board header). |
| `takeoverWorkspace` | `true` | Take over native left workspace list (`.volatile()`, toggled from board header or sidebar menu). |

### Windows toast caveats (Windows only)
- **Non-Windows hosts**: the Host skips toast delivery on non-Windows platforms, and the **Windows toast** checkbox in reminder settings is disabled with a notice. In-page notifications, sounds, and webhooks are unaffected.
- **Notification permissions**: Windows Focus Assist / Do Not Disturb and notification settings can suppress banners. Allow notifications for **DeepSeek Harness** under **Windows Settings → System → Notifications** (rules set for `SnoreToast` do not carry over).
- **Unsigned helper**: `snoretoast-x64.exe` is unsigned; antivirus may ask about it on first run — allow it once and it is remembered.
- **Click-through**: clicking a banner wakes the DSH main window (via DSH Desktop's own single-instance focus mechanism) and asks the running foreground DSH page to open that Session (page must be running).

### In-app cards & sound coordination
- Each in-page card has its own 9-second timer, stacks up to 3, and offers manual dismiss or **Open session**. Initial connection and first sync after a Host restart only establish a baseline sequence — historical notices never pop up. Turning `inAppNotification` off clears current cards.
- With `sound` on, each reminder sounds at most once: a visible, focused page with `inAppNotification` on and unlocked browser audio claims playback (`?chime=ready`) and plays a two-note Web Audio chime (rising for needs-human/completed, falling for failed/truncated) while the toast is silent. In all other cases the Windows toast carries the system sound. `sound: false` silences both.

### Webhook push
Configure in the modal or in `cordis.patch.yml`:

```yaml
- insert:
    - id: session-board
      name: '@caojianfei/dsh-session-board'
      config:
        webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/xxxxxxxx'
        webhookKind: feishu
        language: zh
```

- **Fire-and-forget**: 5-second timeout; errors or non-2xx responses are logged (`session-board: webhook ...`) and never disrupt a Session.
- **Payloads**:
  - `feishu`: `{ "msg_type": "text", "content": { "text": "..." } }` containing headline (e.g. `✅ 会话完成｜title`), project, and detail.
  - `json`: raw object with `kind` (`completed` / `failed` / `truncated` / `attention`), `sessionId`, `title`, `project`, `text`, `detail`, `reason`, and `at` (ISO timestamp).
- Respects `cooldownMs`. The Host notice feed keeps at most 50 notices, caps titles at 200 characters and details at 500 characters.

---

## Development checks

With dependencies installed (`pnpm install`), run the Node test suites:

```bash
node --test tests/*.test.mjs pet/tests/layout.test.mjs pet/tests/release.test.mjs
```

PowerShell 5.1 suites for the desktop pet (generate shared layout cases with `node pet/tools/layout_cases.mjs` first):

- `pet/tests/animation.tests.ps1`
- `pet/tests/interaction.tests.ps1`
- `pet/tests/layout.tests.ps1`

Review tools: `pet/tests/preview_board.ps1` renders pet views offline; `pet/tests/contract_preview.py` and `pet/tests/drive_pet.py` use temporary loopback tokens and isolated data directories, never your real DSH profile or saved pet position.

## Turning it off

Disable or remove the bundle on DSH's **Plugins** page. No Session data depends on this plugin: read/unread marks belong to `ui-session-status`, and disabling this bundle does not affect your Session data or read state.

## License

MIT
