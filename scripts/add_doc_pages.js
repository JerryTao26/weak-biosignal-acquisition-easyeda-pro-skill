// 在原理图里重建「说明书-N」图页。改下面两个 UUID 与 pageDefs 即可复用。
// UUID 获取方式（任选其一）：
//   1) 在编辑器里跑 `return await eda.dmt_Schematic.getAllSchematicPagesInfo()`
//      取任一页的 `schematicUuid` 作为 SCH_UUID，取任一页的 `uuid` 作为 ANY_PAGE_UUID；
//   2) GUI 左侧工程树展开 Schematic → 右键页 → 属性里能看到 uuid。
// 用法：lceda-pro invoke --session <id> --ext-uuid eda --code-file add_doc_pages.js
const SCH_UUID = '<SCH_UUID>';        // 原理图（Schematic）uuid，不是图页 uuid
const ANY_PAGE_UUID = '<PAGE_UUID>';  // 任一已有图页 uuid，用于先激活原理图编辑器
const DEL_PREFIX = '说明书-';              // 重复运行时先删掉这些页，避免叠字
const wait = ms => new Promise(r => setTimeout(r, ms));

// ---- 内容配置：一个 page 一张图页，blocks 内 title + lines，一行一条 ----
const pageDefs = [
  {
    name: '说明书-1 概述',
    blocks: [
      {title: '产品说明书 V1.0', size: 22, bold: true, lines: [
        '适用工程：<工程名>；原理图页：P1；PCB：PCB1。',
        '本说明书直接写在嘉立创EDA工程的原理图图页中。'
      ]},
      {title: '1. 模块简介', size: 18, bold: true, lines: [
        '一句话说明模块用途与信号链路。'
      ]},
      {title: '2. 主要技术参数', size: 18, bold: true, lines: [
        '供电：……',
        '接口：……',
        '增益/滤波：……'
      ]}
    ]
  },
  {
    name: '说明书-2 接线调试',
    blocks: [
      {title: '3. 信号链与工作原理', size: 18, bold: true, lines: [
        '1）……',
        '2）……'
      ]},
      {title: '4. 初学者接线步骤', size: 18, bold: true, lines: [
        '第1步：……',
        '第2步：……'
      ]}
    ]
  },
  {
    name: '说明书-3 安全BOM',
    blocks: [
      {title: '5. 安全与非医疗声明', size: 18, bold: true, lines: [
        '本模块仅用于教学、创客实验与科研原型，不是医疗器械。'
      ]},
      {title: '6. 关键物料清单', size: 18, bold: true, lines: ['……']}
    ]
  }
];

// ---- 执行 ----
await eda.dmt_EditorControl.openDocument(ANY_PAGE_UUID);
await wait(1500);

const pages = await eda.dmt_Schematic.getAllSchematicPagesInfo();
const removed = [];
for (const p of pages) {
  if (String(p.name || '').startsWith(DEL_PREFIX)) {
    try {
      await eda.dmt_Schematic.deleteSchematicPage(p.uuid);
    } catch (e) {
      try { await eda.dmt_Schematic.deleteSchematicPage(SCH_UUID, p.uuid); }
      catch (e2) { removed.push({name: p.name, error: String(e2 && e2.message || e2)}); }
    }
    await wait(1200);
  }
}
await wait(1000);

const created = [];
for (const def of pageDefs) {
  const pageUuid = await eda.dmt_Schematic.createSchematicPage(SCH_UUID);
  await wait(2000);
  await eda.dmt_Schematic.modifySchematicPageName(pageUuid, def.name);
  await wait(1500);
  const tabId = await eda.dmt_EditorControl.openDocument(pageUuid);
  await wait(1800);
  if (tabId) await eda.dmt_EditorControl.activateDocument(tabId);
  await wait(1200);

  // 原理图 Y 轴向上：从页顶 780 往下排，逐行创建避免多行锚点偏移。
  let y = 780;
  for (const block of def.blocks) {
    await eda.sch_PrimitiveText.create(50, y, block.title, 0, null, null, block.size || 18, !!block.bold, false, false, 0);
    y -= (block.size || 18) + 12;
    for (const line of (block.lines || [])) {
      await eda.sch_PrimitiveText.create(50, y, line, 0, null, null, 14, false, false, false, 0);
      y -= 20;
    }
    y -= 10;
    await wait(120);
  }
  await eda.sch_Document.save();
  await wait(1200);
  created.push({name: def.name, uuid: pageUuid});
}

return {removed, created, total: created.length};