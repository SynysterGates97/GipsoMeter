'use strict';

const NS = 'http://www.w3.org/2000/svg';
const PALETTE = [
  '#38bdf8', '#a78bfa', '#34d399', '#fbbf24', '#f472b6', '#60a5fa',
  '#4ade80', '#fb923c', '#c084fc', '#22d3ee', '#f87171', '#a3e635',
];

const $ = (id) => document.getElementById(id);
let lastResult = null;
let currentJoints = null;
let currentStudWidth = 0;
let currentHitW = 0;
let currentPrecision = 1;
let dragging = null;

function quantize(value, step) {
  return Math.round(value / step) * step;
}

function svgEl(tag, attrs) {
  const el = document.createElementNS(NS, tag);
  for (const key in attrs) el.setAttribute(key, attrs[key]);
  return el;
}

function withTitle(el, text) {
  const title = document.createElementNS(NS, 'title');
  title.textContent = text;
  el.appendChild(title);
  return el;
}

function fmt(n) {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10);
}

function textWidth(text, fs) {
  return String(text).length * fs * 0.62 + fs * 0.36;
}

function labelBox(x, y, text, fs, anchor) {
  const w = textWidth(text, fs);
  const h = fs * 1.45;
  const left = anchor === 'start' ? x : anchor === 'end' ? x - w : x - w / 2;
  return { x: left, y: y - h / 2, w, h };
}

function makeLabelField(bounds) {
  const placed = [];
  const intersects = (a, b) =>
    a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  const field = {
    bounds,
    placed,
    addRect(rect) {
      placed.push(rect);
    },
    free(rect) {
      if (
        rect.x < bounds.x || rect.y < bounds.y ||
        rect.x + rect.w > bounds.x + bounds.w ||
        rect.y + rect.h > bounds.y + bounds.h
      ) return false;
      return !placed.some((p) => intersects(rect, p));
    },
  };
  return field;
}

function clampLabelPos(field, x, y, text, fs, anchor, bounds) {
  const b = bounds || (field && field.bounds);
  if (!b) return { x, y };
  const w = textWidth(text, fs);
  const h = fs * 1.45;
  const pad = fs * 0.12;
  const minLeft = b.x + pad;
  const maxLeft = b.x + b.w - w - pad;
  let left = anchor === 'start' ? x : anchor === 'end' ? x - w : x - w / 2;
  left = minLeft > maxLeft ? (b.x + b.w - w) / 2 : Math.min(Math.max(left, minLeft), maxLeft);
  let top = Math.min(Math.max(y - h / 2, b.y + pad), b.y + b.h - h - pad);
  if (b.y + b.h - h - pad < b.y + pad) top = y - h / 2;
  const nx = anchor === 'start' ? left : anchor === 'end' ? left + w : left + w / 2;
  return { x: nx, y: top + h / 2 };
}

function placeLabel(field, x, y, text, fs, anchor, opts) {
  const o = opts || {};
  const maxSteps = o.maxSteps === undefined ? 2 : o.maxSteps;
  const stepX = fs * (o.stepX || 1.2);
  const stepY = fs * (o.stepY || 1.5);
  const bounds = o.bounds || (field && field.bounds);
  const candidates = [{ dx: 0, dy: 0 }];
  if (maxSteps > 0) {
    const dirs = [
      [1, 0], [-1, 0], [0, 1], [0, -1],
      [1, 1], [-1, 1], [1, -1], [-1, -1],
    ];
    for (let r = 1; r <= maxSteps; r++) {
      for (const [ux, uy] of dirs) candidates.push({ dx: ux * stepX * r, dy: uy * stepY * r });
    }
  }
  let chosen = null;
  for (const c of candidates) {
    const pos = clampLabelPos(field, x + c.dx, y + c.dy, text, fs, anchor, bounds);
    const rect = labelBox(pos.x, pos.y, text, fs, anchor);
    if (!field || field.free(rect)) {
      chosen = { x: pos.x, y: pos.y, rect, moved: c.dx !== 0 || c.dy !== 0 };
      break;
    }
  }
  if (!chosen && maxSteps > 0) {
    for (let r = maxSteps + 1; r <= maxSteps + 12 && !chosen; r++) {
      for (let a = 0; a < 16 && !chosen; a++) {
        const ang = (a * Math.PI) / 8;
        const dx = Math.cos(ang) * stepX * r;
        const dy = Math.sin(ang) * stepY * r;
        const pos = clampLabelPos(field, x + dx, y + dy, text, fs, anchor, bounds);
        const rect = labelBox(pos.x, pos.y, text, fs, anchor);
        if (!field || field.free(rect)) {
          chosen = { x: pos.x, y: pos.y, rect, moved: true };
        }
      }
    }
  }
  if (!chosen) {
    const pos = clampLabelPos(field, x, y, text, fs, anchor, bounds);
    chosen = { x: pos.x, y: pos.y, rect: labelBox(pos.x, pos.y, text, fs, anchor), moved: false };
  }
  if (field) field.addRect(chosen.rect);
  return chosen;
}

function collectParams() {
  const raw = $('positions').value.trim();
  const positions = raw
    ? raw.split(/[,\s;]+/).map(Number).filter((n) => isFinite(n) && n > 0)
    : null;
  return {
    wallWidth: Number($('wallWidth').value),
    wallHeight: Number($('wallHeight').value),
    sheetWidth: Number($('sheetWidth').value),
    sheetLength: Number($('sheetLength').value),
    guideWidth: Number($('guideWidth').value),
    studWidth: Number($('studWidth').value),
    studSpacing: Number($('studSpacing').value),
    evenDistribute: $('evenDistribute').checked,
    precision: Number($('precision').value),
    objective: $('objective').value,
    coefficient: Number($('coefficient').value),
    positions,
  };
}

const STORAGE_KEY = 'gipso.params';
const HISTORY_KEY = 'gipso.history';
const ANN_KEY = 'gipso.annotations';

let annotations = loadAnnotations();
let annMode = null;
let annDrag = null;
let annMenuTarget = null;
let lastAnnPlace = 0;
let currentAnnHitW = 0;
let suppressClickUntil = 0;
let swallowNextClick = false;
let swallowClickTimer = 0;
let touchState = null;
let lastTap = null;
const ANN_COLOR = '#f472b6';

function armClickSwallow(ms) {
  swallowNextClick = true;
  clearTimeout(swallowClickTimer);
  swallowClickTimer = setTimeout(() => {
    swallowNextClick = false;
  }, ms || 700);
}

function coarsePointer() {
  return !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
}

function loadAnnotations() {
  try {
    const a = JSON.parse(localStorage.getItem(ANN_KEY) || 'null');
    if (!a || typeof a !== 'object') return { v: [], h: [], p: [] };
    const toMark = (m) => {
      if (typeof m === 'number' && isFinite(m)) return { pos: m, text: '' };
      if (m && isFinite(m.pos)) return { pos: m.pos, text: typeof m.text === 'string' ? m.text : '' };
      return null;
    };
    const toPoint = (pt) => {
      if (!pt || !isFinite(pt.x) || !isFinite(pt.y)) return null;
      return { x: pt.x, y: pt.y, text: typeof pt.text === 'string' ? pt.text : '' };
    };
    return {
      v: Array.isArray(a.v) ? a.v.map(toMark).filter(Boolean) : [],
      h: Array.isArray(a.h) ? a.h.map(toMark).filter(Boolean) : [],
      p: Array.isArray(a.p) ? a.p.map(toPoint).filter(Boolean) : [],
    };
  } catch (e) {
    return { v: [], h: [], p: [] };
  }
}

function saveAnnotations() {
  try {
    localStorage.setItem(ANN_KEY, JSON.stringify(annotations));
  } catch (e) {}
}

function closeAnnMenu() {
  annMenuTarget = null;
  $('annMenu').hidden = true;
}

function openAnnMenu(x, y, kind, index) {
  annMenuTarget = { kind, index };
  const menu = $('annMenu');
  const textBtn = menu.querySelector('[data-ann-action="text"]');
  if (textBtn) textBtn.hidden = kind === 'stud';
  menu.hidden = false;
  const left = Math.max(8, Math.min(x, window.innerWidth - menu.offsetWidth - 8));
  const top = Math.max(8, Math.min(y, window.innerHeight - menu.offsetHeight - 8));
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
}

function promptPointPosition(index) {
  if (!lastResult) return;
  const pt = annotations.p[index];
  if (!pt) return;
  const answer = window.prompt(
    'Координаты точки (x, y от левого верхнего угла), мм:',
    `${Math.round(pt.x)}, ${Math.round(pt.y)}`
  );
  if (answer === null) return;
  const parts = String(answer).trim().split(/[\s,;]+/).map(Number).filter((n) => isFinite(n));
  if (parts.length < 2) return;
  annotations.p[index].x = Math.min(Math.max(quantize(parts[0], currentPrecision), 0), lastResult.wallWidth);
  annotations.p[index].y = Math.min(Math.max(quantize(parts[1], currentPrecision), 0), lastResult.wallHeight);
  saveAnnotations();
  redrawAnnotations();
}

function promptMarkPosition(kind, index) {
  if (!lastResult) return;
  const mark = annotations[kind] && annotations[kind][index];
  if (!mark) return;
  const vertical = kind === 'v';
  const answer = window.prompt(
    vertical
      ? 'Позиция вертикальной пометки (от левого края), мм:'
      : 'Позиция горизонтальной пометки (от верхнего края), мм:',
    Math.round(mark.pos)
  );
  if (answer === null) return;
  const value = Number(answer);
  if (!isFinite(value)) return;
  const limit = vertical ? lastResult.wallWidth : lastResult.wallHeight;
  annotations[kind][index].pos = Math.min(Math.max(quantize(value, currentPrecision), 0), limit);
  saveAnnotations();
  redrawAnnotations();
}

function promptStudPosition(index) {
  if (!lastResult) return;
  const current = Math.round(lastResult.studs[index]);
  const answer = window.prompt('Новая позиция стойки (от левого края стены), мм:', current);
  if (answer === null) return;
  const value = Number(answer);
  if (!isFinite(value)) return;
  commitStudX(index, value);
}

$('annMenu').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  const target = annMenuTarget;
  if (!btn || !target) {
    closeAnnMenu();
    return;
  }
  const action = btn.dataset.annAction;
  closeAnnMenu();
  if (action === 'position') {
    if (target.kind === 'stud') promptStudPosition(target.index);
    else if (target.kind === 'p') promptPointPosition(target.index);
    else promptMarkPosition(target.kind, target.index);
    return;
  }
  if (target.kind === 'stud') {
    if (action === 'delete') deleteStud(target.index);
    return;
  }
  const list = annotations[target.kind];
  const mark = list && list[target.index];
  if (!mark) return;
  if (action === 'text') {
    const answer = window.prompt('Текст пометки:', mark.text || '');
    if (answer !== null) {
      mark.text = answer.trim();
      saveAnnotations();
      if (lastResult) redrawAnnotations();
    }
  } else if (action === 'delete') {
    list.splice(target.index, 1);
    saveAnnotations();
    if (lastResult) redrawAnnotations();
  }
});

document.addEventListener('click', (e) => {
  if (swallowNextClick) {
    swallowNextClick = false;
    clearTimeout(swallowClickTimer);
    e.preventDefault();
    e.stopPropagation();
    return;
  }
  if (performance.now() < suppressClickUntil) return;
  if (!e.target.closest('#annMenu')) closeAnnMenu();
}, true);

function readForm() {
  return {
    wallWidth: $('wallWidth').value,
    wallHeight: $('wallHeight').value,
    sheetWidth: $('sheetWidth').value,
    sheetLength: $('sheetLength').value,
    guideWidth: $('guideWidth').value,
    studWidth: $('studWidth').value,
    studSpacing: $('studSpacing').value,
    positions: $('positions').value,
    precision: $('precision').value,
    objective: $('objective').value,
    coefficient: $('coefficient').value,
    evenDistribute: $('evenDistribute').checked,
    screwSpacing: $('screwSpacing').value,
    screwWeight: $('screwWeight').value,
  };
}

function applyForm(p) {
  if (!p || typeof p !== 'object') return;
  const ids = [
    'wallWidth', 'wallHeight', 'sheetWidth', 'sheetLength', 'guideWidth',
    'studWidth', 'studSpacing', 'positions', 'precision', 'objective', 'coefficient',
    'screwSpacing', 'screwWeight',
  ];
  for (const id of ids) {
    if (p[id] !== undefined && p[id] !== null) $(id).value = p[id];
  }
  if (p.evenDistribute !== undefined) $('evenDistribute').checked = !!p.evenDistribute;
}

function loadLast() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
  } catch (e) {
    return null;
  }
}

function saveLast() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(readForm()));
  } catch (e) {}
}

function historyLabel(p) {
  return `${p.wallWidth}×${p.wallHeight} · лист ${p.sheetWidth}×${p.sheetLength}`;
}

function loadHistory() {
  try {
    const list = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
    return Array.isArray(list) ? list : [];
  } catch (e) {
    return [];
  }
}

function saveHistory(list) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(list));
  } catch (e) {}
}

function pushHistory() {
  const p = readForm();
  const key = JSON.stringify(p);
  let list = loadHistory().filter((it) => JSON.stringify(it.params) !== key);
  list.unshift({ params: p });
  list = list.slice(0, 8);
  saveHistory(list);
  renderHistory();
}

function renderHistory() {
  const list = loadHistory();
  const block = $('historyBlock');
  const box = $('historyList');
  block.style.display = list.length ? '' : 'none';
  box.innerHTML = '';
  list.forEach((it) => {
    const div = document.createElement('div');
    div.className = 'historyItem';
    const left = document.createElement('span');
    left.textContent = historyLabel(it.params);
    const meta = document.createElement('span');
    meta.className = 'meta';
    meta.textContent = it.params.objective === 'sheets'
      ? 'листы'
      : it.params.objective === 'pieces' ? 'куски' : 'профи';
    div.appendChild(left);
    div.appendChild(meta);
    div.addEventListener('click', () => {
      applyForm(it.params);
      syncObjectiveUi();
      run();
    });
    box.appendChild(div);
  });
}

async function run(options) {
  const opts = options || {};
  const params = collectParams();
  let data;
  try {
    const res = await fetch('/api/calculate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    data = await res.json();
  } catch (error) {
    alert('Ошибка расчёта: ' + error.message);
    return;
  }
  if (data.error) {
    alert('Ошибка: ' + data.error);
    return;
  }
  lastResult = data;
  saveLast();
  if (opts.history) pushHistory();
  render(data);
}

function render(data) {
  renderSummary(data);
  renderLegend(data);
  drawWall(data);
  renderCutList(data);
  renderSheets(data);
  renderScrews(data);
  renderWarnings(data);
}

function renderSummary(data) {
  const s = data.summary;
  const stats = [
    { val: s.sheetCount + ' шт', lbl: 'Целых листов гипсокартона' },
    { val: fmt(data.wallWidth) + '×' + fmt(data.wallHeight), lbl: 'Размер стены, мм' },
    { val: s.pieceCount + ' шт', lbl: 'Заготовок (кусков)' },
    { val: s.avgPieceArea + ' м²', lbl: 'Средний размер куска' },
    { val: s.minPieceArea + ' м²', lbl: 'Самый маленький кусок' },
    { val: s.wallArea + ' м²', lbl: 'Площадь стены' },
    { val: s.wastePercent + ' %', lbl: 'Отход (перерасход)' },
    { val: data.columns + ' / ' + data.rows, lbl: 'Секций по ширине / рядов' },
  ];
  $('summary').innerHTML = stats
    .map((st) => `<div class="stat"><div class="val">${st.val}</div><div class="lbl">${st.lbl}</div></div>`)
    .join('');
}

function renderLegend(data) {
  const items = [
    `<span><i style="background:#64748b"></i>каркас (профиль)</span>`,
    `<span><i style="background:${PALETTE[0]}"></i>лист гипсокартона</span>`,
    `<span><i style="background:#facc15"></i>стык на середине профиля</span>`,
    `<span><i style="background:${ANN_COLOR}"></i>пометка (на расчёт не влияет)</span>`,
  ];
  $('legend').innerHTML = items.join('');
}

function drawWall(data) {
  const W = data.wallWidth;
  const H = data.wallHeight;
  const svg = $('wallSvg');
  const pad = Math.max(W, H) * 0.14;
  svg.setAttribute('viewBox', `${-pad} ${-pad} ${W + 2 * pad} ${H + 2 * pad}`);
  svg.innerHTML = '';
  const labelField = makeLabelField({
    x: -pad * 0.97, y: -pad * 0.97,
    w: W + 1.94 * pad, h: H + 1.94 * pad,
  });

  const unit = Math.min(W, H);
  const dimFs = unit / 24;
  const topDimText = `${fmt(W)} мм`;
  const topDimW = textWidth(topDimText, dimFs);
  labelField.addRect({
    x: W / 2 - topDimW / 2, y: -pad * 0.72 - dimFs * 0.72,
    w: topDimW, h: dimFs * 1.45,
  });
  const leftDimText = `${fmt(H)} мм`;
  const leftDimW = textWidth(leftDimText, dimFs);
  labelField.addRect({
    x: -pad * 0.35 - dimFs * 0.72, y: H / 2 - leftDimW / 2,
    w: dimFs * 1.45, h: leftDimW,
  });

  const showLabels = $('showLabels').checked;
  const pieceLabels = [];
  const showFrame = $('showFrame').checked;
  const showStudDims = $('showStudDims').checked;

  svg.appendChild(svgEl('rect', { x: 0, y: 0, width: W, height: H, rx: unit / 200, fill: '#0b1220', stroke: '#334155', 'stroke-width': unit / 250 }));

  for (const p of data.pieces) {
    const color = PALETTE[(p.sheet - 1) % PALETTE.length];
    svg.appendChild(
      svgEl('rect', {
        x: p.x, y: p.y, width: p.width, height: p.height,
        fill: color, opacity: 0.9,
        stroke: '#07101d', 'stroke-width': unit / 420,
      })
    );
    const text = `${fmt(p.width)}×${fmt(p.height)}`;
    const charW = text.length * 0.62 + 0.36;
    const fitFs = Math.min(unit / 34, (p.width * 0.9) / charW, (p.height * 0.9) / 1.45);
    if (showLabels && fitFs > unit / 260) {
      const pos = placeLabel(
        labelField, p.x + p.width / 2, p.y + p.height / 2, text, fitFs, 'middle',
        { maxSteps: 0, bounds: { x: p.x, y: p.y, w: p.width, h: p.height } }
      );
      const t = svgEl('text', {
        x: pos.x, y: pos.y, 'text-anchor': 'middle', 'dominant-baseline': 'middle',
        fill: '#07101d', 'font-size': fitFs, 'font-weight': 700,
        'font-family': 'Segoe UI, sans-serif',
      });
      t.textContent = text;
      pieceLabels.push(t);
      const subText = `лист ${p.sheet}`;
      const subFs = fitFs * 0.62;
      if (p.height > fitFs * 3.3) {
        const subPos = placeLabel(
          labelField, pos.x, pos.y + fitFs * 1.15, subText, subFs, 'middle',
          { maxSteps: 0, bounds: { x: p.x, y: p.y, w: p.width, h: p.height } }
        );
        const sub = svgEl('text', {
          x: subPos.x, y: subPos.y, 'text-anchor': 'middle', 'dominant-baseline': 'middle',
          fill: 'rgba(7,16,29,0.65)', 'font-size': subFs,
          'font-family': 'Segoe UI, sans-serif',
        });
        sub.textContent = subText;
        pieceLabels.push(sub);
      }
    }
  }

  for (let i = 0; i < data.studs.length; i++) {
    const x = data.studs[i];
    svg.appendChild(
      svgEl('line', {
        x1: x, y1: 0, x2: x, y2: H,
        stroke: '#facc15', 'stroke-width': unit / 500,
        'stroke-dasharray': `${unit / 90} ${unit / 90}`, opacity: 0.9,
        'data-stud-line': i,
      })
    );
  }

  if (showFrame) {
    const g = unit / 200;
    const frame = svgEl('g', {});
    frame.appendChild(svgEl('rect', { x: 0, y: 0, width: W, height: data.guideWidth, fill: '#334155', opacity: 0.85 }));
    frame.appendChild(svgEl('rect', { x: 0, y: H - data.guideWidth, width: W, height: data.guideWidth, fill: '#334155', opacity: 0.85 }));
    frame.appendChild(svgEl('rect', { x: 0, y: 0, width: data.guideWidth, height: H, fill: '#334155', opacity: 0.85 }));
    frame.appendChild(svgEl('rect', { x: W - data.guideWidth, y: 0, width: data.guideWidth, height: H, fill: '#334155', opacity: 0.85 }));
    for (let i = 0; i < data.studs.length; i++) {
      frame.appendChild(
        svgEl('rect', {
          x: data.studs[i] - data.studWidth / 2, y: data.guideWidth,
          width: data.studWidth, height: H - 2 * data.guideWidth,
          fill: '#475569', opacity: 0.85, 'data-stud-band': i,
        })
      );
    }
    svg.appendChild(frame);
  }

  for (const el of pieceLabels) svg.appendChild(el);

  const dLen = pad * 0.42;
  if (showStudDims) {
    for (let i = 0; i < data.joints.length; i++) {
      const j = data.joints[i];
      svg.appendChild(
        svgEl('line', {
          x1: j, y1: 0, x2: j, y2: -dLen, stroke: '#3b4a63',
          'stroke-width': unit / 700, 'data-tick-index': i,
        })
      );
    }
    for (let i = 0; i < data.joints.length - 1; i++) {
      const a = data.joints[i];
      const b = data.joints[i + 1];
      const gap = b - a;
      const gapHitH = dLen * (coarsePointer() ? 2 : 1);
      svg.appendChild(
        withTitle(
          svgEl('rect', {
            x: a, y: -gapHitH, width: gap, height: gapHitH,
            class: 'gapHit', 'data-gap-hit': i,
          }),
          'Клик — изменить расстояние между профилями'
        )
      );
      const labelText = fmt(gap);
      const labelFs = Math.min(unit / 30, gap * 0.5);
      const labelPos = placeLabel(
        labelField, (a + b) / 2, -dLen * 0.62, labelText, labelFs, 'middle', { maxSteps: 2 }
      );
      const label = svgEl('text', {
        x: labelPos.x, y: labelPos.y, 'text-anchor': 'middle',
        fill: '#9fb3d1', 'font-size': labelFs,
        'font-family': 'Segoe UI, sans-serif', 'pointer-events': 'none',
        'data-gap-label': i,
      });
      label.textContent = labelText;
      svg.appendChild(label);
    }
  }

  const hitW = Math.max(data.studWidth, unit / (coarsePointer() ? 10 : 26));
  for (let i = 0; i < data.studs.length; i++) {
    svg.appendChild(
      withTitle(
        svgEl('rect', {
          x: data.studs[i] - hitW / 2, y: 0, width: hitW, height: H,
          class: 'studHit', 'data-stud-hit': i, 'data-stud-index': i,
        }),
        'Перетащить — переместить · двойной клик — задать позицию · правый клик — удалить'
      )
    );
  }

  currentJoints = data.joints.slice();
  currentStudWidth = data.studWidth;
  currentHitW = hitW;
  currentPrecision = data.precision || 1;

  drawAnnotations(svg, data, unit, pad, labelField);

  const top = svgEl('text', {
    x: W / 2, y: -pad * 0.72, 'text-anchor': 'middle',
    fill: '#8ba0bf', 'font-size': dimFs, 'font-family': 'Segoe UI, sans-serif',
  });
  top.textContent = topDimText;
  svg.appendChild(top);

  const left = svgEl('text', {
    x: -pad * 0.35, y: H / 2, 'text-anchor': 'middle',
    fill: '#8ba0bf', 'font-size': dimFs, 'font-family': 'Segoe UI, sans-serif',
    transform: `rotate(-90 ${-pad * 0.35} ${H / 2})`,
  });
  left.textContent = leftDimText;
  svg.appendChild(left);
}

function annLabel(svg, attrs, text) {
  const fs = attrs['font-size'];
  const t = svgEl('text', {
    'text-anchor': 'middle',
    'dominant-baseline': 'middle',
    'font-family': 'Segoe UI, sans-serif',
    'font-weight': 700,
    'pointer-events': 'none',
    fill: '#fbcfe8',
    stroke: '#07101d',
    'stroke-width': fs * 0.16,
    'paint-order': 'stroke',
    ...attrs,
  });
  t.textContent = text;
  svg.appendChild(t);
  return t;
}

function annLabelAt(svg, field, x, y, text, fs, anchor, attrs, opts) {
  const pos = placeLabel(
    field, x, y, text, fs, anchor || 'middle', opts || { maxSteps: 2 }
  );
  return annLabel(svg, {
    x: pos.x,
    y: pos.y,
    'text-anchor': anchor || 'middle',
    'font-size': fs,
    ...(attrs || {}),
  }, text);
}

function drawAnnotations(svg, data, unit, pad, field) {
  if (!$('showAnnotations').checked) {
    currentAnnHitW = 0;
    return;
  }
  const W = data.wallWidth;
  const H = data.wallHeight;
  const fs = unit / 34;
  const hitW = unit / (coarsePointer() ? 14 : 42);
  const lineW = unit / 460;
  const dash = `${unit / 70} ${unit / 110}`;
  const ext = pad * 0.12;
  const labelFs = fs * 0.85;
  currentAnnHitW = hitW;

  for (let i = 0; i < annotations.v.length; i++) {
    const mark = annotations.v[i];
    const x = mark.pos;
    if (!(x >= 0 && x <= W)) continue;
    svg.appendChild(
      withTitle(
        svgEl('line', {
          x1: x, y1: -ext, x2: x, y2: H + ext,
          stroke: ANN_COLOR, 'stroke-width': lineW,
          'stroke-dasharray': dash, 'data-ann-v-line': i,
        }),
        `Вертикальная пометка · от левого края ${fmt(x)} мм · от правого края ${fmt(W - x)} мм`
      )
    );
    annLabelAt(svg, field, x, fs * 1.4, `${fmt(x)}`, labelFs, 'middle', {
      'data-ann-v-top': i,
    });
    annLabelAt(svg, field, x, H - fs * 0.9, `${fmt(W - x)}`, labelFs, 'middle', {
      'data-ann-v-bottom': i,
    });
    if (mark.text) {
      annLabelAt(svg, field, x + fs * 0.55, H / 2, mark.text, labelFs, 'start', {
        fill: '#e6edf7', 'data-ann-v-text': i,
      }, { maxSteps: 3 });
    }
    svg.appendChild(
      withTitle(
        svgEl('rect', {
          x: x - hitW / 2, y: 0, width: hitW, height: H,
          class: 'annHit', 'data-ann-v-hit': i,
        }),
        'Перетащить · двойной клик — точная позиция · правый клик — подпись или удаление'
      )
    );
  }

  for (let i = 0; i < annotations.h.length; i++) {
    const mark = annotations.h[i];
    const y = mark.pos;
    if (!(y >= 0 && y <= H)) continue;
    svg.appendChild(
      withTitle(
        svgEl('line', {
          x1: -ext, y1: y, x2: W + ext, y2: y,
          stroke: ANN_COLOR, 'stroke-width': lineW,
          'stroke-dasharray': dash, 'data-ann-h-line': i,
        }),
        `Горизонтальная пометка · от верхнего края ${fmt(y)} мм · от нижнего края ${fmt(H - y)} мм`
      )
    );
    annLabelAt(svg, field, fs * 0.5, y, `${fmt(y)}`, labelFs, 'start', {
      'data-ann-h-left': i,
    });
    annLabelAt(svg, field, W - fs * 0.5, y, `${fmt(H - y)}`, labelFs, 'end', {
      'data-ann-h-right': i,
    });
    if (mark.text) {
      annLabelAt(svg, field, W / 2, y - fs * 0.6, mark.text, labelFs, 'middle', {
        fill: '#e6edf7', 'data-ann-h-text': i,
      }, { maxSteps: 3 });
    }
    svg.appendChild(
      withTitle(
        svgEl('rect', {
          x: 0, y: y - hitW / 2, width: W, height: hitW,
          class: 'annHit', 'data-ann-h-hit': i,
        }),
        'Перетащить · двойной клик — точная позиция · правый клик — подпись или удаление'
      )
    );
  }

  const pointR = unit / 150;
  for (let i = 0; i < annotations.p.length; i++) {
    const pt = annotations.p[i];
    if (!pt || !(pt.x >= 0 && pt.x <= W && pt.y >= 0 && pt.y <= H)) continue;
    const { x, y } = pt;
    const guides = [
      { x1: 0, y1: y, x2: x, y2: y },
      { x1: x, y1: y, x2: W, y2: y },
      { x1: x, y1: 0, x2: x, y2: y },
      { x1: x, y1: y, x2: x, y2: H },
    ];
    guides.forEach((g, k) => {
      svg.appendChild(
        svgEl('line', {
          ...g, stroke: ANN_COLOR, 'stroke-width': 1,
          'stroke-dasharray': '4 3', 'stroke-linecap': 'round',
          'vector-effect': 'non-scaling-stroke', opacity: 0.55,
          'pointer-events': 'none',
          'data-ann-p-guide': i, 'data-ann-p-guide-slot': k,
        })
      );
    });
    svg.appendChild(
      withTitle(
        svgEl('circle', {
          cx: x, cy: y, r: pointR, 'data-ann-p': i,
          fill: ANN_COLOR, stroke: '#07101d', 'stroke-width': pointR * 0.42,
        }),
        `Точка · от левого края ${fmt(x)} мм · от правого края ${fmt(W - x)} мм · от верхнего края ${fmt(y)} мм · от нижнего края ${fmt(H - y)} мм`
      )
    );
    annLabelAt(svg, field, x + fs * 0.85, y, `${fmt(x)}`, labelFs, 'start', {
      'data-ann-p-right': i,
    }, { maxSteps: 3 });
    annLabelAt(svg, field, x - fs * 0.85, y, `${fmt(W - x)}`, labelFs, 'end', {
      'data-ann-p-left': i,
    }, { maxSteps: 3 });
    const sideFs = labelFs * 0.92;
    annLabelAt(svg, field, x, y - fs * 0.95, `${fmt(y)}`, sideFs, 'middle', {
      'data-ann-p-top': i,
    }, { maxSteps: 3 });
    annLabelAt(svg, field, x, y + fs * 1.45, `${fmt(H - y)}`, sideFs, 'middle', {
      'data-ann-p-bottom': i,
    }, { maxSteps: 3 });
    if (pt.text) {
      annLabelAt(svg, field, x, y + fs * 2.9, pt.text, labelFs, 'middle', {
        fill: '#e6edf7', 'data-ann-p-text': i,
      }, { maxSteps: 3 });
    }
    svg.appendChild(
      withTitle(
        svgEl('circle', {
          cx: x, cy: y, r: hitW * 0.9,
          class: 'annHit', 'data-ann-p-hit': i,
        }),
        'Перетащить · двойной клик — точные координаты · правый клик — подпись или удаление'
      )
    );
  }
}

function renderCutList(data) {
  $('cutList').innerHTML = data.cutList
    .map(
      (c) =>
        `<div class="item"><span>${fmt(c.width)} × ${fmt(c.height)} мм</span><b>${c.count} шт</b></div>`
    )
    .join('');
}

function screwsPerRow(height, spacing) {
  return Math.max(2, Math.ceil(height / spacing - 1e-9));
}

function calcScrews(data, spacing, weight) {
  const step = isFinite(spacing) && spacing >= 20 ? spacing : 250;
  const eps = 0.51;
  let total = 0;
  let rows = 0;
  for (const piece of data.pieces) {
    const x0 = piece.x;
    const x1 = piece.x + piece.width;
    const perRow = screwsPerRow(piece.height, step);
    for (const joint of data.joints) {
      if (joint >= x0 - eps && joint <= x1 + eps) {
        total += perRow;
        rows += 1;
      }
    }
  }
  const mass = isFinite(weight) && weight > 0 ? (total * weight) / 1000 : 0;
  return { total, rows, spacing: step, mass };
}

function fmtMass(kg) {
  if (kg < 1) return `${Math.round(kg * 1000)} г`;
  return `${Math.round(kg * 100) / 100} кг`;
}

function renderScrews(data) {
  if (!data) return;
  const weight = Number($('screwWeight').value);
  const r = calcScrews(data, Number($('screwSpacing').value), weight);
  const items = [
    { val: `${r.total} шт`, lbl: 'Всего саморезов' },
    { val: `${r.rows}`, lbl: 'Рядов саморезов' },
    { val: `${fmt(r.spacing)} мм`, lbl: 'Шаг саморезов' },
  ];
  if (r.mass > 0) {
    items.push({ val: fmtMass(r.mass), lbl: 'Общий вес саморезов' });
  }
  $('screws').innerHTML = items
    .map((it) => `<div class="stat"><div class="val">${it.val}</div><div class="lbl">${it.lbl}</div></div>`)
    .join('');
  const weightNote = r.mass > 0
    ? `Вес: ${r.total} шт × ${fmt(weight)} г. `
    : 'Укажите вес одного самореза, чтобы увидеть общий вес. ';
  $('screwsHint').textContent =
    weightNote +
    'Учтены все вертикальные профили, к которым крепятся листы, включая края стены.';
}

function renderSheets(data) {
  const wrap = $('sheets');
  wrap.innerHTML = '';
  for (const s of data.sheets) {
    const card = document.createElement('div');
    card.className = 'sheetCard';
    const unit = Math.min(s.width, s.length);
    const margin = unit * 0.07;
    const svg = svgEl('svg', {
      viewBox: `${-margin} ${-margin} ${s.width + margin * 2} ${s.length + margin * 2}`,
    });
    const field = makeLabelField({
      x: -margin * 0.92, y: -margin * 0.92,
      w: s.width + margin * 1.84, h: s.length + margin * 1.84,
    });
    svg.appendChild(svgEl('rect', {
      x: -margin, y: -margin,
      width: s.width + margin * 2, height: s.length + margin * 2,
      fill: 'transparent',
    }));
    svg.appendChild(svgEl('rect', { x: 0, y: 0, width: s.width, height: s.length, fill: '#1b2740' }));
    const maxFs = unit / 11;
    const minInsideFs = unit / 32;
    const badgeR = unit / 38;
    for (let i = 0; i < s.placements.length; i++) {
      const p = s.placements[i];
      const color = PALETTE[(s.index - 1) % PALETTE.length];
      svg.appendChild(
        svgEl('rect', {
          x: p.x, y: p.y, width: p.w, height: p.h,
          fill: color, opacity: 0.9, stroke: '#07101d',
          'stroke-width': Math.min(s.width, s.length) / 300,
        })
      );

      const text = `${fmt(p.pieceW)}×${fmt(p.pieceH)}`;
      const charW = text.length * 0.62 + 0.36;
      const fitFs = Math.min(maxFs, (p.w * 0.84) / charW, (p.h * 0.72) / 1.45);
      const showDims = fitFs >= minInsideFs;
      if (showDims) {
        const pos = placeLabel(
          field, p.x + p.w / 2, p.y + p.h / 2, text, fitFs, 'middle',
          { maxSteps: 0, bounds: { x: p.x, y: p.y, w: p.w, h: p.h } }
        );
        const t = svgEl('text', {
          x: pos.x, y: pos.y, 'text-anchor': 'middle',
          'dominant-baseline': 'middle', fill: '#07101d', 'font-size': fitFs,
          'font-weight': 700, 'font-family': 'Segoe UI, sans-serif',
        });
        t.textContent = text;
        svg.appendChild(t);
      } else {
        const r = Math.min(badgeR, Math.max(Math.min(p.w, p.h) * 0.3, unit / 90));
        const bx = p.x + Math.min(r * 1.1, p.w / 2);
        const by = p.y + Math.min(r * 1.1, p.h / 2);
        svg.appendChild(
          svgEl('circle', {
            cx: bx, cy: by, r,
            fill: 'rgba(7,16,29,0.82)', stroke: 'rgba(230,237,247,0.45)',
            'stroke-width': unit / 900,
          })
        );
        const badgeText = svgEl('text', {
          x: bx, y: by, 'text-anchor': 'middle', 'dominant-baseline': 'middle',
          'font-family': 'Segoe UI, sans-serif', 'font-weight': 700,
          'font-size': r * 1.25, fill: '#e6edf7',
        });
        badgeText.textContent = String(i + 1);
        svg.appendChild(badgeText);
        field.addRect({ x: bx - r, y: by - r, w: r * 2, h: r * 2 });
      }
    }
    const markLabels = $('showAnnotations').checked ? drawSheetMarks(svg, s, field) : [];
    card.appendChild(svg);

    const cap = document.createElement('div');
    cap.className = 'sheetCap';
    cap.innerHTML = `<b>Лист ${s.index}</b> · деталей: ${s.placements.length}<br>отход ${s.wastePercent}%`;
    card.appendChild(cap);

    const pieces = document.createElement('div');
    pieces.className = 'sheetPieces';
    pieces.innerHTML = s.placements
      .map((p, i) => {
        const rotated = p.rotated ? ' · поворот' : '';
        return `<span><b>${i + 1}</b> ${fmt(p.pieceW)}×${fmt(p.pieceH)}${rotated}</span>`;
      })
      .join('');
    card.appendChild(pieces);

    if (markLabels.length) {
      const marks = document.createElement('div');
      marks.className = 'sheetMarks';
      marks.textContent = `Пометки: ${markLabels.join(', ')}`;
      card.appendChild(marks);
    }
    wrap.appendChild(card);
  }
}

function mapPiecePoint(p, lx, ly) {
  if (p.rotated) {
    return { x: p.x + (p.w - ly), y: p.y + lx };
  }
  return { x: p.x + lx, y: p.y + ly };
}

function sheetMarkTitle(base, mark) {
  return mark.text ? `${base}: ${mark.text}` : base;
}

function sheetLabel(group, field, x, y, text, fs, anchor, fill, bg, opts) {
  const pos = placeLabel(
    field, x, y, text, fs, anchor || 'middle', opts || { maxSteps: 2 }
  );
  if (bg) {
    const pad = fs * 0.18;
    group.appendChild(
      svgEl('rect', {
        x: pos.rect.x - pad, y: pos.rect.y - fs * 0.16,
        width: pos.rect.w + pad * 2, height: pos.rect.h + fs * 0.32,
        rx: fs * 0.24, fill: 'rgba(7,16,29,0.82)',
      })
    );
  }
  const t = svgEl('text', {
    x: pos.x, y: pos.y, 'text-anchor': anchor || 'middle',
    'dominant-baseline': 'middle',
    'font-family': 'Segoe UI, sans-serif', 'font-weight': 700,
    'font-size': fs, fill: fill || '#fbcfe8', stroke: '#07101d',
    'stroke-width': fs * 0.14, 'paint-order': 'stroke',
  });
  t.textContent = text;
  group.appendChild(t);
}

function segmentOffsetPoint(a, b, t, offset) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  return {
    x: a.x + dx * t + (-dy / len) * offset,
    y: a.y + dy * t + (dx / len) * offset,
  };
}

function sheetDimOnSegment(group, field, a, b, t, text, fs) {
  const point = segmentOffsetPoint(a, b, t, fs * 0.6);
  sheetLabel(group, field, point.x, point.y, text, fs, 'middle');
}

function sheetCaption(group, field, a, b, text, fs) {
  const point = segmentOffsetPoint(a, b, 0.25, -fs * 1.6);
  sheetLabel(group, field, point.x, point.y, text, fs, 'middle', '#e6edf7', true);
}

function lineEdgeDims(p, a, b) {
  const vertical = Math.abs(b.y - a.y) >= Math.abs(b.x - a.x);
  if (vertical) return { d1: a.x - p.x, d2: p.x + p.w - a.x };
  return { d1: a.y - p.y, d2: p.y + p.h - a.y };
}

function sheetPointGuides(group, p, c, color, width, dash) {
  const segments = [
    [{ x: p.x, y: c.y }, { x: c.x, y: c.y }],
    [{ x: c.x, y: c.y }, { x: p.x + p.w, y: c.y }],
    [{ x: c.x, y: p.y }, { x: c.x, y: c.y }],
    [{ x: c.x, y: c.y }, { x: c.x, y: p.y + p.h }],
  ];
  for (const [a, b] of segments) {
    group.appendChild(
      svgEl('line', {
        x1: a.x, y1: a.y, x2: b.x, y2: b.y,
        stroke: color, 'stroke-width': width, 'stroke-dasharray': dash,
        'stroke-linecap': 'round', 'vector-effect': 'non-scaling-stroke',
        opacity: 0.7,
      })
    );
  }
  return segments;
}

function drawSheetMarks(svg, sheet, field) {
  const eps = Math.max(0.5, (sheet.width + sheet.length) * 0.0001);
  const unit = Math.min(sheet.width, sheet.length);
  const lineW = 1.6;
  const dash = '5 3';
  const dotR = unit / 55;
  const group = svgEl('g', { 'pointer-events': 'none' });
  const labels = new Set();

  for (const p of sheet.placements) {
    const x0 = p.wallX;
    const x1 = p.wallX + p.pieceW;
    const y0 = p.wallY;
    const y1 = p.wallY + p.pieceH;
    const fs = Math.max(unit / 36, Math.min(unit / 20, Math.min(p.w, p.h) * 0.18));

    for (const mark of annotations.v) {
      if (mark.pos < x0 - eps || mark.pos > x1 + eps) continue;
      if (mark.text) labels.add(mark.text);
      const lx = Math.min(Math.max(mark.pos - x0, 0), p.pieceW);
      const a = mapPiecePoint(p, lx, 0);
      const b = mapPiecePoint(p, lx, p.pieceH);
      group.appendChild(
        withTitle(
          svgEl('line', {
            x1: a.x, y1: a.y, x2: b.x, y2: b.y,
            stroke: ANN_COLOR, 'stroke-width': lineW, 'stroke-dasharray': dash,
            'stroke-linecap': 'round', 'vector-effect': 'non-scaling-stroke',
          }),
          sheetMarkTitle('Вертикальная пометка', mark)
        )
      );
      const dims = lineEdgeDims(p, a, b);
      if (dims.d1 > eps && dims.d2 > eps) {
        sheetDimOnSegment(group, field, a, b, 0.2, fmt(dims.d1), fs);
        sheetDimOnSegment(group, field, a, b, 0.8, fmt(dims.d2), fs);
      }
      if (mark.text) sheetCaption(group, field, a, b, mark.text, fs);
    }

    for (const mark of annotations.h) {
      if (mark.pos < y0 - eps || mark.pos > y1 + eps) continue;
      if (mark.text) labels.add(mark.text);
      const ly = Math.min(Math.max(mark.pos - y0, 0), p.pieceH);
      const a = mapPiecePoint(p, 0, ly);
      const b = mapPiecePoint(p, p.pieceW, ly);
      group.appendChild(
        withTitle(
          svgEl('line', {
            x1: a.x, y1: a.y, x2: b.x, y2: b.y,
            stroke: ANN_COLOR, 'stroke-width': lineW, 'stroke-dasharray': dash,
            'stroke-linecap': 'round', 'vector-effect': 'non-scaling-stroke',
          }),
          sheetMarkTitle('Горизонтальная пометка', mark)
        )
      );
      const dims = lineEdgeDims(p, a, b);
      if (dims.d1 > eps && dims.d2 > eps) {
        sheetDimOnSegment(group, field, a, b, 0.2, fmt(dims.d1), fs);
        sheetDimOnSegment(group, field, a, b, 0.8, fmt(dims.d2), fs);
      }
      if (mark.text) sheetCaption(group, field, a, b, mark.text, fs);
    }

    for (const mark of annotations.p) {
      if (mark.x < x0 - eps || mark.x > x1 + eps) continue;
      if (mark.y < y0 - eps || mark.y > y1 + eps) continue;
      if (mark.text) labels.add(mark.text);
      const lx = Math.min(Math.max(mark.x - x0, 0), p.pieceW);
      const ly = Math.min(Math.max(mark.y - y0, 0), p.pieceH);
      const c = mapPiecePoint(p, lx, ly);
      const segments = sheetPointGuides(group, p, c, ANN_COLOR, 1, '4 3');
      const values = [c.x - p.x, p.x + p.w - c.x, c.y - p.y, p.y + p.h - c.y];
      segments.forEach(([a, b], idx) => {
        if (values[idx] <= eps) return;
        sheetDimOnSegment(group, field, a, b, 0.5, fmt(values[idx]), fs);
      });
      if (mark.text) {
        sheetLabel(group, field, c.x, c.y + fs * 2.5, mark.text, fs, 'middle', '#e6edf7', true);
      }
      group.appendChild(
        withTitle(
          svgEl('circle', {
            cx: c.x, cy: c.y, r: dotR,
            fill: ANN_COLOR, stroke: '#07101d', 'stroke-width': 1.2,
            'vector-effect': 'non-scaling-stroke',
          }),
          sheetMarkTitle('Точка', mark)
        )
      );
    }
  }
  svg.appendChild(group);
  return Array.from(labels);
}

function redrawAnnotations() {
  if (!lastResult) return;
  drawWall(lastResult);
  renderSheets(lastResult);
}

function renderWarnings(data) {
  const box = $('warnings');
  box.innerHTML = data.warnings
    .map((w) => `<div class="warn">⚠ ${w}</div>`)
    .join('');
}

function scrollToResultsOnMobile() {
  if (!window.matchMedia('(max-width: 900px)').matches) return;
  const el = $('summary');
  if (!el) return;
  requestAnimationFrame(() => {
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  await run({ history: true });
  scrollToResultsOnMobile();
});

$('sheetPresets').addEventListener('click', async (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  $('sheetWidth').value = btn.dataset.w;
  $('sheetLength').value = btn.dataset.l;
  await run({ history: true });
  scrollToResultsOnMobile();
});

$('clearHistory').addEventListener('click', () => {
  saveHistory([]);
  renderHistory();
});

$('showFrame').addEventListener('change', () => lastResult && drawWall(lastResult));
$('showLabels').addEventListener('change', () => lastResult && drawWall(lastResult));
$('showStudDims').addEventListener('change', () => lastResult && drawWall(lastResult));
$('showAnnotations').addEventListener('change', () => lastResult && redrawAnnotations());

for (const id of ['screwSpacing', 'screwWeight']) {
  $(id).addEventListener('input', () => {
    if (lastResult) renderScrews(lastResult);
  });
}

function setAnnMode(mode) {
  annMode = mode;
  const svg = $('wallSvg');
  svg.classList.toggle('placing', !!mode);
  $('annTools').querySelectorAll('button').forEach((btn) => {
    const add = btn.dataset.add;
    btn.classList.toggle('active', add === mode);
  });
}

$('annTools').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  const add = btn.dataset.add;
  if (add === 'clear') {
    if (!annotations.v.length && !annotations.h.length && !annotations.p.length) return;
    if (!window.confirm('Удалить все пометки на схеме?')) return;
    annotations = { v: [], h: [], p: [] };
    saveAnnotations();
    setAnnMode(null);
    if (lastResult) redrawAnnotations();
    return;
  }
  if (annMode !== add && !$('showAnnotations').checked) {
    $('showAnnotations').checked = true;
    if (lastResult) redrawAnnotations();
  }
  setAnnMode(annMode === add ? null : add);
});

window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (annMode) setAnnMode(null);
  if (!$('annMenu').hidden) closeAnnMenu();
});

$('precision').addEventListener('change', run);

function syncObjectiveUi() {
  const mode = $('objective').value;
  $('coeffRow').style.display = mode === 'pro' ? '' : 'none';
  const hints = {
    sheets: 'Минимум полных листов — меньше отходов, но кусков может быть больше.',
    pieces: 'Крупные куски — меньше стыков и работы по шпаклёвке, возможно больше листов.',
    pro: 'Задайте коэффициент: сколько дополнительных листов допустимо ради уменьшения числа кусков на один (0 — только экономия листов).',
  };
  $('objectiveHint').textContent = hints[mode] || '';
}

$('objective').addEventListener('change', () => {
  syncObjectiveUi();
  run();
});
$('coefficient').addEventListener('change', run);

function toWallPoint(evt) {
  const svg = $('wallSvg');
  const pt = svg.createSVGPoint();
  pt.x = evt.clientX;
  pt.y = evt.clientY;
  const loc = pt.matrixTransform(svg.getScreenCTM().inverse());
  return { x: loc.x, y: loc.y };
}

function toWallX(evt) {
  return toWallPoint(evt).x;
}

function studMinGap() {
  const W = lastResult ? lastResult.wallWidth : 3000;
  return Math.max(50, Math.min(120, W * 0.02));
}

function addStud(x) {
  if (!lastResult) return;
  const W = lastResult.wallWidth;
  const minGap = studMinGap();
  let nx = quantize(x, currentPrecision);
  nx = Math.min(Math.max(nx, minGap), W - minGap);
  const positions = lastResult.studs.slice();
  const tooClose = positions.some((p) => Math.abs(p - nx) < minGap);
  if (tooClose) {
    window.alert(`Слишком близко к существующей стойке (минимум ${Math.round(minGap)} мм).`);
    return;
  }
  positions.push(nx);
  positions.sort((a, b) => a - b);
  $('positions').value = positions.map((v) => Math.round(v * 10) / 10).join(', ');
  $('evenDistribute').checked = false;
  run();
}

function commitStudX(studIndex, x) {
  if (!lastResult || !lastResult.studs.length) return;
  const positions = lastResult.studs.slice();
  if (studIndex < 0 || studIndex >= positions.length) return;
  const left = studIndex === 0 ? 0 : positions[studIndex - 1];
  const right = studIndex === positions.length - 1 ? lastResult.wallWidth : positions[studIndex + 1];
  const margin = Math.min(120, (right - left) * 0.3);
  positions[studIndex] = quantize(Math.min(Math.max(x, left + margin), right - margin), currentPrecision);
  $('positions').value = positions.map((v) => Math.round(v)).join(', ');
  $('evenDistribute').checked = false;
  run();
}

function updateStudVisual(index, x) {
  const svg = $('wallSvg');
  const jointIndex = index + 1;
  const line = svg.querySelector(`[data-stud-line="${index}"]`);
  if (line) { line.setAttribute('x1', x); line.setAttribute('x2', x); }
  const band = svg.querySelector(`[data-stud-band="${index}"]`);
  if (band) band.setAttribute('x', x - currentStudWidth / 2);
  const hit = svg.querySelector(`[data-stud-hit="${index}"]`);
  if (hit) hit.setAttribute('x', x - currentHitW / 2);
  const tick = svg.querySelector(`[data-tick-index="${jointIndex}"]`);
  if (tick) { tick.setAttribute('x1', x); tick.setAttribute('x2', x); }
  updateGapLabel(index);
  updateGapLabel(index + 1);
}

function updateGapLabel(gapIndex) {
  if (!dragging || !dragging.joints) return;
  const joints = dragging.joints;
  if (gapIndex < 0 || gapIndex >= joints.length - 1) return;
  const a = joints[gapIndex];
  const b = joints[gapIndex + 1];
  const svg = $('wallSvg');
  const label = svg.querySelector(`[data-gap-label="${gapIndex}"]`);
  if (label) {
    label.setAttribute('x', (a + b) / 2);
    label.textContent = fmt(b - a);
  }
  const hit = svg.querySelector(`[data-gap-hit="${gapIndex}"]`);
  if (hit) {
    hit.setAttribute('x', a);
    hit.setAttribute('width', b - a);
  }
}

function placeAnnotation(axis, point) {
  if (!lastResult) return;
  const W = lastResult.wallWidth;
  const H = lastResult.wallHeight;
  if (point.x < 0 || point.x > W || point.y < 0 || point.y > H) return;
  if (axis === 'p') {
    annotations.p.push({
      x: Math.min(Math.max(quantize(point.x, currentPrecision), 0), W),
      y: Math.min(Math.max(quantize(point.y, currentPrecision), 0), H),
      text: '',
    });
  } else {
    const limit = axis === 'v' ? W : H;
    const value = Math.min(Math.max(quantize(point[axis === 'v' ? 'x' : 'y'], currentPrecision), 0), limit);
    annotations[axis].push({ pos: value, text: '' });
    annotations[axis].sort((a, b) => a.pos - b.pos);
  }
  saveAnnotations();
  lastAnnPlace = performance.now();
  setAnnMode(null);
  redrawAnnotations();
}

function updateAnnVisual() {
  if (!annDrag || !lastResult) return;
  const svg = $('wallSvg');
  const val = annDrag.value;
  const W = lastResult.wallWidth;
  const H = lastResult.wallHeight;
  const fs = Math.min(W, H) / 34;
  const i = annDrag.index;
  if (annDrag.axis === 'p') {
    const px = annDrag.x;
    const py = annDrag.y;
    const circle = svg.querySelector(`[data-ann-p="${i}"]`);
    if (circle) { circle.setAttribute('cx', px); circle.setAttribute('cy', py); }
    const hit = svg.querySelector(`[data-ann-p-hit="${i}"]`);
    if (hit) { hit.setAttribute('cx', px); hit.setAttribute('cy', py); }
    const right = svg.querySelector(`[data-ann-p-right="${i}"]`);
    if (right) {
      right.setAttribute('x', px + fs * 0.85);
      right.setAttribute('y', py);
      right.textContent = fmt(px);
    }
    const left = svg.querySelector(`[data-ann-p-left="${i}"]`);
    if (left) {
      left.setAttribute('x', px - fs * 0.85);
      left.setAttribute('y', py);
      left.textContent = fmt(W - px);
    }
    const top = svg.querySelector(`[data-ann-p-top="${i}"]`);
    if (top) {
      top.setAttribute('x', px);
      top.setAttribute('y', py - fs * 0.95);
      top.textContent = fmt(py);
    }
    const bottom = svg.querySelector(`[data-ann-p-bottom="${i}"]`);
    if (bottom) {
      bottom.setAttribute('x', px);
      bottom.setAttribute('y', py + fs * 1.45);
      bottom.textContent = fmt(H - py);
    }
    const text = svg.querySelector(`[data-ann-p-text="${i}"]`);
    if (text) {
      text.setAttribute('x', px);
      text.setAttribute('y', py + fs * 2.9);
    }
    const guideGeom = [
      [0, py, px, py],
      [px, py, W, py],
      [px, 0, px, py],
      [px, py, px, H],
    ];
    svg.querySelectorAll(`[data-ann-p-guide="${i}"]`).forEach((line) => {
      const g = guideGeom[Number(line.dataset.annPGuideSlot)];
      if (!g) return;
      line.setAttribute('x1', g[0]);
      line.setAttribute('y1', g[1]);
      line.setAttribute('x2', g[2]);
      line.setAttribute('y2', g[3]);
    });
    return;
  }
  if (annDrag.axis === 'v') {
    const line = svg.querySelector(`[data-ann-v-line="${i}"]`);
    if (line) { line.setAttribute('x1', val); line.setAttribute('x2', val); }
    const top = svg.querySelector(`[data-ann-v-top="${i}"]`);
    if (top) { top.setAttribute('x', val); top.textContent = fmt(val); }
    const bottom = svg.querySelector(`[data-ann-v-bottom="${i}"]`);
    if (bottom) { bottom.setAttribute('x', val); bottom.textContent = fmt(W - val); }
    const hit = svg.querySelector(`[data-ann-v-hit="${i}"]`);
    if (hit) hit.setAttribute('x', val - currentAnnHitW / 2);
    const text = svg.querySelector(`[data-ann-v-text="${i}"]`);
    if (text) text.setAttribute('x', val + fs * 0.55);
  } else {
    const line = svg.querySelector(`[data-ann-h-line="${i}"]`);
    if (line) { line.setAttribute('y1', val); line.setAttribute('y2', val); }
    const left = svg.querySelector(`[data-ann-h-left="${i}"]`);
    if (left) { left.setAttribute('y', val); left.textContent = fmt(val); }
    const right = svg.querySelector(`[data-ann-h-right="${i}"]`);
    if (right) { right.setAttribute('y', val); right.textContent = fmt(H - val); }
    const hit = svg.querySelector(`[data-ann-h-hit="${i}"]`);
    if (hit) hit.setAttribute('y', val - currentAnnHitW / 2);
    const text = svg.querySelector(`[data-ann-h-text="${i}"]`);
    if (text) text.setAttribute('y', val - fs * 0.6);
  }
}

function hitTargetAt(node) {
  const el = node && node.closest ? node : null;
  if (!el) return { kind: 'empty' };
  const annP = el.closest('[data-ann-p-hit]');
  if (annP) return { kind: 'p', index: Number(annP.dataset.annPHit) };
  const annV = el.closest('[data-ann-v-hit]');
  if (annV) return { kind: 'v', index: Number(annV.dataset.annVHit) };
  const annH = el.closest('[data-ann-h-hit]');
  if (annH) return { kind: 'h', index: Number(annH.dataset.annHHit) };
  const gap = el.closest('[data-gap-hit]');
  if (gap) return { kind: 'gap', index: Number(gap.dataset.gapHit) };
  const stud = el.closest('[data-stud-index]');
  if (stud) return { kind: 'stud', index: Number(stud.dataset.studIndex) };
  return { kind: 'empty' };
}

function startDrag(target) {
  if (!lastResult || !target) return false;
  if (target.kind === 'p') {
    const pt = annotations.p[target.index];
    if (!pt) return false;
    annDrag = {
      axis: 'p', index: target.index, x: pt.x, y: pt.y,
      startX: pt.x, startY: pt.y, moved: false,
    };
    $('wallSvg').classList.add('dragging');
    return true;
  }
  if (target.kind === 'v' || target.kind === 'h') {
    const mark = annotations[target.kind][target.index];
    if (!mark) return false;
    annDrag = { axis: target.kind, index: target.index, value: mark.pos, start: mark.pos, moved: false };
    $('wallSvg').classList.add(target.kind === 'v' ? 'dragging' : 'dragging-h');
    return true;
  }
  if (target.kind === 'stud') {
    if (!currentJoints || !currentJoints[target.index + 1]) return false;
    const x = currentJoints[target.index + 1];
    dragging = { index: target.index, startX: x, x, joints: currentJoints.slice(), moved: false };
    $('wallSvg').classList.add('dragging');
    return true;
  }
  return false;
}

function onPointerDown(evt) {
  if (evt.pointerType === 'mouse' && evt.button !== 0) return;
  closeAnnMenu();
  const target = hitTargetAt(evt.target);
  if (annMode) {
    if (evt.pointerType === 'mouse') evt.preventDefault();
    placeAnnotation(annMode, toWallPoint(evt));
    suppressClickUntil = performance.now() + 400;
    return;
  }
  if (evt.pointerType === 'mouse') {
    if (startDrag(target)) evt.preventDefault();
    return;
  }
  touchState = {
    id: evt.pointerId, x: evt.clientX, y: evt.clientY,
    target, moved: false, consumed: false, timer: 0,
  };
  if (target.kind !== 'empty' && target.kind !== 'gap') {
    const st = touchState;
    st.timer = setTimeout(() => {
      if (!touchState || touchState !== st || st.moved) return;
      st.consumed = true;
      armClickSwallow(900);
      openAnnMenu(st.x, st.y, st.target.kind, st.target.index);
      if (navigator.vibrate) navigator.vibrate(12);
    }, 550);
  }
  try { wallSvg.setPointerCapture(evt.pointerId); } catch (e) {}
}

function moveDrag(evt) {
  if (annDrag) {
    const p = toWallPoint(evt);
    const axis = annDrag.axis;
    const W = lastResult.wallWidth;
    const H = lastResult.wallHeight;
    if (axis === 'p') {
      annDrag.x = Math.min(Math.max(quantize(p.x, currentPrecision), 0), W);
      annDrag.y = Math.min(Math.max(quantize(p.y, currentPrecision), 0), H);
      annDrag.moved = Math.abs(annDrag.x - annDrag.startX) > 0.01
        || Math.abs(annDrag.y - annDrag.startY) > 0.01;
    } else {
      const limit = axis === 'v' ? W : H;
      const raw = axis === 'v' ? p.x : p.y;
      annDrag.value = Math.min(Math.max(quantize(raw, currentPrecision), 0), limit);
      annDrag.moved = Math.abs(annDrag.value - annDrag.start) > 0.01;
    }
    updateAnnVisual();
    return;
  }
  if (!dragging) return;
  const index = dragging.index;
  const left = currentJoints[index];
  const right = currentJoints[index + 2];
  const margin = Math.min(120, (right - left) * 0.3);
  let x = toWallX(evt);
  x = quantize(Math.min(Math.max(x, left + margin), right - margin), currentPrecision);
  dragging.x = x;
  dragging.moved = true;
  dragging.joints[index + 1] = x;
  updateStudVisual(index, x);
}

function endDrag() {
  if (annDrag) {
    const drag = annDrag;
    annDrag = null;
    $('wallSvg').classList.remove('dragging', 'dragging-h');
    if (drag.moved) {
      if (drag.axis === 'p') {
        annotations.p[drag.index].x = drag.x;
        annotations.p[drag.index].y = drag.y;
      } else {
        annotations[drag.axis][drag.index].pos = drag.value;
      }
      saveAnnotations();
    }
    if (lastResult) redrawAnnotations();
    return;
  }
  if (!dragging) return;
  const { index, x, startX, moved } = dragging;
  dragging = null;
  $('wallSvg').classList.remove('dragging');
  if (moved && Math.abs(x - startX) > 0.5) commitStudX(index, x);
  else drawWall(lastResult);
}

function onPointerMove(evt) {
  if (touchState && evt.pointerId === touchState.id) {
    const st = touchState;
    if (!st.moved) {
      if (Math.hypot(evt.clientX - st.x, evt.clientY - st.y) <= 6) return;
      st.moved = true;
      clearTimeout(st.timer);
      if (!st.consumed) startDrag(st.target);
      else return;
    }
    moveDrag(evt);
    return;
  }
  if (evt.pointerType !== 'mouse') return;
  moveDrag(evt);
}

function onPointerUp(evt) {
  if (touchState && evt.pointerId === touchState.id) {
    const st = touchState;
    clearTimeout(st.timer);
    touchState = null;
    if (st.moved) {
      endDrag();
      return;
    }
    if (st.consumed) {
      armClickSwallow(600);
      return;
    }
    handleTap(st, evt);
    return;
  }
  if (evt.pointerType === 'mouse') endDrag();
}

function onPointerCancel(evt) {
  if (touchState && evt.pointerId === touchState.id) {
    clearTimeout(touchState.timer);
    touchState = null;
  }
  endDrag();
}

function handleTap(st, evt) {
  const t = st.target;
  const now = performance.now();
  if (t.kind === 'p' || t.kind === 'v' || t.kind === 'h' || t.kind === 'stud') {
    if (
      t.kind === 'stud' && lastTap && now - lastTap.time < 380 &&
      lastTap.kind === 'stud' && lastTap.index === t.index
    ) {
      lastTap = null;
      closeAnnMenu();
      promptStudPosition(t.index);
      return;
    }
    lastTap = { time: now, kind: t.kind, index: t.index };
    armClickSwallow(600);
    openAnnMenu(evt.clientX, evt.clientY, t.kind, t.index);
    return;
  }
  if (t.kind === 'gap') return;
  if (
    lastTap && lastTap.kind === 'empty' && now - lastTap.time < 380 &&
    Math.hypot(evt.clientX - lastTap.x, evt.clientY - lastTap.y) < 40
  ) {
    lastTap = null;
    suppressClickUntil = now + 500;
    if (!lastResult) return;
    const p = toWallPoint(evt);
    if (p.y < 0 || p.y > lastResult.wallHeight) return;
    if (p.x <= 0 || p.x >= lastResult.wallWidth) return;
    addStud(p.x);
    return;
  }
  lastTap = { time: now, kind: 'empty', x: evt.clientX, y: evt.clientY };
}

function onDblClick(evt) {
  if (!lastResult) return;
  if (performance.now() < suppressClickUntil) return;
  if (performance.now() - lastAnnPlace < 500) return;

  const target = hitTargetAt(evt.target);
  if (target.kind === 'p') {
    promptPointPosition(target.index);
    return;
  }
  if (target.kind === 'v' || target.kind === 'h') {
    promptMarkPosition(target.kind, target.index);
    return;
  }
  if (target.kind === 'stud') {
    promptStudPosition(target.index);
    return;
  }
  const p = toWallPoint(evt);
  if (p.y < 0 || p.y > lastResult.wallHeight) return;
  if (p.x <= 0 || p.x >= lastResult.wallWidth) return;
  addStud(p.x);
}

function onClick(evt) {
  if (annMode) return;
  if (performance.now() < suppressClickUntil) return;
  const hit = evt.target.closest('[data-gap-hit]');
  if (!hit || !lastResult || !currentJoints) return;
  const gapIndex = Number(hit.dataset.gapHit);
  const a = currentJoints[gapIndex];
  const b = currentJoints[gapIndex + 1];
  const current = Math.round(b - a);
  const answer = window.prompt('Новое расстояние между профилями, мм:', current);
  if (answer === null) return;
  const value = Number(answer);
  if (!isFinite(value) || value <= 0) return;
  const isRightStud = gapIndex + 1 <= currentJoints.length - 2;
  if (isRightStud) {
    commitStudX(gapIndex, a + value);
  } else if (gapIndex - 1 >= 0) {
    commitStudX(gapIndex - 1, lastResult.wallWidth - value);
  }
}

function deleteStud(index) {
  if (!lastResult || !lastResult.studs.length) return;
  const positions = lastResult.studs.slice();
  if (index < 0 || index >= positions.length) return;
  const x = Math.round(positions[index]);
  if (!window.confirm(`Удалить стойку на позиции ${x} мм?`)) return;
  positions.splice(index, 1);
  $('positions').value = positions.map((v) => Math.round(v)).join(', ');
  $('evenDistribute').checked = false;
  run();
}

function onContextMenu(evt) {
  if (!lastResult) return;
  const target = hitTargetAt(evt.target);
  if (target.kind === 'p' || target.kind === 'v' || target.kind === 'h' || target.kind === 'stud') {
    evt.preventDefault();
    openAnnMenu(evt.clientX, evt.clientY, target.kind, target.index);
  }
}

const wallSvg = $('wallSvg');
wallSvg.addEventListener('pointerdown', onPointerDown);
wallSvg.addEventListener('dblclick', onDblClick);
wallSvg.addEventListener('click', onClick);
wallSvg.addEventListener('contextmenu', onContextMenu);
window.addEventListener('pointermove', onPointerMove);
window.addEventListener('pointerup', onPointerUp);
window.addEventListener('pointercancel', onPointerCancel);

applyForm(loadLast());
renderHistory();
syncObjectiveUi();
run();
