# 模组部署与发布流程

本仓库为 CK3 模组源码唯一真源。所有开发与测试在仓库内完成，游戏目录 `<CK3_MOD_DIR>`（`Paradox Interactive/Crusader Kings III/mod`）仅用于本地部署和游戏实测。

> 未经明确授权，不执行 `git push` 或 Steam 创意工坊正式上传。

## 模组目录与创意工坊映射

部署和上传前先核对目录名——部分模组的部署目录或上传清单名与仓库目录不同：

| 仓库目录 | 游戏部署目录（`<CK3_MOD_DIR>/`） | 上传清单（`<STEAM_UPLOADER>/manifests/ck3/`） | 创意工坊 ID |
| --- | --- | --- | --- |
| `domicile_auto_upgrade` | `auto_construction_assistant_fixed` | `auto_construction` | `3811920217` |
| `auto_construction_estate_architect_patch` | `auto_construction_estate_architect_patch` | `auto_construction_estate_architect_patch` | `3814660223` |
| `army_auto` | `army_auto` | `army_auto` | `3826772854` |
| `court_auto` | `court_auto` | `court_auto` | `3821363548` |
| `dejure_auto` | `dejure_auto` | `dejure_auto` | `3825776871` |
| `family_development_assistant` | `family_development_assistant` | `family_development_assistant` | `3846767803` |
| `great_project_assistant` | `great_project_assistant` | `great_project_assistant` | `3851627829` |
| `treasury_equalization` | `treasury_equalization` | `treasury_equalization` | `3839551460` |
| `test` | `test` | `test` | `3700121015` |
| `culture_faith_reforged` | *(按清单 `content` 核对)* | `culture_faith_reforged` | `3692433159` |

## 标准流程（开发 → 本地部署 → GitHub → 创意工坊）

### 1. 仓库开发与静态检查
- 在 `<REPO>/<repo_dir>` 修改代码并运行对应校验/回归测试（如 `node domicile_auto_upgrade/tools/test19.cjs`）。
- 不要覆盖其他对话或其他模组的未提交改动。

### 2. 部署到本地游戏目录实测
- 同步前先比对目标目录差异，避免误删本地临时调试文件。
- 将 `<REPO>/<repo_dir>` 同步到 `<CK3_MOD_DIR>/<deploy_dir>`，排除开发辅助文件（`.git`、`tools`、`.gitignore`、`.gitattributes`、`ck3-tiger.conf`、`README.md`、`*.cmd`）。
- 进游戏实测并检查 `error.log`。

### 3. 同步版本号并推送 GitHub
仅在实测通过且用户确认发布后执行：
1. 同步更新 `version="X.Y.Z"`：
   - `<REPO>/<repo_dir>/descriptor.mod`
   - `<CK3_MOD_DIR>/<deploy_dir>/descriptor.mod`
   - `<CK3_MOD_DIR>/<deploy_dir>.mod`
   - `<REPO>/README.md` 版本清单
2. **仅暂存本次发布的模组与 `README.md`**（不要整库 `git add -A` 带入其他模组半成品），提交前缀 `<repo_dir>: release vX.Y.Z <摘要>`，打独立标签 `<repo_dir>/vX.Y.Z` 并推送 `main` 与该标签。
3. 根目录 `.mod` 指针和 `ugc_*.mod` 不入库（换机器用 `tools/make-mod-files.ps1` 重建）。

### 4. 发布到 Steam 创意工坊（`Steam-Uploader-rs`）
仅在用户确认发布创意工坊后执行，需保持本机 Steam 客户端处于已登录运行状态：
1. 更新对应清单目录的 `description.bbcode`（**中英双语合写**，UTF-8 无 BOM；`SteamUploader` v0.3.0 写入默认槽位，若 Steam 网页端存在旧的独立简中槽位需先清空）。
2. 先执行 `--dry-run` 校验 `appid`、`workshopid`、标题编码、`preview` 封面图（必填且必须 `< 1 MB`，建议 `< 950 KB`）与简介路径，确认无误后再执行正式 `upload --patchnote`。
3. PowerShell 捕获输出时不要开启 `$ErrorActionPreference = 'Stop'`（Steamworks 会向 `stderr` 打印 `Setting breakpad minidump AppID`，以退出码和输出中是否含 `Error` 判断结果）。
4. 若卡在 `preparing config`，彻底退出 Steam 客户端等待 10 秒后重开重试。
