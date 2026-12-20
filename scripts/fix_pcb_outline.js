// 按元件/焊盘/走线实际边界重建矩形板框（板框层 11）。
// 先 DRY_RUN = true 看边界，确认后再改 false 执行重建。
// UUID 获取：`return await eda.dmt_Project.getCurrentProjectInfo()` 拿 projectId，
// 再 `await eda.dmt_EditorControl.getSplitScreenTree()` 里取 PCB 文档的 uuid 与 tabId（格式 uuid@projectId）。
// 用法：lceda-pro invoke --session <id> --ext-uuid eda --code-file fix_pcb_outline.js
const PCB_UUID = '<PCB_UUID>';
const PCB_TAB = '<PCB_UUID>@<projectId>';
const MARGIN = 60;          // 元件到板边的最小距离（mil）
const ROUND_TO = 10;        // 对齐到 10mil 网格
const DRY_RUN = true;       // 改成 false 才真正删旧板框并创建新板框
const wait = ms => new Promise(r => setTimeout(r, ms));

const out = {};
await eda.dmt_EditorControl.activateDocument(PCB_TAB);
await wait(2500);
await eda.dmt_EditorControl.waitForDocumentReady(PCB_UUID, 30000);

const comps = await eda.pcb_PrimitiveComponent.getAll();
const pads = await eda.pcb_PrimitivePad.getAll();
const xs = [], ys = [];
for (const c of comps) {
  const x = c.getState_X?.(), y = c.getState_Y?.();
  if (typeof x === 'number') xs.push(x);
  if (typeof y === 'number') ys.push(y);
}
for (const p of pads) {
  const x = p.getState_X?.(), y = p.getState_Y?.();
  if (typeof x === 'number') xs.push(x);
  if (typeof y === 'number') ys.push(y);
}
const floor = v => Math.floor(v / ROUND_TO) * ROUND_TO;
const ceil = v => Math.ceil(v / ROUND_TO) * ROUND_TO;

const x0 = floor(Math.min(...xs) - MARGIN);
const x1 = ceil(Math.max(...xs) + MARGIN);
const y0 = floor(Math.min(...ys) - MARGIN);
const y1 = ceil(Math.max(...ys) + MARGIN);
out.target = {x0, x1, y0, y1, w: x1 - x0, h: y1 - y0, mm: [(x1 - x0) * 0.0254, (y1 - y0) * 0.0254]};

const before = await eda.pcb_PrimitivePolyline.getAll();
out.before = before.map(p => ({id: p.getState_PrimitiveId?.(), layer: p.getState_Layer?.(), polygon: p.getState_Polygon?.()}));

if (!DRY_RUN) {
  for (const p of before) {
    if (p.getState_Layer?.() === 11) {
      await eda.pcb_PrimitivePolyline.delete(p.getState_PrimitiveId());
    }
  }
  await wait(1000);
  // 注意：本视图中矩形源坐标的 Y 方向与屏幕相反，必要时用 (y1) 作为起点高度。
  const poly = eda.pcb_MathPolygon.createPolygon(['R', x0, y1, x1 - x0, y1 - y0, 0, 0]);
  await eda.pcb_PrimitivePolyline.create('', 11, poly, 10, false);
  await wait(1500);
  await eda.pcb_Document.save();
  out.after = (await eda.pcb_PrimitivePolyline.getAll())
    .map(p => ({id: p.getState_PrimitiveId?.(), layer: p.getState_Layer?.(), polygon: p.getState_Polygon?.()}));
}

out.drc = await eda.pcb_Drc.check(true, false, true);
return out;