// 读取当前工程结构：原理图页、器件、PCB 统计与边界。
// 用法：lceda-pro invoke --session <id> --ext-uuid eda --code-file probe_project.js
const wait = ms => new Promise(r => setTimeout(r, ms));
const out = {};

out.project = await eda.dmt_Project.getCurrentProjectInfo();
out.pages = (await eda.dmt_Schematic.getAllSchematicPagesInfo()).map(p => ({uuid: p.uuid, name: p.name}));

const firstPage = out.pages.find(p => /^P\d/.test(p.name || '')) || out.pages[0];
if (firstPage) {
  await eda.dmt_EditorControl.openDocument(firstPage.uuid);
  await wait(1500);
  const comps = await eda.sch_PrimitiveComponent.getAll();
  out.sch = {
    page: firstPage.name,
    count: comps.length,
    designators: comps.map(c => c.getState_Designator?.()).filter(Boolean).sort()
  };
}

// PCB 文档 uuid 需要从工程树取；若已知可直接填常量。
const tree = await eda.dmt_EditorControl.getSplitScreenTree();
out.tree = tree;

return out;