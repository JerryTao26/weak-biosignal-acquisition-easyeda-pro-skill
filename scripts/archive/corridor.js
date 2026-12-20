// 走廊体检：沿 y=Y 从 x0 到 x1，列出 L2 上所有会挡路的东西
const Y = 2070, X0 = 2110, X1 = 2420, R = 18;
const tab = await eda.dmt_EditorControl.openDocument('<原工程 uuid，见 archive/README.md>');
await eda.dmt_EditorControl.waitForDocumentReady(tab);
await new Promise(r => setTimeout(r, 400));
const pads = (await eda.pcb_PrimitivePad.getAll()) || [];
const lines = (await eda.pcb_PrimitiveLine.getAll()) || [];
const vias = (await eda.pcb_PrimitiveVia.getAll()) || [];
const out = { at: Y, pads: [], lines: [], vias: [] };
for (const p of pads) { if (p.layer !== 2 && p.layer !== 12) continue; if (p.y < Y - R - 20 || p.y > Y + R + 20) continue; if (p.x < X0 - 30 || p.x > X1 + 30) continue; const g = Array.isArray(p.pad) ? p.pad.slice(0, 3).join('x') : '?'; out.pads.push(`${p.net}:${p.padNumber}@${Math.round(p.x)},${Math.round(p.y)} ${g}`); }
for (const l of lines) { if (l.layer !== 2) continue; if (Math.max(l.startY, l.endY) < Y - R || Math.min(l.startY, l.endY) > Y + R) continue; if (Math.max(l.startX, l.endX) < X0 || Math.min(l.startX, l.endX) > X1) continue; out.lines.push(`${l.net}:w${l.lineWidth} ${Math.round(l.startX)},${Math.round(l.startY)}->${Math.round(l.endX)},${Math.round(l.endY)}`); }
for (const v of vias) { if (Math.abs(v.y - Y) > R + 12) continue; if (v.x < X0 - 20 || v.x > X1 + 20) continue; out.vias.push(`${v.net}@${Math.round(v.x)},${Math.round(v.y)}`); }
return out;
