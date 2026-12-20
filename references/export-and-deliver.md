# 导出与交付（GUI 路径）

CLI 的 `sch_ManufactureData.getPngFile` 只能出 PNG；**多页 PDF 必须走 GUI 导出菜单**，否则拿不到合并版。本节要求执行方**具备桌面自动化能力**（能绑定窗口、读控件树、点菜单、填系统对话框）；纯终端环境只能做 PNG 导出，PDF 需人工点几下。

## 导出原理图 PDF（含图内说明书）

1. 绑定窗口：`app = await gcu.getApp("<lceda-pro.exe>")`，`await app.getState({screenshot:true})`。
2. 点顶部「导出(R)」——菜单栏 AX 索引每次刷新都会变，先静默读一次树再点；必要时直接用截图坐标。
3. 选择「PDF…」，弹「导出文档」对话框：
   - 文件类型 `PDF`、主题 `默认`、范围 `全部`、输出方式 `合并页面`（多页说明书必须合并）；
   - 点「导出」→ 底部出现百分比进度条。
4. **导出后会弹系统「另存为」对话框**（进程还是 lceda-pro，标题为 `导出`）。此时：
   - 列出该进程的所有窗口，找到标题为 `导出` 的那个并单独绑定；
   - 在「文件名」编辑框一次性填**绝对路径 + .pdf**（例：`D:\out\原理图与说明书.pdf`）；
   - 点「保存(S)」。
5. 校验：等 10–15 秒后用文件系统核对落盘文件（大小 > 0 且时间是刚才）。**不要只看进度条消失就认定成功。**

## 导出 PCB PDF / PNG

PCB 标签页下同样走「导出(R)」，但 PCB 有独立对话框「导出PDF」：
- 输出方式选 `单个多页PDF`；
- 「图页配置」里勾选需要的页：顶面/底面自动位号图、BOM、装配图顶层/底层、钻孔图；
- 点「导出」→ 同样弹另存为对话框 → 填绝对路径保存。

## 产物校验

```powershell
Get-ChildItem -LiteralPath "<输出目录>" -Filter *.pdf |
  Select-Object Name,Length,LastWriteTime | Format-Table -AutoSize
```

用 `Read` 工具按 `pages` 参数逐页渲染，确认：页数正确、文字不重叠、网络标号可读、板框完整包围元件。

## 交付

- 工程：`.eprj2` 复制到项目目录改名（如 `xxx_嘉立创EDA工程.eprj2`）。**复制前确认已在 EDA 内保存**，文件被独占时 `Copy-Item` 会报 "being used by another process"。
- 不要试图用 PowerShell 的 ZipFile 解析 `.eprj2`（非标准 ZIP，会报 End of Central Directory）；要检查内容请复制一份再试，或直接信任 PDF 目视结果。
- 用交付工具一次性交付：工程文件 + 原理图/说明书PDF + PCB PDF。
- 最终回复说明：器件数、板框尺寸、DRC 结果、说明书页位置（左侧工程树 `Schematic1` 下）、以及未做的增量项（铺铜/安装孔/丝印美化）。