# INSTALL.md —— 自安装协议（给"收到这份文件的 AI"看）

> 你可能是任何厂商的 AI（豆包 / Claude / GPT / 本地模型），运行在任何电脑（Windows / macOS / Linux）。
> 这份文件是**可执行协议**，不是给人看的介绍。按 0–8 步做完，你就能驱动用户的嘉立创EDA专业版干活；第 4.5 步是闸门——没装就先问用户，别默认装。

## 0. 先判断你拿到了什么

- 如果你拿到的是 **zip 或已经克隆的目录**：直接跳到第 1 步。
- 如果你拿到的是 **`biosignal-afe-skill.single.md` 单个文件**：它把本仓库全部文本文件内嵌在这一个 md 里。
  **不要逐字手抄**——手抄 JS 必然抄错引号和换行。用同目录的解包脚本：

  ```bash
  python unpack_single.py --verify              # 先看能解析出多少文件
  python unpack_single.py --dst <目标技能目录>   # 落盘
  ```

  没有 Python 时再手工切分：文件块以 `<<<<FILE: 相对路径<<<<` 开头、以 `<<<<END FILE<<<<` 结尾
  （**两个标记都必须独占一行**；正文里行内出现的同名字样不是标记）。
  落盘后你手上就等于一个完整仓库，接着走第 1 步。

## 1. 判定技能目录（写文件的地方）

| 客户端 | 技能目录 |
|---|---|
| Claude Code / 通用 | `~/.claude/skills/` |
| 豆包办公模式（Windows） | `%LOCALAPPDATA%\Doubao\User Data\Profile 1\.doubao\agent_mode\workspace\.user_skills\` |
| 其他 | 找本机已有的 `skills` 目录；都没有就自建 `~/skills/` 并在系统提示里登记 |

目标路径：`<技能目录>/biosignal-afe-lceda/`

**判定方法**：找同级已存在的其他 skill 目录（含 `SKILL.md` 的文件夹），把本技能放它旁边——这样客户端的技能索引一定会扫到。

## 2. 创建目录

```powershell
# Windows
$dst = "$env:LOCALAPPDATA\Doubao\User Data\Profile 1\.doubao\agent_mode\workspace\.user_skills\biosignal-afe-lceda"
New-Item -ItemType Directory -Path $dst -Force
```

```bash
# macOS / Linux
mkdir -p ~/.claude/skills/biosignal-afe-lceda
```

## 3. 逐字写出全部文件

**要求**：按原字节写，不改缩进、不改换行、不"顺手优化"代码。目录结构必须保持：

```
SKILL.md  README.md  INSTALL.md  LICENSE
prompts/   tests/   references/   scripts/   install/   docs/
```

若拿到的是 zip：解压到第 1 步的路径即可（不用手写）。

## 4. 找到并锁定 lceda-pro 可执行文件

嘉立创EDA专业版必须**已安装**。可执行文件名与位置因机器而异，逐个探测：

```
Windows: G:\lceda-pro\lceda-pro.exe
         C:\Program Files\lceda-pro\lceda-pro.exe
         %LOCALAPPDATA%\Programs\lceda-pro\lceda-pro.exe
macOS:   /Applications/lceda-pro.app/Contents/MacOS/lceda-pro
Linux:   /opt/lceda-pro/lceda-pro
```

探测命令：

```powershell
Get-ChildItem -Path C:\,G:\ -Filter "lceda-pro.exe" -Recurse -Depth 3 -ErrorAction SilentlyContinue | Select-Object -First 5 FullName
```

找到后，把 `SKILL.md` 与 `references/cli-and-api.md` 里出现的示例路径（如 `G:\lceda-pro\lceda-pro.exe`）**替换成真实路径**，并在回复用户时说明你改了哪一处。

## 4.5 找不到 / 不合格 → **先问用户，再装**（不许默默装）

判据三条，缺一条就算"不合格"：`doctor` 返回 V4.x；`open --path` 返回 sessionId；`invoke` 返回 `{"ok":true}`。

不合格时，**停下来问用户**，一次问全（别来回问）：

```
本机没有可用的嘉立创EDA专业版（或版本过旧 / CLI 不通）。
装它需要：约 1~2 GB 空间 + 登录一次免费账号。怎么办？
  A. 我现在帮你下载并静默安装（需要你同意）
  B. 你自己装，装完把 lceda-pro.exe 的路径告诉我
  C. 不装：只出原理图/选型/BOM/检查清单文本 + 版图说明（不能自动落 EDA）
```

- 用户选 A 才动手：官方专业版下载 <https://pro.lceda.cn>（官网 <https://lceda.cn>），拿到安装包后静默安装（`Start-Process <pkg>.exe /S -Wait`，参数以实际包为准），**装完必须重跑三条判据**，没过就如实说"装上了但 CLI 不通"。
- 用户选 C 时讲清边界：能给需求表／预算／选型／网络连接清单／BOM／检查清单／可打印版图说明；**不能给**可编辑工程、真实 DRC 明细、Gerber。

## 5. 连接自检（doctor）

```powershell
& "<真实路径>" doctor
```

期望：返回版本号（V4.x）与许可状态。失败则：让用户手动启动一次 EDA 完成登录/许可，再重试。

## 6. 打开工程并拿到 sessionId

```powershell
& "<真实路径>" open --path "<用户的工程.eprj3 或 .eprj2>"
# 返回 {"sessionId":"...","renderId":N,"path":"..."}
& "<真实路径>" session list      # 确认只有一个窗口在跑（多窗口会互相抢工程）
```

**回填**：把真实 `sessionId` 与工程 uuid 写进你的工作记录（不要写进仓库文件，那是用户数据）。

## 7. 跑冒烟测试（证明链路通）

```powershell
$exe = "<真实路径>"; $sid = "<sessionId>"
$tmp = "$env:TEMP\t1.js"
$nonce = [guid]::NewGuid().ToString('N').Substring(0,10)
("// nonce=$nonce`r`n" + (Get-Content ".\tests\t1_smoke.js" -Raw)) | Set-Content $tmp -Encoding UTF8
& "C:\Windows\System32\cmd.exe" /c "`"$exe`" invoke --session $sid --ext-uuid eda --code-file `"$tmp`" --timeout 240000 > `"$env:TEMP\t1.out`" 2>&1"
Get-Content "$env:TEMP\t1.out" -Raw
```

判定：`"ok":true` 且 `comps > 0`。

**必须注意**：`invoke` 会按代码内容缓存，第二次跑同一份文件直接返回上次结果。**每次都要注 nonce**（上面第 3 行）。

## 8. 向用户交付"我装好了"的证据

回复里给出这四项，缺一不可：

1. 技能落盘路径（`<技能目录>/biosignal-afe-lceda`）
2. `doctor` 的真实输出（版本 + 许可）
3. `t1_smoke.js` 的真实 JSON 输出（projects / pcbUuid / comps）
4. 一句话说明"你可以直接对我说：用这个技能做个某某采集前端"

然后，用户只要说一句需求，你就可以按 `SKILL.md` 的 W0–W8 开工。

---

## 故障排查

| 现象 | 原因 | 处理 |
|---|---|---|
| `doctor` 报许可失败 | 未登录/试用过期 | 让用户手动打开 EDA 登录一次 |
| `invoke` 返回 null / `reading 'map' of null` | 没等文档就绪 | 先 `openDocument` → `waitForDocumentReady` → 等 1.2s |
| 脚本跑得飞快且结果完全一样 | 命中 invoke 缓存 | 注入随机 nonce 重跑 |
| 两个窗口抢工程 | 旧 session 未关 | `session close --session <旧id> --destroy` |
| API 不存在 | EDA 大版本差异 | 用 `scripts/probe_*.js` 探真实返回结构，不要猜 |