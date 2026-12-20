const PTS = [[2359,1967],[2420,2085],[2144,1830],[2300,1967],[2305,1913],[1728,1800],[1935,1803]];
const R = 24;
const tab = await eda.dmt_EditorControl.openDocument('<原工程 uuid，见 archive/README.md>');
await eda.dmt_EditorControl.waitForDocumentReady(tab);
await new Promise(r => setTimeout(r, 400));
const pads = (await eda.pcb_PrimitivePad.getAll()) || [];
const lines = (await eda.pcb_PrimitiveLine.getAll()) || [];
const vias = (await eda.pcb_PrimitiveVia.getAll()) || [];
const segd = (px, py, x1, y1, x2, y2) => { const dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy; let t = L2 > 0 ? ((px - x1) * dx + (py - y1) * dy) / L2 : 0; t = Math.max(0, Math.min(1, t)); return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy)); };
const out = [];
for (const [x, y] of PTS) {
  const row = { at: [x, y], items: [] };
  for (const p of pads) { if (Math.hypot(p.x - x, p.y - y) > R + 20) continue; const g = Array.isArray(p.pad) ? p.pad.slice(0, 3).join('x') : '?'; row.items.push(`PAD ${p.net}:${p.padNumber}@${Math.round(p.x)},${Math.round(p.y)} L${p.layer} ${g} d${Math.round(Math.hypot(p.x - x, p.y - y))}`); }
  for (const l of lines) { const d = segd(x, y, l.startX, l.startY, l.endX, l.endY); if (d > R) continue; row.items.push(`LINE ${l.net}:L${l.layer} w${l.lineWidth} ${Math.round(l.startX)},${Math.round(l.startY)}->${Math.round(l.endX)},${Math.round(l.endY)} d${Math.round(d)}`); }
  for (const v of vias) { const d = Math.hypot(v.x - x, v.y - y); if (d > R) continue; row.items.push(`VIA ${v.net}@${Math.round(v.x)},${Math.round(v.y)} d${Math.round(d)}`); }
  out.push(row);
}
return out;

