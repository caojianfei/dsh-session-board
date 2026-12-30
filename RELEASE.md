# 发布与 DSH 版本跟进手册

本文说明 `@caojianfei/dsh-session-board`（会话看板）的发布渠道、日常发版步骤，以及后续 DSH 升级时的兼容跟进机制。

## 一、发布渠道总览

| 渠道 | 用户安装方式 | 自动升级支持 | 自动化程度 |
|---|---|---|---|
| **npm（主渠道）** | 插件 → 添加插件 → 输入 `@caojianfei/dsh-session-board` | ✅ DSH 原生支持检查/一键更新 | 推 tag 后 GitHub Actions 自动发布 |
| **插件市场索引（Discover 页）** | 添加索引源 `git+https://github.com/caojianfei/dsh-session-board.git?path=market%2Findex.json` | ✅ npm 源版本由 DSH 按版本号识别更新 | 发版后自动同步 `market/index.json` |
| **GitHub 仓库 / 本地目录** | 克隆仓库后通过「添加插件」安装本地目录 | 本地 link 目录靠手动 pull | 随 git push 更新 |

> 为什么市场索引改用 `source: { "type": "npm" }`？因为 DSH 的 `plugin-manager` 只对 registry（npm）来源的插件提供版本列表查询和一键升级；Git 分支/tag 安装的副本不支持自动版本列表更新。`market/index.json` 由 `scripts/sync-market.mjs` 维护：npm 上已发布的版本标为 npm 源，尚未发到 npm 的历史 Git 版本保留其 commit 固定源。

---

## 二、首次发布前的一次性准备

1. **npm 账号准备（OIDC Trusted Publishing，无需长期 token）**：
   `release.yml` 已配置 `id-token: write` 并使用 `npm publish --access public --provenance` 通过 OIDC 发布（不受 npm 停用 bypass-2FA token 直发的影响）。一次性绑定步骤：
   - 先开启 npm 账号的 2FA（`npm profile enable-2fa auth-and-writes`），并用 `npm login` 登录。
   - 首次包尚未发布时，先在本地执行 `npm publish --access public` 发出首个版本。
   - 打开 `https://www.npmjs.com/package/@caojianfei/dsh-session-board/settings`，在 **Trusted publishing** 中添加 GitHub Actions：Organization/user 填 `caojianfei`、Repository 填 `dsh-session-board`、Workflow filename 填 `release.yml`、Environment 留空并保存。
   - 不需要在 GitHub 仓库配置 `NPM_TOKEN` Secret。若将来改用其他 CI 不支持 OIDC 的环境，可使用 `stage-only` token（`npm stage publish`）并在 npm 网页用 2FA 人工批准后上架。
2. **仓库权限设置**：
   - 进入 GitHub 仓库 **Settings → Actions → General**，确认 **Workflow permissions** 设为 *Read and write permissions*，并勾选 *Allow GitHub Actions to create and approve pull requests*（用于兼容巡检自动提 PR）。
   - 如果 `main` 分支开了严格保护（禁止直推），`release.yml` 最后一步推送 `market/index.json` 会失败；可以把保护规则放宽给 `github-actions[bot]`，或手动同步索引后再 push。

## 三、日常发一个新版本（以 1.1.0 为例）

### 自动方式（推荐）

```bash
# 1. 确保 main 分支干净，先同步市场索引并提交
node scripts/sync-market.mjs

# 2. 更新版本并打 tag（会自动改 package.json 的 version 并创建 v1.1.0 tag）
npm version minor -m "chore(release): v%s"   # 补丁版用 npm version patch
git push origin main
git push origin v1.1.0
```

推送 `v1.1.0` 后，`Release` 工作流会自动：
1. 在 `windows-latest` 上跑全部 Node 和 PowerShell 5.1 测试；
2. 校验 tag 与 `package.json` 版本一致；
3. 发布到 npm（`--access public`）；
4. 调用 `node scripts/sync-market.mjs` 用真实 npm 发布时间回填 `market/index.json` 并推回 `main`。

也可以在 GitHub 网页 **Actions → Release → Run workflow** 手动触发一次 `dry_run: true`（默认）来做发布预演（只跑测试和 `npm publish --dry-run`，不真发版、不改仓库文件）。

### 本地手动兜底方式（未配好 CI 时）

```bash
npm login
node scripts/sync-market.mjs
npm publish --access public
git tag v1.1.0
git push origin main --follow-tags
# 注意：本地手动发布后，务必再执行一次下面的命令并 push，把 npm 真实 publish 时间写回索引：
npm view @caojianfei/dsh-session-board version   # 确认 registry 已同步（镜像可能有延迟）
node scripts/sync-market.mjs
git add market/index.json && git commit -m "chore(market): sync after v1.1.0 release" && git push
```

---

## 四、DSH 版本更新后如何跟进

DSH 升级后会检查插件 `package.json` 中的 `engines.dsh`。当前为 `^0.4.0-rc.1`，能兼容 `0.4.x`（含后续 rc 和正式版），但一旦 DSH 进入 `0.5.x` 就会被拦截。

### 1. 自动巡检（已配置 `.github/workflows/dsh-compat-watch.yml`）

- **频率**：每天 UTC 01:00（北京时间 09:00）自动运行，也可在 **Actions → DSH Compatibility Watch → Run workflow** 手动指定 DSH 版本或 dist-tag（`latest` / `next`）。
- **做什么**：脚本 `scripts/check-dsh-compat.mjs` 会把候选版 `@deepseek-ai/dsh` 安装到独立临时目录，执行：
  1. **静态检查**：核对 `package.json` 的 `dsh.client.inject` 里所有 `@deepseek-ai/*` 包在新版 DSH 中是否仍然存在；
  2. **全量测试**：运行 `tests/*.test.mjs`、`pet/tests/release.test.mjs` 及 PowerShell 5.1 测试；
  3. **提取迁移指南**：读取新版包内 `docs/upgrade-guide/README.md` 中跨越版本的指南摘要。
- **结果分流**：
  - **兼容**：自动把插件版本号 `patch + 1`，并把验证通过的 DSH 版本追加进 `engines.dsh`（如 `^0.4.0-rc.1 || ^0.5.0-rc.1`），同步 `market/index.json` 和 `README` 中的版本说明，更新 `.github/dsh-compat-state.json`，并提交一个带详细报告的 PR（在仓库允许 Auto-merge 时会自动合并；合并后仍需推 `vX.Y.Z` tag 触发 npm 发版——见下方提示）。
  - **不兼容**：以退出码 `2` 结束，自动创建（或追加评论到）标题为 `DSH <版本> 兼容性适配跟踪` 的 GitHub Issue，附上失败测试日志和升级指南摘录。此时**不会修改** `main` 分支上的 `engines.dsh`。

> **注意（GitHub Actions 的已知行为）**：用 `GITHUB_TOKEN` 合并的 PR 默认不会触发 `on: push` 工作流。因此兼容 PR 合并进 `main` 后，请本地拉取最新 `main`，执行 `npm version patch`（若版本已被 PR 升过则直接打对应 tag）并 `git push origin vX.Y.Z` 触发发版；或者给仓库配一个 Personal Access Token 让兼容 PR 合并后自动触发 Release。

### 2. 本地手动检查（想在合并前本地先摸底）

```bash
# 只测试并输出报告，不修改任何文件
node scripts/check-dsh-compat.mjs --target 0.5.0-rc.1 --no-bump --report-out compat-report.md

# 测试并在通过时直接改好 package.json / market/index.json / README
node scripts/check-dsh-compat.mjs --target 0.5.0-rc.1
```

### 3. 不兼容时人工适配的要点

拿到自动 Issue 里的失败日志和升级指南后，重点排查本插件的高耦合面：
1. **左侧工作区接管**：`sidebar.workspaces` 的 slot 名、props、`priority: -10` 遮蔽行为、context-menu 与 workspace controller 接口（对应 `tests/sidebar-*.test.mjs` 与 `tests/workspace-parity.test.mjs`）。
2. **Client 注入包与事件**：`package.json` 里 `dsh.client.inject` 列出的 11 个包，以及 `client.js` 中订阅的 session / workspace 事件字段。
3. **Host `index.js` 配置与服务**：`Config`（schemastery）若新增字段要设默认值；`sessionQuery`、会话日志 `turn/end` 结构变化。
4. **修复后放宽 `engines.dsh` 发 patch 版**：例如 `"engines": { "dsh": "^0.4.0-rc.1 || ^0.5.0-rc.1" }`（或按官方建议直接以验证过的下限 `^0.5.0-rc.1` 起算，放弃不再维护的旧版 DSH），然后按第三节打 tag 发布。
