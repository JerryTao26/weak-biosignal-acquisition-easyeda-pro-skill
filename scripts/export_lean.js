// export_lean.js —— 导出 PCB 版图 PDF 到磁盘
//
// 用法：lceda-pro invoke --session <id> --ext-uuid eda --code-file export_lean.js
//
// 必改：OUT_PATH 换成你自己的可写路径（绝对路径，Windows 用 / 或 \\ 均可）。
// 留空则只生成不落盘，返回字节数供你确认。
const CFG = {
  PCB_UUID: '',                              // 留空 = 取第一块 PCB；多工程时必填
  OUT_PATH: '',                              // 例：'D:/out/脑电采集放大模块_PCB版图.pdf'
  // getPdfFile 的 7 个布尔开关，含义随版本变化；先用默认全 true，不对再逐个试
  PDF_FLAGS: [true, true, true, true, true, true, true]
};

const log = [];
const info = await eda.dmt_Pcb.getAllPcbsInfo();
const list = Array.isArray(info) ? info : (info && info.pcbs) || [];
if (!list.length) return { ok: false, reason: '当前没有任何 PCB', log };

const target = CFG.PCB_UUID
  ? list.find(p => String(p.uuid).startsWith(CFG.PCB_UUID))
  : list[0];
if (!target) {
  return { ok: false, reason: `找不到 uuid 以 ${CFG.PCB_UUID} 开头的 PCB`,
           available: list.map(p => ({ uuid: p.uuid, name: p.name })), log };
}

const tab = await eda.dmt_EditorControl.openDocument(target.uuid);
await eda.dmt_EditorControl.waitForDocumentReady(tab);
await new Promise(r => setTimeout(r, 1000));

const t0 = Date.now();
let pdf = null, err = '';
try {
  pdf = await eda.pcb_ManufactureData.getPdfFile(...CFG.PDF_FLAGS);
  log.push('pdf built in ' + (Date.now() - t0) + 'ms, bytes=' +
           (pdf && pdf.length ? pdf.length : typeof pdf));
} catch (e) {
  err = String(e).slice(0, 300);
  log.push('getPdfFile err: ' + err);
}

let saved = null;
if (pdf) {
  if (!CFG.OUT_PATH) {
    log.push('OUT_PATH 为空：PDF 已生成但未落盘，填 CFG.OUT_PATH 后重跑即可保存');
  } else {
    try {
      saved = await eda.sys_FileSystem.saveFileToFileSystem(CFG.OUT_PATH, pdf);
      log.push('save=' + saved + ' -> ' + CFG.OUT_PATH);
    } catch (e) {
      saved = false;
      log.push('save fail: ' + String(e).slice(0, 200));
    }
  }
}

return { ok: !!pdf && (CFG.OUT_PATH ? saved === true : true), pcb: target.uuid, saved, log };
