// open_pcb.js —— 把编辑器激活到指定 PCB 文档（画布 API 的前置条件）
//
// 用法：lceda-pro invoke --session <id> --ext-uuid eda --code-file open_pcb.js
//
// PCB_UUID 留空 = 自动取第一块（单工程时最省事）。
// 多工程同时开着时必须填：dmt_Pcb.getAllPcbsInfo() 返回的是「整个应用里所有工程的全部 PCB」，
// 不填就可能把线画到别的工程的空板上（真实踩过：另一个 EMG 工程的板子上出现 2 焊盘/66 线）。
const PCB_UUID = '';   // 例：'a1b2c3d4e5f6'（16 位十六进制）；留空则取 list[0]

const info = await eda.dmt_Pcb.getAllPcbsInfo();
const list = Array.isArray(info) ? info : (info && info.pcbs) || [];
if (!list.length) return { ok: false, reason: '当前没有任何 PCB（先新建或打开一个工程）' };

const target = PCB_UUID
  ? list.find(p => String(p.uuid).startsWith(PCB_UUID))
  : list[0];

if (!target) {
  return {
    ok: false,
    reason: `找不到 uuid 以 ${PCB_UUID} 开头的 PCB`,
    available: list.map(p => ({ uuid: p.uuid, name: p.name }))
  };
}

const tab = await eda.dmt_EditorControl.openDocument(target.uuid);
await eda.dmt_EditorControl.waitForDocumentReady(tab);
return {
  ok: true,
  uuid: target.uuid,
  name: target.name,
  total: list.length,
  autoPicked: !PCB_UUID,
  warn: (PCB_UUID || list.length === 1) ? undefined
      : `自动取了 list[0]，但应用里有 ${list.length} 块 PCB。确认一下是不是你要的那块。`
};
