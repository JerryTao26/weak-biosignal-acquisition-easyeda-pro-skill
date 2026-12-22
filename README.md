# 微弱生理信号采集硬件的嘉立创EDA Skill

> 一句话：**说一句"我要做个入耳式脑电耳机"，AI 在嘉立创EDA专业版里把原理图、BOM、设计检查清单做出来，并且能自己核对。**
>
> 定位：面向电子设计初学者与脑机接口爱好者的**可安装 Agent 技能**（不是一次性画板脚本）。首个试验工程是入耳式 EEG 耳机，方法同样适用于单导 ECG、肌电 EMG 与一般微弱模拟前端。

**仓库**：<https://github.com/JerryTao26/weak-biosignal-acquisition-easyeda-pro-skill>

#嘉立创EDA AI生态热身赛

---

## 0. 30 秒上手

**你只需要做一件事：把这个仓库的 zip（或 `biosignal-afe-skill.single.md` 单文件）丢给任意一个 AI。**

```
你 → 把 zip 发给 AI
AI → 自己解压、装进它自己的技能目录
   → 检查本机有没有装嘉立创EDA专业版（且 CLI 可用）
   → 没装？先问你"要不要装（1~2GB，需登录一次）"，你同意才装
   → 装好并自检通过后，等你说需求
你 → "做一个入耳式脑电采集前端，2 层板，10×10cm 免费打样"
AI → 需求表 → 选型 → 分页原理图 → 图页说明书 → BOM → 检查清单
   →（可选）PCB 布局 → 体检 → AI 自布线 → DRC 收敛到"交付态"
   → 全部错误归零（或逐条归因）后，把工程 + PDF + BOM 交给你
```

**它不会**在你没同意时擅自装软件，也**不会**在还留着可修的错误时说"做完了"。

---

## 1. 为什么做这个

µV 级生理信号的前端（电极接口 → 仪表放大 → 滤波 → 50Hz 陷波 → 基准 → 电源去耦 → 模拟/数字地分区）门槛高、易错：

- 增益分配算错 → 信号被量化噪声吃掉；
- 忘了去耦 / ESD / 共地星点 → 板子"能通电但不工作"；
- 电极 CMRR 靠输入阻抗匹配，不靠芯片手册 → 50Hz 工频直接淹没有效信号；
- 初学者在 EDA 里从零画，几天时间耗在连线与位号上。

这个 Skill 把上述**领域规范固化成可执行的工作流**：需求拆解 → 选型 → 原理图 → 说明书 → BOM → 检查清单 →（可选）PCB 布局布线 → DRC 闭环 → 增量改版，每一步都要求"回读证据"，不许口头交付。

---

## 2. 它能做什么（能力边界）

| 能 | 不能 |
|---|---|
| 需求表 + LSB/增益/噪声三个预算数字 | 结构件、外壳、天线设计 |
| 立创可选器件选型矩阵（含焊接难度评估） | 高速数字、射频、开关电源环路 |
| 分页原理图 + 规范网络命名 + 连续位号 | 网页版 EDA / Altium / KiCad |
| 图页内产品说明书（概述/接口/接线调试/安全BOM） | 盲埋孔、阻抗控制板 |
| BOM（五列）+ EEG 专用检查清单 | 保证"打样回来一定工作"（未实测项一律标注） |
| PCB 布局、体检测试、AI 自布线、DRC 收敛循环 | 代做 3C 认证、医疗器械注册 |

---

## 3. 仓库结构

```
SKILL.md                    技能主文档（W0–W8 工作流、硬约束、常见坑）
README.md                   本文件（验收表 + 开发记录）
INSTALL.md                  自安装协议（0–8 步，任何 AI 可执行）
prompts/                    三个提示词模板：A 需求拆解 / B 原理图生成 / C 增量改版
tests/                      三个可运行测试案例 + 预期结果
  t1_smoke.js               CLI 通路冒烟
  t2_eeg_frontend.js        原理图放置与回读校验
  t3_incremental.js         增量改版不变量校验
references/
  cli-and-api.md            CLI 全命令、sch/pcb API 签名与返回结构
  schematic-rules.md        分页、网络命名、标签摆放、可读性验收
  afe-design.md             生理信号前端电路规范（滤波/陷波/基准/驱动/ESD）
  pcb-layout-routing.md     布局规则、去耦、地平面、板框、免费工艺
  ai-routing.md             AI 布线器原理、参数、掩膜、失败归因
  rule-audit.md             体检项与判据、DRC 归因表
  export-and-deliver.md     PDF/PNG/BOM 导出 API
  design-checklist.md       通用设计检查清单（可打印）
scripts/                    52 个可执行脚本（见下表）+ archive/ 7 个已归档的一次性补丁
install/                    install.ps1 / install.sh
docs/                       案例记录、演示视频脚本
```

常用脚本：

| 脚本 | 用途 |
|---|---|
| `route_ai.js` | AI 自布线（正交 A*、分网线宽、禁盘中孔；不调用嘉立创自动布线） |
| `audit_layout_via.js` | **布线前体检**：叠压/出框/贴边/盘中孔/孔孔/孔线/焊盘过近 |
| `check_part_shape.js` | 布局前看清器件真实尺寸与朝向（含 3D/封装核对） |
| `fit_board_outline.js` | 按器件总量反推板框，避免"先画死板框再塞件" |
| `dedupe_vias.js` | 重复过孔去重（一次能清几十条"孔孔间距为负"） |
| `drc_dump.js` | 导出 DRC 明细（含图元 id，供定点修复） |
| `fix_clearance.js` | 按 DRC 明细删短路对与垃圾线段（先删后补的第一步） |
| `connect_isolated2.js` / `route_pair2.js` | 孤立焊盘补线（矩形焊盘真实轮廓 + 落铜前复检） |
| `fix_open.js` / `fix_v3.js` | 精确间距 A* 补开路（顶部 `CFG` 改 uuid / 线宽 / 板框） |
| `export_lean.js` / `export_sch_png.js` | 导出 PCB 版图 PDF / 原理图页 PNG（先填顶部 `CFG.OUT_PATH` / `OUT_DIR`） |

> **`scripts/archive/` 不要直接跑**：7 个脚本绑定了一块具体板子（写死坐标、位号、网名），
> 是排错过程的记录。参考思路，不要复用代码——详见 `scripts/archive/README.md`。

> **BOM 导出**：`scripts/export_bom.js` 目前**不存在**（文档旧版遗留的条目）。
> 现行走 `references/export-and-deliver.md` 的 API 说明，或按 §W5 手工聚合五列 BOM。

---

## 4. 安装（两个方式）

**A. 让 AI 自己装（推荐）**：把整个 zip 或 `biosignal-afe-skill.single.md`（单文件版）发给任何 AI。
它会自己判断环境、找技能目录、逐字写文件、定位本机 `lceda-pro.exe`、回填真实 UUID，最后自检。

> 没装嘉立创EDA专业版时，AI **必须先问你**（约 1~2 GB + 登录一次免费账号），你同意才装。
> 这一条写死在 `INSTALL.md` 第 4.5 步和 `SKILL.md` §0.3.3，不允许默认安装。

**B. 手动**：

```powershell
# 1) 复制到技能目录（路径按你的客户端调整）
$dst = "$env:USERPROFILE\.claude\skills\biosignal-afe-lceda"
Copy-Item -Recurse . $dst

# 2) 找到你的 lceda-pro.exe 路径（各人不同）
Get-ChildItem C:\,D:\,E:\,G:\ -Filter lceda-pro.exe -Recurse -Depth 3 -ErrorAction SilentlyContinue |
  Select-Object -First 3 FullName

# 3) 自检
& "<你的 lceda-pro.exe 路径>" doctor
```

装好后对 AI 说：**"用 biosignal-afe-lceda 技能，在我的工程里做一个入耳式脑电采集前端"** 即可开工。

---

## 5. 验收表（本项目按此自检）

| # | 交付项 | 验收口径 | 状态 |
|---|---|---|---|
| 1 | GitHub 公开仓库（中文 README + 验收表 + 连续开发记录） | 本仓库 | ✅ |
| 2 | 测试案例 T1 CLI 冒烟 | 返回 projects/pcbUuid/comps 且非空 | ✅ 在真实工程通过 |
| 3 | 测试案例 T2 原理图回读 | 元件数、网络名、位号连续性全部符合 | ✅ 在真实工程通过 |
| 4 | 测试案例 T3 增量改版 | 位号不重排、新件可续编、无默认网名 | ✅ 在真实工程通过 |
| 5 | 可安装 Agent Skill + 提示词模板 | `INSTALL.md` 0–8 步可执行；`prompts/` 三份 | ✅ |
| 6 | 真实 `.eprj` 工程中生成并保存的 EEG 原理图 | 4 页（P1 电源接口 / P2 模拟前端 / P3 数字 / P4 说明书），回读元件 41、网络 30 | ✅ 见 `docs/case-eeg.md` |
| 7 | 图页内产品说明书 | 概述/接口/接线调试/安全BOM 四块，导出 PNG 无重叠 | ✅ |
| 8 | BOM 与 EEG 检查清单 | 五列齐全、清单逐条勾 | ✅ |
| 9 | 跨工程/跨领域复用验证 | 第二个工程上跑 T1/T2 | ⏳ 见 `docs/case-ecg.md`（模板已写，待跑） |
| 10 | 演示视频 | 真实输入 → 操作 → 可核验结果 → 异常处理，简介带 `#嘉立创EDA AI生态热身赛` | ⏳ 脚本见 `docs/demo-video-script.md` |
| 11 | 信号链路 Demo（开源 EEG 数据集/ADS1292 模块） | 采集—预处理—简单状态特征 | ⏳ 规划中，未实测部分标注 |

> 说明：6/7/8 来自真实工程（入耳式 EEG，41 器件 / 30 网络 / 板框 73.7×38.0mm）。**PCB 侧目前 DRC 还剩连通性问题未收敛，未列为已验收项**，原因与三条解决方案见 `docs/case-eeg.md` §4，不掩盖。

---

## 6. 开发记录（连续，按时间）

| 日期 | 事件 | 结果 |
|---|---|---|
| 2026-12-10 | 立项：入耳式 EEG 采集放大模块，目标"可打样、可实测" | 选定 ADS1115 + INA333 分立方案 |
| 2026-12-11 | 搭技能骨架（SKILL.md + 脚本 + 安装协议） | 首版可运行 |
| 2026-12-12 | 三份工业规范（去耦/布线/板级设计）提炼进 `references/` | 形成布局硬规则 |
| 2026-12-13 | 原理图 4 页定稿 + 图页说明书 + PDF/PNG 导出 | 可核验图纸 |
| 2026-12-14 | 首次 PCB 布局；发现 USB-C 母座朝向、板框与器件不匹配 | 新增 `check_part_shape.js`、`fit_board_outline.js`；写进 SKILL §10.2 |
| 2026-12-15 | 共享电源轨导致 PCB 全网短路，逐脚改网 37 处 | 写进 SKILL §7「血的教训」 |
| 2026-12-15 | 布线器升级：分网线宽、方向感知 A*、逃逸软区 | 布通率显著提升 |
| 2026-12-16 | 过孔体检：盘中孔 16 处 → 修 0；过孔去重 100→53 | 过孔体检 0 错误 |
| 2026-12-16 | DRC 闭环：85 → 31 → 24（Clearance 归零） | 连通性仍未收敛，根因=0.5mm 封装 + 2 层 + 禁盘中孔 |
| 2026-12-16 | 技能升级为通用 AFE 工作流，改名「微弱生理信号采集硬件的嘉立创EDA Skill」 | 新增 `afe-design.md`、`schematic-rules.md`、prompts、tests |

---

## 7. 已知限制（写清楚，避免误导）

1. **PCB 未完全收敛**：`U5`（ADS1115，MSOP-10 / 0.5mm 间距）在 2 层板 + 免费工艺（最小孔 24/12mil）+ 禁盘中孔三条约束下是死结。三条出路：允许盘中孔（树脂塞孔加价）/ 换 SOT-23-6 单通道（ADS1110、MCP3421）/ 升 4 层。**选型阶段避开 0.5mm 封装是最省钱的解法。**
2. **`Netlist Error` 恒为 1**：源自原理图 P1 的共享电源轨连线，需按"每脚一段短线 + 独立标签"重建 P1。
3. **未实测**：所有电路参数为计算与仿真依据，没有打样实测数据，说明书中已标注。
4. **API 依赖**：脚本按 lceda-pro V4.1.x 的 `eda.*` 接口编写；换大版本先用 `scripts/probe_*.js` 探真实返回结构。

---

## 8. 路线图

- [ ] 跑通 `docs/case-ecg.md`（第二个工程，验证跨领域复用）
- [ ] 录制演示视频（含一次真实的 DRC 报错与修复过程）
- [ ] 接开源 EEG 数据集跑"采集—预处理—状态特征" Demo
- [ ] ADS1292 全集成方案模板（QFN 焊接指引）
- [ ] 增量改版的自动化 diff（当前为协议 + 人工确认）

---

## 9. 许可

MIT。欢迎 issue / PR，尤其是"某型号器件在立创的替代料"与"不同 EDA 版本的 API 差异"。

---

## 附 A：三个测试的真实输出（2026-12-16，真实 EEG 采集工程）

```json
// T1 t1_smoke.js
{"ok":true,"value":{"projects":1,"pcbUuid":"<已脱敏>","comps":41,"lines":406,"pads":128,"vias":57}}

// T2 t2_eeg_frontend.js
{"ok":true,"value":{"page":"P1","comps":42,"wires":146,"badRef":[],"dup":[],
 "nets":["CC1","NC_USB_DN2","GND","+5V","+3V3","LED_A","EEG_IN","EEG_REF","EEG_BIAS","VREF_BUF","VREF","RG1","EEG_AMP1","RG2","..."],
 "defaultNets":[],"netOk":true}}

// T3 t3_incremental.js
{"ok":true,"value":{"before":42,"after":42,"renumbered":[],
 "nextRef":{"J":"J4","U":"U7","C":"C16","D":"D2","R":"R18"},"gaps":{"R":["10→12"]},"nets":29,"defaultNets":[]}}
```

判读：

- T1 证明 CLI 通路与工程可读；T2 证明"放器件 + 网络命名 + 回读校验"链路可用，且**无默认网名**（`NET$` 类）；T3 证明位号规则可执行，`nextRef` 直接可用于增量改版。
- `gaps: R 10→12` 是真实存在的一个空号（早期删过一个电阻），**不影响功能，但正式出板前应决定"留空"还是"续编"**——这正是 T3 存在的意义：把这种"看不见的问题"变成可核验数字。

## 附 B：把这份技能丢给任何一个 AI，会发生什么

1. **AI 自装**：按 `INSTALL.md` 把自己的技能目录建成 `<技能目录>/biosignal-afe-lceda/`，逐字落盘全部文件；
2. **AI 自检环境**：全盘找 `lceda-pro.exe`，用三条判据验 CLI（`doctor` 有版本 / `open` 有 sessionId / `invoke` 返回 `ok`）；
3. **没装 → 先问再装**：把"体积 1~2GB、要登录一次、可以自己装也可以我帮你装 / 或者只出文本"摆给用户选，用户选装才装，装完重验；
4. **接需求开工**：用户说一句"做个入耳式脑电采集模块"，AI 按 `SKILL.md` W1→W6 走：需求表 → 选型 → 分页原理图（可读、标号不重叠）→ 图页说明书 → BOM+检查清单 →（可选）看清实物 → 定板框 → 布局不叠压不出框 → 体检 0 项 → AI 自布线（**不用嘉立创自动布线**）→ DRC 循环收敛；
5. **合格才交付**：`Connection = 0`，间距只剩封装物理固有项（逐条写明归属器件），Netlist 若有提示就附"精确到脚"的人工清单；工程 + 原理图 PDF + 版图 PDF + BOM 一起给。

这五步的判定标准都写死在 `SKILL.md`（§0.3 接入闸门、§10.5 交付态定义、§13 交付自查）。
