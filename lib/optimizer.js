'use strict';

const EPS = 1e-6;

function positive(value, fallback) {
  const n = Number(value);
  return isFinite(n) && n > 0 ? n : fallback;
}

function round(n, digits = 1) {
  const f = Math.pow(10, digits);
  return Math.round(n * f) / f;
}

function quantize(value, step) {
  return Math.round(value / step) * step;
}

function buildVerticalJoints(wallWidth, options, precision) {
  const q = (v) => quantize(v, precision);
  const inner = [];
  const custom = options.positions;
  if (Array.isArray(custom) && custom.length) {
    const filtered = Array.from(
      new Set(
        custom
          .map(Number)
          .filter((n) => isFinite(n) && n > EPS && n < wallWidth - EPS)
          .map(q)
      )
    ).sort((a, b) => a - b);
    inner.push(...filtered);
  } else {
    const spacing = positive(options.studSpacing, 600);
    if (options.evenDistribute !== false) {
      const count = Math.max(1, Math.round(wallWidth / spacing));
      const step = wallWidth / count;
      for (let k = 1; k < count; k++) inner.push(q(k * step));
    } else {
      for (let x = spacing; x < wallWidth - EPS; x += spacing) inner.push(q(x));
    }
  }

  const joints = [0, ...inner, wallWidth];
  const unique = [];
  for (const j of joints) {
    if (!unique.length || j - unique[unique.length - 1] > EPS) unique.push(j);
  }
  return unique;
}

function mergeIntervals(joints, spanMax, groupSize) {
  const W = joints[joints.length - 1];
  const intervals = [];
  let i = 0;
  let guard = 0;
  while (joints[i] < W - EPS && guard++ < 100000) {
    let end = i;
    while (end + 1 < joints.length) {
      const next = end + 1;
      if (next - i > groupSize) break;
      if (joints[next] - joints[i] > spanMax + EPS) break;
      end = next;
    }
    if (end === i) return null;
    intervals.push({ x0: joints[i], x1: joints[end], w: joints[end] - joints[i] });
    i = end;
  }
  return intervals;
}

function rowsFor(wallHeight, rowHeight) {
  const count = Math.max(1, Math.ceil(wallHeight / rowHeight - EPS));
  const rows = [];
  let y = 0;
  for (let k = 0; k < count; k++) {
    const h = Math.min(rowHeight, wallHeight - y);
    rows.push({ y, h });
    y += h;
  }
  return rows;
}

class MaxRects {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.free = [{ x: 0, y: 0, w: width, h: height }];
  }

  insert(w, h, allowRotate) {
    let best = null;
    const consider = (pw, ph, rot) => {
      for (const fr of this.free) {
        if (pw <= fr.w + EPS && ph <= fr.h + EPS) {
          const shortSide = Math.min(fr.w - pw, fr.h - ph);
          const longSide = Math.max(fr.w - pw, fr.h - ph);
          if (
            !best ||
            shortSide < best.shortSide - EPS ||
            (Math.abs(shortSide - best.shortSide) < EPS && longSide < best.longSide)
          ) {
            best = { x: fr.x, y: fr.y, w: pw, h: ph, rot, shortSide, longSide };
          }
        }
      }
    };
    consider(w, h, false);
    if (allowRotate && Math.abs(w - h) > EPS) consider(h, w, true);
    if (!best) return null;
    this.place(best);
    return best;
  }

  place(node) {
    const candidate = [];
    for (const fr of this.free) {
      if (
        node.x >= fr.x + fr.w - EPS ||
        node.x + node.w <= fr.x + EPS ||
        node.y >= fr.y + fr.h - EPS ||
        node.y + node.h <= fr.y + EPS
      ) {
        candidate.push(fr);
        continue;
      }
      if (node.y > fr.y + EPS) candidate.push({ x: fr.x, y: fr.y, w: fr.w, h: node.y - fr.y });
      if (node.y + node.h < fr.y + fr.h - EPS)
        candidate.push({ x: fr.x, y: node.y + node.h, w: fr.w, h: fr.y + fr.h - (node.y + node.h) });
      if (node.x > fr.x + EPS) candidate.push({ x: fr.x, y: fr.y, w: node.x - fr.x, h: fr.h });
      if (node.x + node.w < fr.x + fr.w - EPS)
        candidate.push({ x: node.x + node.w, y: fr.y, w: fr.x + fr.w - (node.x + node.w), h: fr.h });
    }
    const pruned = [];
    for (let i = 0; i < candidate.length; i++) {
      let contained = false;
      for (let j = 0; j < candidate.length; j++) {
        if (i === j) continue;
        const a = candidate[i];
        const b = candidate[j];
        if (
          a.x >= b.x - EPS &&
          a.y >= b.y - EPS &&
          a.x + a.w <= b.x + b.w + EPS &&
          a.y + a.h <= b.y + b.h + EPS &&
          (a.w < b.w - EPS || a.h < b.h - EPS || a.x > b.x + EPS || a.y > b.y + EPS)
        ) {
          contained = true;
          break;
        }
      }
      if (!contained) pruned.push(candidate[i]);
    }
    this.free = pruned;
  }
}

function packOnce(sorted, SW, SL) {
  const sheets = [];
  for (const piece of sorted) {
    let placed = false;
    for (const sheet of sheets) {
      const rect = sheet.packer.insert(piece.w, piece.h, true);
      if (rect) {
        sheet.placements.push({ rect, piece });
        placed = true;
        break;
      }
    }
    if (placed) continue;
    const packer = new MaxRects(SW, SL);
    const rect = packer.insert(piece.w, piece.h, true);
    if (!rect) return null;
    sheets.push({ packer, placements: [{ rect, piece }] });
  }
  return { sheets };
}

function packPieces(pieces, SW, SL) {
  const orders = [
    (a, b) => Math.max(b.w, b.h) - Math.max(a.w, a.h),
    (a, b) => b.w * b.h - a.w * a.h,
    (a, b) => b.h - a.h || b.w - a.w,
    (a, b) => b.w - a.w || b.h - a.h,
    (a, b) => Math.max(a.w, a.h) - Math.max(b.w, b.h),
  ];
  let best = null;
  for (const cmp of orders) {
    const result = packOnce([...pieces].sort(cmp), SW, SL);
    if (result && (!best || result.sheets.length < best.sheets.length)) best = result;
  }
  return best;
}

function buildCandidates(joints, wallHeight, SW, SL) {
  const candidates = [];
  const orientations = [
    { name: 'vertical', spanMax: SW, rowHeight: SL },
    { name: 'horizontal', spanMax: SL, rowHeight: SW },
  ];
  const maxGroup = Math.min(joints.length - 1, 20);
  const seen = new Set();
  for (const orient of orientations) {
    const rows = rowsFor(wallHeight, orient.rowHeight);
    for (let group = 1; group <= maxGroup; group++) {
      const intervals = mergeIntervals(joints, orient.spanMax, group);
      if (!intervals) continue;
      const signature = `${orient.name}|${rows.length}|${intervals.map((it) => it.w.toFixed(2)).join(',')}`;
      if (seen.has(signature)) continue;
      seen.add(signature);
      const pieces = [];
      intervals.forEach((it, ci) => {
        rows.forEach((row, ri) => {
          pieces.push({ w: it.w, h: row.h, wall: { x: it.x0, y: row.y, w: it.w, h: row.h }, ci, ri });
        });
      });
      const packed = packPieces(pieces, SW, SL);
      if (!packed) continue;
      candidates.push({
        orientation: orient.name,
        spanMax: orient.spanMax,
        rowHeight: orient.rowHeight,
        group,
        intervals,
        rows,
        pieces,
        packed,
      });
    }
  }
  return candidates;
}

function calculate(params) {
  const warnings = [];
  const precision = positive(params.precision, 1);
  const qn = (v) => Number(quantize(v, precision).toFixed(precision < 1 ? 1 : 0));
  const wallWidth = qn(positive(params.wallWidth, 3000));
  const wallHeight = qn(positive(params.wallHeight, 2500));
  const sheetWidth = positive(params.sheetWidth, 1200);
  const sheetLength = positive(params.sheetLength, 2500);
  const guideWidth = positive(params.guideWidth, 75);
  const studWidth = positive(params.studWidth, 50);

  const objective = ['sheets', 'pieces', 'pro'].includes(params.objective) ? params.objective : 'sheets';
  let coefficient = 0;
  if (objective === 'pieces') coefficient = 1;
  else if (objective === 'pro') {
    const c = Number(params.coefficient);
    coefficient = isFinite(c) && c >= 0 ? c : 0.5;
  }

  const joints = buildVerticalJoints(wallWidth, params, precision);
  const candidates = buildCandidates(joints, wallHeight, sheetWidth, sheetLength);

  if (!candidates.length) {
    return {
      error:
        'Не удалось подобрать раскрой: ни один пролёт стоек не размещается на листе заданного размера. ' +
        'Уменьшите шаг стоек или увеличьте размер листа.',
    };
  }

  const score = (c) => c.packed.sheets.length + coefficient * c.pieces.length;
  candidates.sort((a, b) => {
    const diff = score(a) - score(b);
    if (Math.abs(diff) > 1e-9) return diff;
    const bySheets = a.packed.sheets.length - b.packed.sheets.length;
    if (bySheets !== 0) return bySheets;
    return a.pieces.length - b.pieces.length;
  });
  const chosen = candidates[0];

  // Same cutting layout, but on the wall put lighter (shorter) rows on top:
  // keep each piece in its column, only reorder whole horizontal rows vertically.
  const rowTop = new Array(chosen.rows.length);
  {
    let y = 0;
    const order = chosen.rows
      .map((row, i) => i)
      .sort((a, b) => chosen.rows[a].h - chosen.rows[b].h || a - b);
    for (const i of order) {
      rowTop[i] = y;
      y += chosen.rows[i].h;
    }
  }

  const sheetArea = sheetWidth * sheetLength;
  const sheets = chosen.packed.sheets.map((sheet, index) => {
    let used = 0;
    const placements = sheet.placements.map((pl) => {
      used += pl.rect.w * pl.rect.h;
      return {
        x: qn(pl.rect.x),
        y: qn(pl.rect.y),
        w: qn(pl.rect.w),
        h: qn(pl.rect.h),
        rotated: pl.rect.rot,
        pieceW: qn(pl.piece.wall.w),
        pieceH: qn(pl.piece.wall.h),
        wallX: qn(pl.piece.wall.x),
        wallY: qn(rowTop[pl.piece.ri]),
      };
    });
    return {
      index: index + 1,
      width: qn(sheetWidth),
      length: qn(sheetLength),
      placements,
      usedArea: round(used, 0),
      wasteArea: round(sheetArea - used, 0),
      wastePercent: round(((sheetArea - used) / sheetArea) * 100, 1),
    };
  });

  const pieces = [];
  chosen.packed.sheets.forEach((sheet, sIdx) => {
    for (const pl of sheet.placements) {
      const p = pl.piece;
      pieces.push({
        x: qn(p.wall.x),
        y: qn(rowTop[p.ri]),
        width: qn(p.wall.w),
        height: qn(p.wall.h),
        sheet: sIdx + 1,
      });
    }
  });
  pieces.sort((a, b) => a.y - b.y || a.x - b.x);

  const cutMap = new Map();
  for (const p of pieces) {
    const key = `${p.width}×${p.height}`;
    const entry = cutMap.get(key) || { width: p.width, height: p.height, count: 0 };
    entry.count++;
    cutMap.set(key, entry);
  }

  if (chosen.orientation === 'horizontal') {
    warnings.push(
      'Оптимально укладывать листы горизонтально (длинной стороной вдоль стены). Горизонтальные стыки рядов должны опираться на горизонтальный профиль.'
    );
  }
  if (chosen.rows.length > 1) {
    warnings.push(
      'Высота стены больше высоты листа — листы укладываются в несколько рядов. Горизонтальный стык ряда обязан опираться на горизонтальный профиль (иначе край листа на весу).'
    );
  }
  const anyRotated = sheets.some((s) => s.placements.some((p) => p.rotated));
  if (anyRotated) {
    warnings.push(
      'Часть заготовок при раскрое листа повёрнута на 90°. Перед резкой примите во внимание направление кромки (обрезной/утопленный край) листа.'
    );
  }

  const wallArea = wallWidth * wallHeight;
  const totalSheetArea = sheets.length * sheetArea;
  const wasteArea = totalSheetArea - wallArea;
  const pieceAreas = pieces.map((p) => p.width * p.height);
  const minPieceArea = pieceAreas.length ? Math.min(...pieceAreas) : 0;
  const avgPieceArea = pieces.length ? wallArea / pieces.length : 0;

  return {
    wallWidth: qn(wallWidth),
    wallHeight: qn(wallHeight),
    guideWidth: qn(guideWidth),
    studWidth: qn(studWidth),
    precision,
    objective,
    coefficient,
    joints: joints.map((j) => qn(j)),
    studs: joints.slice(1, -1).map((j) => qn(j)),
    orientation: chosen.orientation,
    columns: chosen.intervals.length,
    rows: chosen.rows.length,
    pieces,
    sheets,
    cutList: Array.from(cutMap.values()).sort((a, b) => b.count - a.count || a.width - b.width),
    summary: {
      sheetCount: sheets.length,
      pieceCount: pieces.length,
      wallArea: round(wallArea / 1e6, 3),
      sheetArea: round(totalSheetArea / 1e6, 3),
      wasteArea: round(wasteArea / 1e6, 3),
      wastePercent: round((wasteArea / totalSheetArea) * 100, 1),
      avgPieceArea: round(avgPieceArea / 1e6, 3),
      minPieceArea: round(minPieceArea / 1e6, 3),
    },
    warnings,
  };
}

module.exports = { calculate };
