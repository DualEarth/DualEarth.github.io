/* Copyright © 2026 Jonathan Frame and project contributors */
/* global runoffResults */
"use strict";

const { widths, rates, minutes } = runoffResults;
const predictor = document.getElementById("predictor");
const rate = document.getElementById("rate");
const plots = document.getElementById("plots");
const tabs = document.querySelectorAll("[data-view]");
const experiments = {
  blobs: ["Fully synthetic", "500 generated basins"],
  calendar: ["Semi-synthetic", "2,500 mapped basins"]
};
const descriptions = {
  U: "UΔ measures how much spatial averaging reduces the area-weighted sum of squared hourly rain depths. A value of 0.2 means a 20% reduction.",
  r: "Divide grid width by the square root of effective storm area. At a fixed grid width, larger ratios indicate smaller storms.",
  b: "Divide grid width by the square root of basin area. At a fixed grid width, larger ratios indicate smaller basins.",
  X: "X combines the rain structure lost to averaging with peak intensity, storm area relative to basin area and basin response time. It increases with more intense rain and a faster basin response.",
  intensity: "We group pairs by the loss predicted from rainfall structure, relative storm and basin sizes, response time and intensity.",
  shape: "We group pairs by predicted loss after adding interactions between size and intensity, storm elongation and perimeter.",
  terrain: "We group pairs by predicted loss after adding slope and contour curvature to the model with storm shape.",
  t: "Divide the averaging interval by the time needed for the basin to reach equilibrium. A larger ratio at a fixed interval means the basin responds sooner.",
  adjust_peak: "We multiply the interval relative to response time by the peak rain rate relative to 50 mm/h raised to the power 0.4. The ratio increases with intensity."
};
const tiers = ["Low", "Middle", "High"];
const colors = ["#00776d", "#2555ab", "#b84615"];
const patterns = ["none", "6 3", "8 3 2 3"];
const rainColors = ["#362582", "#185cb2", "#00849a", "#007344", "#a37804", "#d25714", "#972147"];
const panels = ["A", "B", "C", "D"];
const count = n => n.toLocaleString("en-US");
const total = group => count(group.counts.reduce((a, b) => a + b));
const pooled = () => rate.selectedIndex === rates.length;
const temporal = () => ["t", "adjust_peak"].includes(predictor.value);
const reference = () => temporal() ? "60 minutes on the original grid" : "4 pixels at 2 minutes";
const defaults = { A: 12, B: 12, C: 7, D: 5 };
let selected = { ...defaults };
let view = ["#camels", "#camels-methods"].includes(location.hash) ? "camels" : "both";

// Identical scales across experiments and predictors for each panel and rate.
function axes(id) {
  const spatial = {
    x: widths, xLabel: "Block width (native pixels)", ticks: [1, 2, 4, 6, 8, 10, 11],
    range: [.85, 11.15], unit: " pixels"
  };
  if (id === "A") return {
    ...spatial, title: "Hydrograph agreement", yLabel: "Median NSE", guide: .9,
    limits: [-.24, 1.06], marks: [-.2, 0, .2, .4, .6, .8, 1]
  };
  if (id === "B") return {
    ...spatial, title: "Pairs reaching NSE ≥ 0.90", yLabel: "Share of pairs",
    limits: [-.035, 1.035], marks: [0, .2, .4, .6, .8, 1]
  };
  if (id === "C") {
    const min = [.958, .952, .946, .936, .926, .916, .896, .962][rate.selectedIndex];
    const step = min >= .94 ? .01 : .02;
    const label = pooled() ? "all rates" : rates[rate.selectedIndex] + "×";
    return {
      title: "Time averaging at " + label, yLabel: "Median NSE",
      x: minutes, xLabel: "Averaging interval (minutes)", ticks: [2, 10, 20, 30, 45, 60],
      range: [.6, 61.5], unit: " min", limits: [min, 1 + (1 - min) * .05],
      marks: Array.from({ length: Math.floor((1 - min) / step) + 1 }, (_, i) => 1 - step * i)
    };
  }
  return {
    title: "Hourly loss by intensity", yLabel: "Loss relative to 1×", guide: 1,
    x: rates, xLabel: "Rain rate multiplier", ticks: [1, 1.25, 1.5, 1.75, 2, 2.5],
    range: [.95, 2.55], unit: "×", limits: [.9, 3.05], marks: [1, 1.5, 2, 2.5, 3]
  };
}

function curves(kind, id) {
  const data = runoffResults[kind];
  if (id === "C" && pooled()) {
    return data.pooled.map((values, i) => ({
      label: rates[i] + "×", color: rainColors[i], dash: "none", shape: i, values
    }));
  }
  return data[predictor.value].series.map((series, i) => ({
    label: tiers[i], color: colors[i], dash: patterns[i], shape: i,
    values: id === "C" ? series.C[rate.selectedIndex] : series[id].map(row => row[0]),
    bounds: id === "C" ? null : series[id]
  }));
}

function symbol(line, x, y) {
  const shape = [
    '<circle r="3.2"/>', '<rect x="-3" y="-3" width="6" height="6"/>',
    '<path d="M0 -4L4 3H-4Z"/>', '<path d="M0 4L4 -3H-4Z"/>',
    '<path d="M0 -4L3.6 0L0 4L-3.6 0Z"/>',
    '<path d="M-1.4 -4H1.4V-1.4H4V1.4H1.4V4H-1.4V1.4H-4V-1.4H-1.4Z"/>',
    '<path d="M-4 0L-2 -3.5H2L4 0L2 3.5H-2Z"/>'
  ][line.shape];
  return `<g transform="translate(${x} ${y})" fill="${line.color}" stroke="white" stroke-width=".7">${shape}</g>`;
}

function swatch(line, w = 30) {
  return `<svg width="${w}" height="12" aria-hidden="true">
    <path d="M0 6H${w}" stroke="${line.color}" stroke-width="2" stroke-dasharray="${line.dash}"/>
    ${symbol(line, w/2, 6)}</svg>`;
}

function label(x, y, value, size = 12, anchor = "middle", color = "#444", weight = 400) {
  return `<text x="${x}" y="${y}" font-size="${size}" text-anchor="${anchor}" fill="${color}" font-weight="${weight}">${value}</text>`;
}

function geometry(axis, width) {
  const height = Math.round(Math.min(326, Math.max(206, width * .69)));
  const left = 52, right = width - 12, bottom = height - 45, top = 13;
  const scale = ([a, b], low, high) => n => +(low + (high - low) * (n - a) / (b - a)).toFixed(2);
  return { left, right, bottom, top, height,
    x: scale(axis.range, left, right), y: scale(axis.limits, bottom, top) };
}

function draw(kind, id, width, interactive) {
  const a = axes(id);
  const { left, right, top, bottom, height, x, y } = geometry(a, width);
  const lines = curves(kind, id);
  const mid = (left + right) / 2;
  const tickSize = width < 310 ? 11 : 12;
  let content = `<g font-family="Arial, sans-serif">
    <g transform="translate(12 ${(top + bottom) / 2}) rotate(-90)">${label(0, 0, a.yLabel)}</g>
    ${label(mid, height - 7, a.xLabel)}`;
  for (const m of a.marks) {
    const tick = id === "B" ? Math.round(m * 100) + "%" : id === "C" ? m.toFixed(2) : m;
    content += `<path d="M${left} ${y(m)}H${right}" stroke="#d9e0e7"/>`;
    content += label(left - 6, y(m) + 4, tick, tickSize, "end");
  }
  content += `<path d="M${left} ${top}V${bottom}H${right}" fill="none" stroke="#95a7b6"/>`;
  for (const t of a.ticks) {
    content += `<path d="M${x(t)} ${bottom}v4" stroke="#95a7b6"/>`;
    content += label(x(t), bottom + 18, t, tickSize);
  }
  if (a.guide) {
    content += `<path d="M${left} ${y(a.guide)}H${right}" stroke="#555" stroke-dasharray="4 3"/>`;
  }
  const points = values => values.map((v, i) => x(a.x[i]) + "," + y(v));
  for (const line of lines) {
    if (!line.bounds) continue;
    const lo = points(line.bounds.map(row => row[1]));
    const hi = points(line.bounds.map(row => row[2])).reverse();
    content += `<polygon points="${lo.concat(hi).join(" ")}" fill="${line.color}" opacity=".14"/>`;
  }
  for (const line of lines) {
    content += `<polyline points="${points(line.values).join(" ")}" fill="none" stroke="${line.color}"
      stroke-width="2" stroke-linejoin="round" stroke-dasharray="${line.dash}"/>`;
    line.values.forEach((v, i) => {
      if (a.x.length <= 10 || i % 4 === 0) content += symbol(line, x(a.x[i]), y(v));
    });
  }
  if (interactive) content += `<g class="cursor"></g>`;
  return { content: content + "</g>", height };
}

// The two spatial panels share a selected width across both experiments.
function readPoint(svg) {
  const { id, kind } = svg.dataset;
  const a = axes(id);
  const i = selected[id];
  const { x, y, top, bottom } = geometry(a, svg.viewBox.baseVal.width);
  const lines = curves(kind, id);
  const pos = x(a.x[i]);
  const unit = id === "A" || id === "B" ? (i ? " pixels" : " pixel") : a.unit;
  const at = a.x[i] + unit;
  const values = lines.map(l => id === "B" ? (l.values[i] * 100).toFixed(1) + "%" :
    l.values[i].toFixed(id === "C" ? 4 : 3));
  svg.querySelector(".cursor").innerHTML =
    `<path d="M${pos} ${top}V${bottom}" stroke="#667783" stroke-dasharray="2 3"/>` +
    lines.map(l => symbol(l, pos, y(l.values[i]))).join("");
  svg.nextElementSibling.innerHTML = `<b>${at}</b>` + lines.map((l, j) =>
    `<span>${swatch(l, 28)}${l.label} <strong>${values[j]}</strong></span>`).join("");
  svg.setAttribute("aria-valuenow", a.x[i]);
  svg.setAttribute("aria-valuetext", at + ", " + a.yLabel + ", " +
    lines.map((l, j) => l.label + " " + values[j]).join(", "));
}

function choosePoint(id, i) {
  const ids = ["A", "B"].includes(id) ? ["A", "B"] : [id];
  for (const key of ids) {
    selected[key] = i;
    plots.querySelectorAll(`[data-id="${key}"]`).forEach(readPoint);
  }
}

function connect(svg) {
  const { id } = svg.dataset;
  const a = axes(id);
  const last = a.x.length - 1;
  svg.addEventListener("keydown", event => {
    const i = selected[id];
    const keys = { ArrowLeft: i - 1, ArrowDown: i - 1, ArrowRight: i + 1, ArrowUp: i + 1, Home: 0, End: last };
    if (!Object.hasOwn(keys, event.key)) return;
    event.preventDefault();
    choosePoint(id, Math.min(last, Math.max(0, keys[event.key])));
  });
  function point(event) {
    const box = svg.getBoundingClientRect();
    const width = svg.viewBox.baseVal.width;
    const { x } = geometry(a, width);
    const px = (event.clientX - box.left) * width / box.width;
    const i = a.x.reduce((best, v, j) => Math.abs(px - x(v)) < Math.abs(px - x(a.x[best])) ? j : best, 0);
    if (i !== selected[id]) choosePoint(id, i);
  }
  svg.addEventListener("pointerdown", point);
  svg.addEventListener("pointermove", event => { if (event.buttons === 1) point(event); });
}

function resizePlot(svg) {
  const width = Math.round(svg.getBoundingClientRect().width);
  if (!width || width === svg.viewBox.baseVal.width) return;
  const { content, height } = draw(svg.dataset.kind, svg.dataset.id, width, true);
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.innerHTML = content;
  readPoint(svg);
}
const observer = new ResizeObserver(entries => entries.forEach(entry => resizePlot(entry.target)));

function chart(kind, id) {
  const a = axes(id);
  const name = experiments[kind][0];
  return `<figure>
    <figcaption><b>${id}</b> ${a.title}</figcaption>
    <svg class="plot" data-id="${id}" data-kind="${kind}" role="slider" tabindex="0"
      aria-label="${name}, ${a.title}, ${a.xLabel}" aria-valuemin="${a.x[0]}" aria-valuemax="${a.x.at(-1)}"></svg>
    <div class="values"></div>
  </figure>`;
}

function card(kind, compare, limited) {
  const group = runoffResults[kind][predictor.value];
  const [name, basins] = experiments[kind];
  const cuts = group.cutoffs.map(n => n.toPrecision(4));
  const action = compare ? "View alone" : "Compare";
  const toggle = `<button type="button" class="text-button" data-open="${compare ? kind : "both"}"
    aria-label="${action} ${name.toLowerCase()} results">${action}</button>`;
  return `<article class="card" aria-labelledby="${kind}">
    <div class="card-head">
      <div><h2 id="${kind}">${name}</h2><p>${basins} · ${total(group)} pairs</p></div>
      <div class="actions">
        ${limited ? "" : toggle}
        <button type="button" class="text-button" data-save="${kind}" aria-label="Save ${name.toLowerCase()} figure as SVG">Save figure</button>
      </div>
    </div>
    <div class="legend">${curves(kind, "A").map((l, i) =>
      `<span>${swatch(l)} <strong>${l.label}</strong> <small>${count(group.counts[i])} pairs</small></span>`).join("")}</div>
    <p class="cutoffs">Group boundaries of ${cuts[0]} and ${cuts[1]} at ${reference()} and 1× intensity</p>
    <div class="panels">${panels.map(id => chart(kind, id)).join("")}</div>
  </article>`;
}

function render() {
  const scatter = view === "camels";
  const limited = !(predictor.value in runoffResults.blobs);
  const active = limited && !scatter ? "calendar" : view;
  const compare = active === "both";
  for (const tab of tabs) {
    tab.disabled = limited && ["both", "blobs"].includes(tab.dataset.view);
    tab.setAttribute("aria-pressed", tab.dataset.view === active);
  }
  observer.disconnect();
  for (const id of ["controls", "plots", "curve-note", "methods"]) {
    document.getElementById(id).hidden = scatter;
  }
  document.getElementById("basins").hidden = !scatter;
  document.getElementById("methods-link").href = scatter ? "#camels-methods" : "#methods";
  document.getElementById("view-context").textContent = scatter
    ? "4 km grid · 2025 radar sample" : "202 test dates · Research simulations";
  if (scatter) {
    showCamels();
    return;
  }
  document.getElementById("description").textContent = descriptions[predictor.value];
  document.getElementById("limited").hidden = !limited;
  plots.classList.toggle("compare", compare);
  const kinds = compare ? Object.keys(experiments) : [active];
  plots.innerHTML = kinds.map(kind => card(kind, compare, limited)).join("");
  for (const svg of plots.querySelectorAll(".plot")) {
    connect(svg);
    resizePlot(svg);
    observer.observe(svg);
  }
}

// The download uses the same chart geometry and data as the screen.
function saveFigure(kind) {
  const key = predictor.value;
  const group = runoffResults[kind][key];
  const title = predictor.selectedOptions[0].text;
  const info = experiments[kind][0] + "  ·  " + total(group) + " pairs  ·  202 test dates";
  const cuts = group.cutoffs.map(n => n.toPrecision(4)).join(" and ");
  let body = label(32, 31, info, 15, "start", "#003366", 700);
  body += label(32, 67, title, 25, "start", "#222", 700);
  body += label(32, 93, "Group boundaries of " + cuts + " at " + reference() + " and 1× intensity", 15, "start");
  curves(kind, "A").forEach((line, j) => {
    const x = 52 + j * 350;
    body += `<g transform="translate(${x} 119)">${swatch(line, 44)}</g>`;
    body += label(x + 55, 130, line.label + "   " + count(group.counts[j]) + " pairs", 16, "start", "#222", 700);
  });
  panels.forEach((id, i) => {
    const x = 32 + (i % 2) * 534, y = i < 2 ? 178 : 560;
    const { content } = draw(kind, id, 500, false);
    body += label(x, y, id + "   " + axes(id).title, 17, "start", "#222", 700);
    body += `<g transform="translate(${x} ${y + 8})">${content}</g>`;
  });
  if (pooled()) curves(kind, "C").forEach((line, j) => {
    const x = 33 + j * 144;
    body += `<g transform="translate(${x} 912)">${swatch(line)}</g>`;
    body += label(x + 38, 924, line.label, 14, "start");
  });
  body += label(32, 955, "A and B use the original intensity. C uses the original grid. D compares hourly loss at each rate with loss at 1×.", 14, "start");
  body += label(32, 980, "Shading shows 95% intervals from 2,000 resamples. Dashed gray lines mark NSE 0.90 in A and equal loss in D.", 14, "start");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1100" height="1004" viewBox="0 0 1100 1004" font-family="Arial, sans-serif">
    <title>${info} · ${title}</title><rect width="100%" height="100%" fill="white"/>${body}</svg>`;
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }));
  link.download = `${kind}-${key}-${pooled() ? "all" : rates[rate.selectedIndex] + "x"}.svg`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

tabs.forEach(tab => tab.addEventListener("click", () => {
  view = tab.dataset.view;
  render();
}));
predictor.addEventListener("change", render);
rate.addEventListener("change", render);
plots.addEventListener("click", event => {
  const { open, save } = event.target.dataset;
  if (save) saveFigure(save);
  if (open) {
    view = open;
    render();
    plots.querySelector("[data-open]").focus({ preventScroll: true });
    plots.scrollIntoView({ block: "start" });
  }
});
function step(direction) {
  const n = predictor.options.length;
  predictor.selectedIndex = (predictor.selectedIndex + direction + n) % n;
  render();
}
document.getElementById("previous").addEventListener("click", () => step(-1));
document.getElementById("next").addEventListener("click", () => step(1));
document.getElementById("reset").addEventListener("click", () => {
  predictor.selectedIndex = rate.selectedIndex = 0;
  view = "both";
  selected = { ...defaults };
  render();
});
render();
