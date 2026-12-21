# @caojianfei/dsh-session-board / 会话看板

**@caojianfei/dsh-session-board**（会话看板）是一个 DeepSeek Harness（DSH）插件，解决的核心问题是：**多会话并发时，你不知道哪个会话在跑、哪个在等你**。它把跨项目的所有主会话汇总到侧边栏的一块看板上，一眼看清每个会话是进行中、待审批还是失败；同时在一个操作完成、失败或需要你处理时及时提醒你——Windows 系统通知、页内提示卡片、提示音，甚至可以推送到飞书群机器人。你不用再逐个切换会话确认进度，也不会漏掉一个正等待审批的会话。

![进行中视图](docs/running.png)

（英文版见 [README.md](README.md)。）

## 安装

DSH 的插件以 bundle 形式安装，本插件支持三种方式。

### 方式一：从 npm 安装（推荐）

在 DSH 的**插件（Plugins）**页点击 **添加插件（Add plugin）**，输入包名
`@caojianfei/dsh-session-board` 并确认；或让 Agent 通过 `plugin_manager` 工具
以 `@caojianfei/dsh-session-board` 为目标安装。npm 安装自带版本管理与升级。

也可以在 profile 目录用命令行安装：

```bash
pnpm add @caojianfei/dsh-session-board
```

### 方式二：从本地目录安装

1. 克隆本仓库：

   ```bash
   git clone https://github.com/caojianfei/dsh-session-board.git
   ```

2. 打开 DSH 的 **插件（Plugins）** 页面，点击 **添加插件（Add plugin）**，选择克隆得到的
   `dsh-session-board` 目录。安装时 DSH 会自动执行 `pnpm install`（本插件只依赖
   `node-notifier`，用于 Windows 系统通知）并注册 bundle。
3. 安装完成后在 **插件** 页确认 bundle 行处于启用状态，侧边栏随即出现"会话看板"图标。

### 方式三：在 profile 配置中引用

如果你直接管理 profile 的 `cordis.patch.yml`，也可以手动把本目录作为本地包引入；
本地目录安装会以链接方式挂载，之后对目录内文件的修改会在下一次 profile 重组时生效。

### 方式四：通过插件市场索引（Discover 页）

本仓库的 `market/index.json` 是一个 DSH 插件市场 format-1 索引（git 源、commit 固定）。
在 DSH 的 **插件 → 发现（Discover）** 或设置里把这个索引源添加进去（可选，需要先启用
**自定义插件索引** 实验性 bundle）：

```text
git+https://github.com/caojianfei/dsh-session-board.git?path=market%2Findex.json
```

之后就能在 Discover 页浏览并一键安装本插件。

### 环境要求

- DSH 版本 `^0.3.0-rc.4`（见 `package.json` 的 `engines.dsh`）。
- Windows 系统通知功能要求 Host 运行在 Windows 上；其余功能（看板、页内提醒卡片、
  Webhook 推送）不限平台。

## 状态

看板只有四个状态：

| 状态 | 含义 |
|---|---|
| 进行中 | 主会话的 Agent 正在执行；行内显示转圈动画和已运行时长 |
| 待审批 | 有工具批准、用户提问或计划审阅待处理 |
| 失败 | 上一次操作以错误或被拒绝的步骤结束 |
| 空闲 | 没有正在执行的内容 |

没有"已完成"状态：完成是一个**事件**而不是状态。完成的操作只是让会话回到
空闲，并弹出一条提醒。

## 完成如何判定

一次**操作**是 Agent 的一段连续运行区间：

```
agent/status: running ──▶ agent/status: idle      = 一次完成的操作
```

Host 侧监听 `agent/status`、`turn/start`、`turn/end`、`agent/error`、
`approval/request` 和 `user-questions/request`（以 `prepend` 注册，既能观察
每个请求，也能用 `next()` 继续放行）：

| 区间内最后一次闭合的 turn | 看板状态 | 提醒 |
|---|---|---|
| `completed` | 空闲 | 完成 |
| `max-tokens`（回复被截断） | 空闲 · 输出达上限（黄色标签） | 输出上限警告 |
| `running → idle`，最后 turn 为 `error` 或 `blocked` | 失败 | 失败 |
| `running → idle`，最后 turn 为 `aborted` 或 `interrupted` | 空闲（手动停止，不算完成） | 无 |
| 审批或提问待处理 | 待审批（黄色） | 待审批提醒 |
| 审批已答 / 提问已定 | 回到进行中，直到 Agent 空闲 | 无 |
| 该运行区间内没有任何闭合 turn | 空闲 | 无 |
| `forked` | 空闲 | 无 |

只有 `turn/end: completed` 不会触发提醒：一段运行区间可能包含多个 turn，
所以通知在 Agent 上报 `idle` 时发出。如果这个 `idle` 到来时它对应的
`turn/end` 还没被观察到，Host 会从会话日志回读最后一次闭合的 turn，而不是
靠猜——真正的完成永远不会被误判成空闲。

## 只看主会话

看板、角标和所有提醒都会忽略主会话创建出来的子会话。满足以下任一条件的
会话按子会话处理：

- `origin` 是 `subagent` 或 `side`
- 带有 `parentId` / `parentSession`
- `delegationDepth` 大于 0

拥有这些子会话的主会话正常跟踪，所以一个委派了工作的任务仍然只结束一次、
提醒一次。

生命周期判定刻意**不使用**共享的"未读完成"标记——那个标记在你看着会话时
会隐藏，一打开就被清掉。Host 在启动时也会从每个活跃会话的日志种入最后一次
已知结果，但不会为旧结果发提醒。

## 界面

![最近视图](docs/nearly.png)

- **侧边栏 → 会话看板**：默认打开**进行中**。行按项目分组：进行中的行显示
  转圈和已运行 Ns/Nm，待审批的行有黄色描边和阻塞详情，失败的行显示错误，
  空闲的行显示上次结束时间。筛选条带计数：进行中 / 待审批 / 失败 / 最近 /
  全部。点击行任意位置打开会话；未读行（共享阅读标记或未读的失败结果）显示
  圆点，失败的行还提供**标记已读**。
- **项目折叠**：每个项目标题是一个开关。全部默认收起（列表长、最不紧急）；
  进行中、待审批、失败和最近默认展开。在该筛选下手动开关的状态优先生效。
- **目录树形分组**：项目按目录结构解析而不是取末级文件夹名，项目内的会话
  按侧边栏工作区的方式显示为文件夹树。文件夹会被吸收进最近的、要么是已注册
  工作区要么自身有会话的祖先，所以 `lcti/part1` 和 `lcti/part2` 归入 `lcti`，
  `豆包推广/packages/web` 显示为 `豆包推广 → packages → web`。项目根目录跑过的
  会话排最前，然后按紧急程度排列各文件夹；每个文件夹行显示自己的会话数并
  有独立折叠箭头。父级没有任何自身会话的文件夹（如 `C:/w/part4`）保持独立
  分组，不相干的同级目录永远不会被合并。
- **行操作**：⋯ 按钮打开本面板自己的菜单——置顶/取消置顶、重命名、标记
  已读/未读、fork、复制会话 id、归档。每一项都调用侧边栏使用的同一批公开
  Client 服务（置顶/归档/fork 用 `uiWorkspace`，阅读标记用
  `uiSession.sessionStatus`，重命名用保留的 Session face），结果一致，菜单
  本身归本页面所有。重命名弹出小对话框；其他项立即执行并在通知里报告结果，
  真正的失败也会记录到控制台。置顶的会话显示置顶标记并浮到所属项目顶部。
- **导航行计数**：待审批的会话数加未读的失败会话数。把失败行标记已读会
  清掉计数；该行保持失败状态直到下一次运行。
- **顶部居中提醒卡片**：来自 Host 通知流，带项目、标题和阻塞详情。每张卡片
  按自己的时限 9 秒后消失，最多堆叠 3 张。首次连接和 Host 重启只建立基线。
- 空白、子代理、side 和已归档的会话保持隐藏，与侧边栏一致。

## 提醒设置

![提醒设置](docs/setting.png)

点击看板右上角的**提醒设置**。表单通过 profile 的配置编辑器
（`ctx.configEditor.edit`）修改 Host 行的配置并保存到你的 profile patch——
无需手写 YAML：

| 字段 | 默认值 | 含义 |
|---|---|---|
| `notifyCompleted` | `true` | 操作完成时提醒。 |
| `notifyFailed` | `true` | 失败、`blocked` 或输出上限停止时提醒。 |
| `notifyNeedsHuman` | `true` | 有工具批准或用户提问待处理时提醒。 |
| `windowsToast` | `true` | 由 Host 发送 Windows 系统通知（仅 Windows）。 |
| `sound` | `true` | 播放声音。已解锁音频且获得焦点的 DSH 页面播放自己的两音提示音（需要输入时上行，失败时下行）；否则由 Windows 通知自带系统提示音。 |
| `language` | `zh` | 通知、webhook 文本和待处理详情的用词：`zh` 或 `en`。 |
| `cooldownMs` | `1500` | 同一会话同一类提醒的最小间隔（0–60000）。 |
| `webhookKind` | `feishu` | `feishu` 发送 `{msg_type:'text',content:{text}}`；`json` 发送原始通知。 |
| `webhookUrl` | `''` | 任意 `http(s)` 地址即启用 webhook 推送；留空关闭。 |

## Windows 系统通知

`windowsToast` 开启时，Host 通过 `node-notifier` 发送原生 Windows 通知，其
Windows 后端是随包分发的 `snoretoast-x64.exe` 辅助程序——**不经过
PowerShell**，所以杀毒软件的"隐藏执行 PowerShell"规则不会被触发。通知使用
AppID `com.deepseek.dsh`。由于通知由 Host 发出，即使 DSH 窗口最小化或别的
应用在前台也能弹出。

无需任何设置：通知图片使用随插件分发的 DSH logo
（`assets/toast-icon.png`，PNG、128 KB，符合 snoretoast 200 KB 上限）。
不给图片时 snoretoast 会嵌入它自带的面包片 LOGO
（`%TEMP%\snoretoast\<版本>\logo.png`），所以插件总是显式传自己的图。想换
图标直接替换该文件即可，重新安装也会自动生效。通知中心里的应用名通过 DSH
安装时创建的开始菜单快捷方式内嵌的 AppID 解析。

要求与限制：

- Host 必须在 Windows 上运行；关闭 DSH 后不再有提醒。
- Windows 专注助手/勿扰模式以及该应用的通知设置可能抑制通知。
- 声音只播一次。只有可见、聚焦且音频被点击或按键解锁过的页面才会向 Host
  上报 `?chime=ready`；该页面播放提示音，Windows 通知以静音发出。其余情况
  ——没有页面、窗口最小化、窗口失焦、刷新后还没点击过、或浏览器拦截音频——
  由通知自带系统提示音。关闭 `sound` 则两者都静音。`windowsToast` 关闭且
  无就绪页面时不播任何声音。
- 纯浏览器里，页面提示音在你点击或输入过一次之前可能不响（浏览器自动播放
  策略）。
- 通知只是提示：点击它不会聚焦 DSH 或打开会话；请用看板或页内卡片的
  打开会话操作。
- `snoretoast-x64.exe` 未做数字签名；杀毒软件首次运行时可能询问一次——
  放行一次即可记住。该依赖随插件分发（`package.json` 中的 `node-notifier`）。

## 外部推送

在设置表单里配置，或在 profile patch 里预配置 Host 行：

```yaml
- id: session-board
  name: '@caojianfei/dsh-session-board'
  config:
    webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/xxxxxxxx'
    webhookKind: feishu
    language: zh
```

Webhook 通知即发即忘，超时 5 秒；投递失败只记日志，不打扰会话。`max-tokens`
报告为输出上限警告而不是失败。Host 侧的通知是操作级的：一段完成的运行区间
只发一条通知。

## 关闭

在**插件**页停用该 bundle 即可。没有任何会话状态依赖它。阅读标记属于
`ui-session-status`，与本插件无关。

## 许可证

MIT
