// 原理图页导出 PNG 到磁盘（CLI 能做的最高清位图；多页 PDF 请走 GUI 导出菜单）。
// PAGE_UUID 取法：`return await eda.dmt_Schematic.getAllSchematicPagesInfo()` 里对应页的 `uuid`。
// 用法：lceda-pro invoke --session <id> --ext-uuid eda --code-file export_sch_png.js
const PAGE_UUID = '<PAGE_UUID>';   // 必填：原理图页 uuid（注意是页码 uuid，不是 schematic uuid）
const OUT_DIR = '';                // 必填：可写目录，结尾带斜杠。例：'D:/out/'
const BASE_NAME = 'schematic_v1';
const WIDTH = 2800;
const wait = ms => new Promise(r => setTimeout(r, ms));

if (PAGE_UUID === '<PAGE_UUID>') return { ok:false, reason:'先填 PAGE_UUID' };
if (!OUT_DIR) return { ok:false, reason:'先填 OUT_DIR（可写目录，结尾带斜杠）' };

await eda.dmt_EditorControl.openDocument(PAGE_UUID);
await wait(1500);

const png = await eda.sch_ManufactureData.getPngFile(BASE_NAME, {width: WIDTH});
const saved = png
  ? await eda.sys_FileSystem.saveFileToFileSystem(OUT_DIR + BASE_NAME + '.png', png, undefined, true)
  : false;

return {ok: saved === true, name: png?.name, size: png?.size, path: OUT_DIR + BASE_NAME + '.png', saved};