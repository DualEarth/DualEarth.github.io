/* Copyright © 2026 Jonathan Frame and project contributors */
/* global camelsData */
"use strict";

function showCamels() {
  const root = document.getElementById("basins");
  if (root.dataset.ready) return;
  const search = document.getElementById("basin-search");
  const select = document.getElementById("basin-select");
  const tip = document.getElementById("basin-tip");
  const clear = document.getElementById("clear-basin");
  const name = document.getElementById("basin-name");
  const context = document.getElementById("basin-context");
  const metrics = root.querySelectorAll("#basin-summary dd");

  const axes = [
    ["Grid width / storm length", "Δ/L<sub>s</sub>", .062, 2.55, [.1, .2, .5, 1, 2]],
    ["Grid width / basin length", "Δ/L<sub>b</sub>", .020, 2.55, [.03, .1, .3, 1, 2]],
    ["Squared-depth loss", "U<sub>Δ</sub>", .019, .51, [.025, .05, .1, .2, .4]],
    ["Composite index", "X", .00002, 16, [.0001, .001, .01, .1, 1, 10]]
  ];
  const groups = ["Outside the outlines", "Inside the outlines", "Consistently low prediction skill"];
  const sites = camelsData.rows.map(([id, name, area, dates, category, ...v], index) => ({
    id, name, area, dates, category, v, index,
    label: id + " · " + name,
    coverage: v[3] !== null ? 0 : v[2] !== null ? 1 : 2
  }));
  const byId = new Map(sites.map(site => [site.id, site]));
  const format = value => value === null ? "Unavailable" :
    value.toLocaleString("en-US", {maximumSignificantDigits: 3});
  const panels = [];
  let chosen = null;
  let preview = null;
  let matches = sites;

  function readout(site) {
    name.textContent = site ? site.label : "Median across basins";
    context.textContent = site ? [
      site.area.toLocaleString("en-US") + " km²", groups[site.category],
      site.dates + (site.dates === 1 ? " matched date" : " matched dates")
    ].join(" · ") : "Each measure uses all basins with an estimate.";
    const values = site ? site.v : camelsData.medians;
    metrics.forEach((dd, i) => {
      dd.textContent = format(values[i]);
      dd.classList.toggle("missing", values[i] === null);
    });
    for (const panel of panels) {
      const point = site && panel.points.get(site.id);
      panel.wrap.classList.toggle("unavailable", !!chosen && !point);
      panel.marker.setAttribute("display", point ? "inline" : "none");
      if (point) panel.marker.setAttribute("transform", `translate(${point.x} ${point.y})`);
    }
  }

  function filterSites() {
    const query = search.value.trim().toLowerCase();
    matches = sites.filter(site => site.label.toLowerCase().includes(query));
    const count = matches.length;
    const hint = !query ? "Select a basin" : count ? "Choose from " + count + " matches" : "No matches";
    const options = matches.map(site => new Option(site.label, site.id));
    select.replaceChildren(new Option(hint, ""), ...options);
    select.disabled = !count;
  }

  function pick(site) {
    if (search.value && (!site || !matches.includes(site))) {
      search.value = "";
      filterSites();
    }
    chosen = site;
    preview = null;
    tip.hidden = true;
    select.value = site ? site.id : "";
    readout(site);
  }

  search.addEventListener("input", () => {
    filterSites();
    chosen = matches.length === 1 ? matches[0] : null;
    select.value = chosen?.id || "";
    readout(chosen);
    if (!matches.length) {
      name.textContent = "No matching basin";
      context.textContent = "Try part of a gauge name or its eight-digit ID. Values show the overall medians.";
    }
  });
  search.addEventListener("keydown", event => {
    if (event.key === "Enter" && matches.length) {
      pick(matches[0]);
      select.focus();
    }
  });
  select.addEventListener("change", () => pick(byId.get(select.value) || null));
  clear.addEventListener("click", () => {
    pick(null);
    search.focus({preventScroll: true});
  });

  function svgNode(parent, tag, attrs, text) {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    if (text !== undefined) node.textContent = text;
    parent.append(node);
    return node;
  }

  function axisLabel(index) {
    const [label, symbol] = axes[index];
    return label.replace(" width", '<span class="long-axis"> width</span>') + " &nbsp;<i>" + symbol + "</i>";
  }

  function makePanel(parent, x, y, rho) {
    const strip = y === null;
    const wrap = document.createElement("figure");
    const data = sites.filter(site => site.v[x] !== null && (strip || site.v[y] !== null));
    let title = "Basin size ratio by data coverage across all 671 basins";
    if (!strip) {
      const score = "ρ = " + rho.toFixed(2).replace("-", "−");
      const head = document.createElement("figcaption");
      head.innerHTML = `<span>${axisLabel(y)}</span><span class="scatter-rho">${score}</span>`;
      wrap.append(head);
      title = `${axes[y][0]} versus ${axes[x][0]} across ${data.length} basins, ${score}`;
    }
    const svg = svgNode(wrap, "svg", {role: "img", "aria-label": title});
    const caption = document.createElement("div");
    caption.className = "scatter-x";
    caption.innerHTML = axisLabel(x);
    wrap.append(caption);
    document.getElementById(parent).append(wrap);
    const panel = {wrap, svg, caption, x, y, strip, data};
    panels.push(panel);
    connect(panel);
  }

  // All axes use log spacing. Each line of the strip is a coverage group.
  function scale(axis, from, to) {
    const min = axes[axis][2], max = axes[axis][3];
    return v => from + Math.log(v / min) / Math.log(max / min) * (to - from);
  }

  function draw(panel) {
    const {wrap, svg, x, y, strip, caption} = panel;
    const width = Math.floor(wrap.getBoundingClientRect().width);
    const height = strip ? 143 : Math.min(288, Math.max(186, Math.round(width * .60)));
    const left = strip ? (width < 470 ? 94 : 134) : y === 3 ? 48 : 39;
    const right = width - 12, top = 14, bottom = height - 24;
    const band = (bottom - top) / 3;
    svg.setAttribute("height", height);
    svg.replaceChildren();
    caption.style.paddingLeft = (left - 12) + "px";
    const xAt = scale(x, left, right);
    const yAt = strip ? null : scale(y, bottom, top);
    if (y === 3) {
      const line = yAt(camelsData.cutoff);
      svgNode(svg, "rect", {x: left, y: line, width: right-left, height: bottom-line,
        fill: "var(--violet)", opacity: .11});
      svgNode(svg, "line", {x1: left, x2: right, y1: line, y2: line,
        stroke: "var(--violet)", "stroke-dasharray": "4 3"});
    }
    const grid = svgNode(svg, "g", {class: "grid"});
    const tick = (x, y, text, anchor = "middle") => svgNode(svg, "text", {x, y, "text-anchor": anchor}, text);
    for (const value of axes[x][4]) {
      if (right-left < 210 && (value === 2 || value === .025)) continue;
      const xx = xAt(value);
      svgNode(grid, "line", {x1: xx, x2: xx, y1: top, y2: bottom});
      tick(xx, bottom + 17, value);
    }
    if (strip) {
      const labels = width < 470 ? ["All four", "No X", "Basin only"] :
        ["All four measures", "All except X", "Basin ratio only"];
      labels.forEach((label, i) => {
        const count = panel.data.filter(site => site.coverage === i).length;
        tick(left-8, top + (i+.5)*band + 4, label + "  " + count, "end");
        if (i) svgNode(grid, "line", {x1: left, x2: right, y1: top+i*band, y2: top+i*band});
      });
    } else {
      for (const value of axes[y][4]) {
        const yy = yAt(value);
        svgNode(grid, "line", {x1: left, x2: right, y1: yy, y2: yy});
        tick(left-6, yy+4, value, "end");
      }
    }
    // Draw the listed gauges last so they stay visible in dense regions.
    const layers = ["outside", "near", "low"].map(key => svgNode(svg, "g", {class: key}));
    const r = strip ? 2.35 : Math.min(3.1, Math.max(2.25, (right-left)*.009));
    panel.points = new Map();
    for (const site of panel.data) {
      const px = xAt(site.v[x]);
      const jitter = ((site.index * 631 + 37) % 997) / 997 - .5;
      const py = strip ? top + (site.coverage + .5 + jitter*.62)*band : yAt(site.v[y]);
      panel.points.set(site.id, {site, x: px, y: py});
      if (site.category === 2) {
        const a = r * 1.95;
        svgNode(layers[2], "path", {d: `M${px} ${py-a}l${a} ${a}l${-a} ${a}l${-a} ${-a}Z`});
      } else if (site.category === 1) {
        const a = r * 1.23;
        svgNode(layers[1], "rect", {x: px-a, y: py-a, width: 2*a, height: 2*a});
      } else {
        svgNode(layers[0], "circle", {cx: px, cy: py, r});
      }
    }
    panel.marker = svgNode(svg, "g", {class: "highlight", display: "none"});
    for (let i = 0; i < 2; i++) svgNode(panel.marker, "circle", {r: r + 5});
  }

  function connect(panel) {
    const {svg} = panel;
    function nearest(event) {
      const box = svg.getBoundingClientRect();
      const x = event.clientX-box.left, y = event.clientY-box.top;
      let best = event.pointerType === "touch" ? 22 : 12;
      let hit = null;
      for (const p of panel.points.values()) {
        const distance = Math.hypot(p.x-x, p.y-y);
        if (distance < best || (distance === best && p.site.category > hit?.category)) {
          best = distance;
          hit = p.site;
        }
      }
      return hit;
    }

    function showTip(site, event) {
      tip.hidden = !site;
      if (!site) return;
      const symbols = ["Δ/Ls", "Δ/Lb", "UΔ", "X"];
      const keys = panel.strip ? [panel.x] : [panel.x, panel.y];
      const values = keys.map(i => symbols[i] + " " + format(site.v[i]));
      tip.textContent = site.label + "\n" + values.join("   ·   ") + "\n" + groups[site.category];
      const x = Math.min(innerWidth - tip.offsetWidth - 8, event.clientX + 14);
      const y = event.clientY > tip.offsetHeight + 20 ?
        event.clientY - tip.offsetHeight - 14 : event.clientY + 18;
      tip.style.left = Math.max(8, x) + "px";
      tip.style.top = y + "px";
    }

    svg.addEventListener("pointermove", event => {
      if (event.pointerType === "touch") return;
      const site = nearest(event);
      if (!chosen && site !== preview) {
        preview = site;
        readout(site);
      }
      showTip(site, event);
    });
    svg.addEventListener("pointerleave", () => {
      tip.hidden = true;
      if (preview) {
        preview = null;
        readout(chosen);
      }
    });
    svg.addEventListener("click", event => {
      const site = nearest(event);
      pick(site === chosen ? null : site);
      showTip(chosen, event);
    });
  }

  filterSites();
  camelsData.pairs.forEach(([x, y, rho]) => makePanel(y === 3 ? "x-pairs" : "rain-pairs", x, y, rho));
  makePanel("basin-strip", 1, null);
  let lastWidth = 0;
  function repaint() {
    const width = root.clientWidth;
    if (!width || width === lastWidth) return;
    lastWidth = width;
    tip.hidden = true;
    panels.forEach(draw);
    readout(preview || chosen);
  }
  repaint();
  new ResizeObserver(repaint).observe(root);
  window.addEventListener("scroll", () => { tip.hidden = true; }, {passive: true});
  root.dataset.ready = "true";
}
