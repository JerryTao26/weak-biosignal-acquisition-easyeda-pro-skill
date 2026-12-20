# lceda-pro CLI 与扩展 API 速查

## CLI 命令

```powershell
& "<lceda-pro.exe>" doctor                                   # 端点/版本自检
& "<lceda-pro.exe>" session list                             # 列出 editor 会话 id
& "<lceda-pro.exe>" invoke --session <id> --ext-uuid eda --code 'return 1+1'
& "<lceda-pro.exe>" invoke --session <id> --ext-uuid eda --code-file "C:\abs\script.js" --timeout 120000
& "<lceda-pro.exe>" invoke --help
```

返回 JSON：`{"ok":true,"value":<return 值>,"logs":[...],"durationMs":n}` 或 `{"ok":false,"error":{"code","message"}}`。
`ok:true` 只说明代码执行完毕；业务成功必须看 `value`。

脚本上下文：`--code` / `--code-file` 的内容被包在**异步函数**里执行，所以 **顶层 `await` 和顶层 `return` 都合法**。因此用 `node --check xxx.js` 会误报 `Illegal return statement` / `await is only valid in async functions`——这不是脚本 bug，别据此外改脚本。

会话规则：`--session` 必填；EDA 重启后旧 id 无效，重新 `session list`。无窗口时输出为空，需要先用 GUI 打开工程。

## 单位与坐标

- 原理图：坐标单位 mil，**Y 轴向上**，A4 图幅约 (0,0)–(1170,825)，说明文字从 `y≈780` 往下排，行距 20–24mil。
- PCB：坐标单位 mil，元件/焊盘/走线 Y 为正；但 `pcb_MathPolygon` 的矩形在屏幕上 Y 方向呈**符号翻转**（增大源 y → 屏幕上移）。
- 常用换算：1 mil = 0.0254 mm；0603 焊盘间距约 30mil；2.54mm 排针孔距 100mil。

## 文档与会话

```js
await eda.dmt_Project.getCurrentProjectInfo();          // {projectId, name, ...}
await eda.dmt_EditorControl.getSplitScreenTree();
const tab = await eda.dmt_EditorControl.openDocument(uuid);      // 返回 tabId
await eda.dmt_EditorControl.activateDocument(tab);
await eda.dmt_EditorControl.waitForDocumentReady(uuid, 30000);
```

CLI 打开文档后 GUI 标签不一定立刻切换，刷新工程树或用 `activateDocument`。

## 原理图

```js
await eda.dmt_Schematic.getAllSchematicPagesInfo();      // [{uuid,name,schematicUuid,parentUuid}]
const pageUuid = await eda.dmt_Schematic.createSchematicPage(schUuid);
await eda.dmt_Schematic.modifySchematicPageName(pageUuid, '说明书-1 概述');
await eda.dmt_Schematic.deleteSchematicPage(pageUuid);   // 失败时尝试 (schUuid, pageUuid)

await eda.sch_PrimitiveComponent.getAll();               // 器件：getState_Designator/Value/X/Y/DeviceName...
await eda.sch_PrimitiveText.create(x, y, text, rotation, ?, ?, fontSize, bold, ?, ?, 0);
await eda.sch_Document.save();
```

- 文本**一行一个调用**，不要塞 `\n`。
- 器件查询用 `Object.getOwnPropertyNames(Object.getPrototypeOf(obj)).filter(n=>n.startsWith('getState_'))` 枚举可用 getter，比猜方法名可靠。

## PCB

```js
await eda.pcb_Document.importChanges(schPageUuid, true);  // 设计→导入变更
await eda.pcb_Document.autoRouting();                     // 自动布线（同步）
await eda.pcb_Document.startAutoRouting({ignoreNets:['NC_XXX'], layers:[1,2]});  // 异步任务
await eda.pcb_PrimitiveComponent.getAll();                // 器件
await eda.pcb_PrimitiveComponent.modify(id, {x, y, rotation});
await eda.pcb_PrimitivePad.getAll();                      // 焊盘
await eda.pcb_PrimitiveLine.getAll();                      // 走线
await eda.pcb_PrimitiveVia.getAll();                       // 过孔
await eda.pcb_PrimitivePolyline.getAll();                  // 板框/多边形（layer 11 = 板框层）
await eda.pcb_PrimitivePolyline.delete(id);
const poly = eda.pcb_MathPolygon.createPolygon(['R', x, y, w, h, 0, 0]);
await eda.pcb_PrimitivePolyline.create('', 11, poly, 10, false);
await eda.pcb_Document.save();
```

- `pcb_PrimitivePolyline.modify` 曾出现静默不更新：**先 delete 再 create**。
- 板框矩形两种写法：`['R',x,y,w,h,0,0]` 或 `[x0,y0,'L',x1,y0,x1,y1,x0,y1,x0,y0]`。注意读回来时 `polygon` 可能是 `{polygon:[...]}` 包装，取几何要兼容两种形态。
- 布线判定："成功但没铜箔" 属于静默失败；核对 `pcb_PrimitiveLine.getAll().length` 是否增加。

### 逐个创建走线 / 过孔（实测签名，V4.1.x）

```js
// 走线：net 传网络名；layer 1=顶层 2=底层；坐标 mil；width mil；最后一位 lock
await eda.pcb_PrimitiveLine.create('EEG_IN', 1, x1, y1, x2, y2, 10, false);
await eda.pcb_PrimitiveLine.modify(id, { startX, startY, endX, endY, lineWidth, layer, net });
await eda.pcb_PrimitiveLine.delete(id);

// 过孔：第 6 位是 viaType，第 7 位是 designRuleBlindViaName
await eda.pcb_PrimitiveVia.create(net, x, y, holeDiameter, diameter, 0, '', null, false);
```

- **`viaType` 必须传 `0`、blindName 必须传 `''`**。传 `1` / `'2'` 会生成 `viaType:1, designRuleBlindViaName:'2'` 的孔，界面上看不出问题，但铜箔不连通：DRC 的 `Connection Error` 会从几十条飙到上百条，整个网络被切成好几段。原板健康过孔的特征就是 `viaType:0 / blindName:''`。
- 焊盘字段：`x, y, layer, net, rotation, pad:['RECT'|'OVAL'|'ELLIPSE'|'POLYGON', w, h, ...], hole`。**`layer:12` = 多层通孔焊盘（顶层和底层都占）**，其余为具体层号。
- `getAll()` 的坐标系与板框一致（mil）；PCB 里矩形板框的 y 是"向下"给的，具体是 `y-h ~ y` 还是 `y ~ y+h` 要拿焊盘落位验证，不要凭经验。
- 打开 PCB 文档前 `pcb_*_Primitive.getAll()` 会返回 **null**（不是空数组）。顺序必须是 `openDocument(PCB_UUID)` → `waitForDocumentReady` → `activateDocument`。

## DRC

```js
await eda.sch_Drc.check(true, false, true);   // 返回告警/错误数组
await eda.pcb_Drc.check(true, false, true);   // 期望 []
```

原理图常见非阻断告警：`SHOWDANDLING`（短桩线/悬空线）、`ONENETNAME`（同名网络标签重复）、`NETOBJECTONGRID`（对象不在网格）——不影响 PCB 连通，可保留但应在交付说明里点明。

### PCB DRC 的返回结构（不要只看 length）

`[]` = 干净。非空时是**分组树**，不是扁平列表：

```
[{ name: "Clearance Error", count: 99, list: [
     { name: "SMD Pad to Track", count: 3, list: [ { errorObjType, obj1:{typeName,suffix}, obj2:{...},
                                                   explanation:{param:{minDistance, shouldBe}},
                                                   errData:{obj1, obj2, pos:{x,y}} } ] }
]},
 { name: "Connection Error", count: 180, list: [ { name: "+3V3", count: 71, list: [...] } ] }]
```

- `Clearance Error` 的子类很有用：`Track to Track` / `Track to Via` / `SMD Pad to Track` / `Hole to Track` / `Via to Via` / `Hole to Hole`……按子类能直接判断是布线间距没留够，还是过孔离孔/焊盘太近。
- `Connection Error` 会按**网络**分组，列出未连通的焊盘与走线。它暴露出"几何上看着连着、网络却没连通"的情况（典型原因：过孔参数错，见上文 `viaType`）。
- 想统计错误类型分布，遍历两层 `list` 取 `name/count`，不要用 `drc.length` 当错误数量。

## 失败恢复顺序

1. 读回现状（`getAll()` 计数 + 截图）确认到底发生了什么，不要盲目重试。
2. 自动布线连续两次失败 → 停止，从 `_backup/*.epro2` 恢复已布线版本（GUI 导入为新建工程），重新 `session list`。
3. 板框/文本位置错误 → delete 后重建，改完必须截图目视确认。
4. 会话失效 / `session is required` → 重新 `session list` 拿新 id。