'use strict';

const NS = 'http://www.w3.org/2000/svg';
const PALETTE = [
  '#38bdf8', '#a78bfa', '#34d399', '#fbbf24', '#f472b6', '#60a5fa',
  '#4ade80', '#fb923c', '#c084fc', '#22d3ee', '#f87171', '#a3e635',
];

const $ = (id) => document.getElementById(id);
let lastResult = null;

function svgEl(tag, attrs) {
  const el = document.createElementNS(NS, tag);
  for (const key in attrs) el.setAttribute(key, attrs[key]);
  return el;
}

function fmt(n) {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10);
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
    positions,
  };
}

async function run() {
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
  render(data);
}

function render(data) {
  renderSummary(data);
  renderLegend(data);
  drawWall(data);
  renderCutList(data);
  renderSheets(data);
  renderWarnings(data);
}

function renderSummary(data) {
  const s = data.summary;
  const stats = [
    { val: s.sheetCount + ' шт', lbl: 'Целых листов гипсокартона' },
    { val: fmt(data.wallWidth) + '×' + fmt(data.wallHeight), lbl: 'Размер стены, мм' },
    { val: s.pieceCount + ' шт', lbl: 'Заготовок (кусков)' },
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

  const unit = Math.min(W, H);
  const showLabels = $('showLabels').checked;
  const showFrame = $('showFrame').checked;
  const showStudDims = $('showStudDims').checked;
  const fs = unit / 34;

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
    if (showLabels && p.width > W * 0.09 && p.height > H * 0.09) {
      const cx = p.x + p.width / 2;
      const cy = p.y + p.height / 2;
      const t = svgEl('text', {
        x: cx, y: cy, 'text-anchor': 'middle', 'dominant-baseline': 'middle',
        fill: '#07101d', 'font-size': fs, 'font-weight': 700,
        'font-family': 'Segoe UI, sans-serif',
      });
      t.textContent = `${fmt(p.width)}×${fmt(p.height)}`;
      svg.appendChild(t);
      const sub = svgEl('text', {
        x: cx, y: cy + fs * 1.2, 'text-anchor': 'middle', 'dominant-baseline': 'middle',
        fill: 'rgba(7,16,29,0.65)', 'font-size': fs * 0.62,
        'font-family': 'Segoe UI, sans-serif',
      });
      sub.textContent = `лист ${p.sheet}`;
      svg.appendChild(sub);
    }
  }

  for (const x of data.studs) {
    svg.appendChild(
      svgEl('line', {
        x1: x, y1: 0, x2: x, y2: H,
        stroke: '#facc15', 'stroke-width': unit / 500,
        'stroke-dasharray': `${unit / 90} ${unit / 90}`, opacity: 0.9,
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
    for (const x of data.studs) {
      frame.appendChild(
        svgEl('rect', {
          x: x - data.studWidth / 2, y: data.guideWidth,
          width: data.studWidth, height: H - 2 * data.guideWidth,
          fill: '#475569', opacity: 0.85,
        })
      );
    }
    svg.appendChild(frame);
  }

  if (showStudDims) {
    const dLen = pad * 0.42;
    for (const j of data.joints) {
      svg.appendChild(
        svgEl('line', { x1: j, y1: 0, x2: j, y2: -dLen, stroke: '#3b4a63', 'stroke-width': unit / 700 })
      );
    }
    for (let i = 0; i < data.joints.length - 1; i++) {
      const a = data.joints[i];
      const b = data.joints[i + 1];
      const gap = b - a;
      const label = svgEl('text', {
        x: (a + b) / 2, y: -dLen * 0.62, 'text-anchor': 'middle',
        fill: '#9fb3d1', 'font-size': Math.min(unit / 30, gap * 0.5),
        'font-family': 'Segoe UI, sans-serif',
      });
      label.textContent = fmt(gap);
      svg.appendChild(label);
    }
  }

  const dimFs = unit / 24;
  const top = svgEl('text', {
    x: W / 2, y: -pad * 0.9, 'text-anchor': 'middle',
    fill: '#8ba0bf', 'font-size': dimFs, 'font-family': 'Segoe UI, sans-serif',
  });
  top.textContent = `${fmt(W)} мм`;
  svg.appendChild(top);

  const left = svgEl('text', {
    x: -pad * 0.35, y: H / 2, 'text-anchor': 'middle',
    fill: '#8ba0bf', 'font-size': dimFs, 'font-family': 'Segoe UI, sans-serif',
    transform: `rotate(-90 ${-pad * 0.35} ${H / 2})`,
  });
  left.textContent = `${fmt(H)} мм`;
  svg.appendChild(left);
}

function renderCutList(data) {
  $('cutList').innerHTML = data.cutList
    .map(
      (c) =>
        `<div class="item"><span>${fmt(c.width)} × ${fmt(c.height)} мм</span><b>${c.count} шт</b></div>`
    )
    .join('');
}

function renderSheets(data) {
  const wrap = $('sheets');
  wrap.innerHTML = '';
  for (const s of data.sheets) {
    const card = document.createElement('div');
    card.className = 'sheetCard';

    const svg = svgEl('svg', { viewBox: `0 0 ${s.width} ${s.length}` });
    svg.appendChild(svgEl('rect', { x: 0, y: 0, width: s.width, height: s.length, fill: '#1b2740' }));
    for (const p of s.placements) {
      const color = PALETTE[(s.index - 1) % PALETTE.length];
      svg.appendChild(
        svgEl('rect', {
          x: p.x, y: p.y, width: p.w, height: p.h,
          fill: color, opacity: 0.9, stroke: '#07101d',
          'stroke-width': Math.min(s.width, s.length) / 300,
        })
      );
      const fs = Math.min(s.width, s.length) / 11;
      if (p.w > s.width * 0.3 && p.h > s.length * 0.08) {
        const t = svgEl('text', {
          x: p.x + p.w / 2, y: p.y + p.h / 2, 'text-anchor': 'middle',
          'dominant-baseline': 'middle', fill: '#07101d', 'font-size': fs,
          'font-weight': 700, 'font-family': 'Segoe UI, sans-serif',
        });
        t.textContent = `${fmt(p.pieceW)}×${fmt(p.pieceH)}`;
        svg.appendChild(t);
      }
    }
    card.appendChild(svg);

    const cap = document.createElement('div');
    cap.className = 'sheetCap';
    cap.innerHTML = `<b>Лист ${s.index}</b> · деталей: ${s.placements.length}<br>отход ${s.wastePercent}%`;
    card.appendChild(cap);
    wrap.appendChild(card);
  }
}

function renderWarnings(data) {
  const box = $('warnings');
  box.innerHTML = data.warnings
    .map((w) => `<div class="warn">⚠ ${w}</div>`)
    .join('');
}

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  run();
});

$('sheetPresets').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  $('sheetWidth').value = btn.dataset.w;
  $('sheetLength').value = btn.dataset.l;
  run();
});

$('showFrame').addEventListener('change', () => lastResult && drawWall(lastResult));
$('showLabels').addEventListener('change', () => lastResult && drawWall(lastResult));
$('showStudDims').addEventListener('change', () => lastResult && drawWall(lastResult));

run();
