// Copyright © 2026 Jonathan Frame and project contributors
"use strict";

const $ = (id) => document.getElementById(id);
const green = "#235b47";
const rust = "#a1472e";
const blue = "#38577c";
const feetPerMeter = 3.280839895;
const referenceModulePowerKw = 350;
const householdGallonsPerDay = 212;
const olympicPoolGallons = 50 * 25 * 2.5 / 0.003785411784;
const pecanGallonsPerAcrePerDay = 5 * 325851 / 365;
const fahrenheit = (celsius) => Number.isFinite(celsius) ? celsius * 9 / 5 + 32 : null;
const millionGallons = (gallons) => Number.isFinite(gallons) ? gallons / 1e6 : null;
const number = (value, digits = 1) => Number.isFinite(value)
  ? new Intl.NumberFormat("en-US", {maximumFractionDigits: digits}).format(value || 0)
  : "Unavailable";

const controlDetails = {
  it_load_mw: ["Campus IT power", "Total electrical load from computing across the campus. Cooling and other facility electricity are calculated separately.", "MW", 5],
  groundwater_share_pct: ["Groundwater share of supply", "The share of cooling makeup assigned to groundwater. The rest is supplied across the modeled boundary.", "%", 1],
  cooling_mode: ["Cooling operation", "Dry first adds evaporative assistance when dry cooling alone falls short. Weather staged adds assistance as outdoor air warms."],
  minimum_temperature_c: ["Outdoor low", "The lowest air temperature during the hypothetical day.", "°F", 0.5, fahrenheit],
  maximum_temperature_c: ["Outdoor high", "The afternoon peak air temperature during the hypothetical day.", "°F", 0.5, fahrenheit],
  relative_humidity_pct: ["Relative humidity", "Moisture in the outdoor air, held constant for this exercise.", "%", 1],
};
const modes = {
  annual: {parameters: null, result: null, busy: false},
  ideal: {parameters: null, result: null, busy: false},
};
const state = {active: "annual", map: null, selectedNode: null, weather: null};
const hiddenSeriesByChart = new Map();

function element(name, className, text) {
  const node = document.createElement(name);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function svgElement(name, attributes = {}, text) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  if (text != null) node.textContent = text;
  return node;
}

async function request(path, payload) {
  if (window.elPasoPagesRequest) return window.elPasoPagesRequest(path, payload);
  const options = payload === undefined ? {} : {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify(payload),
  };
  const response = await fetch(path, options);
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) {
    throw new Error(data?.error || data?.message || `The explorer could not complete this request (${response.status}).`);
  }
  return data;
}

function setStatus(mode, message, error = false) {
  const status = $(`${mode}-status`);
  if (status.textContent !== message) status.textContent = message;
  status.classList.toggle("error", error);
}

function updateActiveMode(mode, focus = false) {
  state.active = mode;
  for (const key of Object.keys(modes)) {
    const tab = $(`${key}-tab`);
    const active = key === mode;
    tab.setAttribute("aria-selected", active);
    tab.tabIndex = active ? 0 : -1;
    $(key).hidden = !active;
    if (active && focus) tab.focus();
  }
  if (mode === "ideal" && modes.ideal.parameters && !modes.ideal.result && !modes.ideal.busy) {
    runScenario(mode);
  }
  requestAnimationFrame(redrawVisibleCharts);
}

function renderInputs(mode, parameters) {
  modes[mode].parameters = parameters;
  const fields = $(`${mode}-controls`);
  fields.replaceChildren();
  for (const [key, value] of Object.entries(parameters.defaults)) {
    const [labelText, description, unit, step, convert = (value) => value] = controlDetails[key] ?? [key];
    const field = element("div", "field");
    const name = `${mode}-${key}`;
    const label = element("label", "field-title", labelText);
    label.htmlFor = name;
    const help = element("p", "field-description", description);
    help.id = `${name}-help`;
    let input;
    if (key === "cooling_mode") {
      input = element("select");
      for (const [optionValue, optionLabel] of Object.entries(parameters.cooling_modes)) {
        input.add(new Option(optionLabel, optionValue));
      }
    } else {
      const bounds = parameters.bounds[key];
      if (!Array.isArray(bounds) || !Number.isFinite(value)) continue;
      input = element("input");
      input.type = "range";
      [input.min, input.max] = bounds;
      input.step = step || "any";
      const current = element("span", "field-value");
      current.setAttribute("aria-hidden", "true");
      const display = () => {
        const gap = unit === "%" ? "" : " ";
        const text = `${number(convert(input.valueAsNumber))}${gap}${unit ?? ""}`;
        current.textContent = text.trim();
        input.setAttribute("aria-valuetext", current.textContent);
      };
      label.append(current);
      input.value = value;
      display();
      input.addEventListener("input", display);
    }
    input.id = name;
    input.name = key;
    input.value = value;
    input.setAttribute("aria-describedby", help.id);
    field.append(label, input, help);
    fields.append(field);
  }
  $(`${mode}-form`).querySelector("[type=submit]").disabled = false;
  document.querySelector(`[data-reset=${mode}]`).disabled = false;
}

function readInputs(mode) {
  const inputs = $(`${mode}-controls`).querySelectorAll("input, select");
  return Object.fromEntries(Array.from(inputs, (input) => [
    input.name, input.type === "range" ? input.valueAsNumber : input.value,
  ]));
}

function sameInputs(left, right) {
  return Object.keys(left).every((key) => left[key] === right?.[key]);
}

function showInputChanges(mode) {
  if (modes[mode].parameters?.available === false) return;
  if (modes[mode].busy) return;
  if (modes[mode].result && !sameInputs(readInputs(mode), modes[mode].result.inputs)) {
    setStatus(mode, "Inputs changed. Run the scenario to update the results.");
  } else {
    setStatus(mode, modes[mode].result ? "Results match these inputs." : "Choose the inputs, then run the scenario.");
  }
}

function announceProgress(job) {
  const phaseNames = {
    facility: "Calculating facility cooling",
    baseline: "Running the no-facility comparison (first run only)",
    baseline_cached: "Loading the no-facility comparison",
    configured: "Running your annual scenario",
  };
  const phase = phaseNames[job.phase] || job.phase || "Simulating the watershed";
  const progress = $("annual-progress").querySelector("progress");
  if (job.completed_hours > 0 && job.completed_hours < job.total_hours) {
    progress.max = job.total_hours;
    progress.value = job.completed_hours;
    const percent = Math.floor(100 * job.completed_hours / job.total_hours);
    setStatus("annual", `${phase} · ${percent}%`);
  } else {
    progress.removeAttribute("value");
    setStatus("annual", `${phase}. The annual comparison can take a few minutes.`);
  }
}

async function runScenario(mode) {
  const simulation = modes[mode];
  if (simulation.busy || !simulation.parameters) return;
  const input = readInputs(mode);
  if (mode === "ideal" && input.minimum_temperature_c > input.maximum_temperature_c) {
    setStatus(mode, "Set the outdoor low at or below the outdoor high.", true);
    return;
  }
  simulation.busy = true;
  const submit = $(`${mode}-form`).querySelector("[type=submit]");
  submit.disabled = true;
  setStatus(mode, mode === "annual" ? "Starting the annual comparison…" : "Calculating the day…");
  if (mode === "annual") {
    $("annual-progress").hidden = false;
    $("annual-progress").querySelector("progress").removeAttribute("value");
  }
  try {
    let payload = await request(`/api/${mode}`, input);
    if (payload.job_id) {
      for (;;) {
        await new Promise((resolve) => setTimeout(resolve, 700));
        const job = await request(`/api/annual/${encodeURIComponent(payload.job_id)}`);
        if (job.status === "error") throw new Error(job.error || "The annual simulation could not finish.");
        if (job.status === "done") {
          payload = job.result;
          break;
        }
        announceProgress(job);
      }
    }
    showResults(mode, payload, false);
    const current = sameInputs(readInputs(mode), payload.inputs);
    setStatus(mode, current ? "Results match these inputs." : "This run finished. Run again to apply your newer inputs.");
  } catch (error) {
    setStatus(mode, error.message, true);
  } finally {
    simulation.busy = false;
    submit.disabled = false;
    if (mode === "annual") $("annual-progress").hidden = true;
  }
}

function downloadResult(mode) {
  const result = modes[mode].result;
  if (!result) return;
  const blob = new Blob([`${JSON.stringify(result, null, 2)}\n`], {type: "application/json"});
  const url = URL.createObjectURL(blob);
  const link = element("a");
  link.href = url;
  link.download = `el-paso-${mode}-scenario.json`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function drawMetrics(target, metrics) {
  target.replaceChildren();
  metrics.forEach(([label, value, unit, digits], index) => {
    const card = element("div", `metric${index === 0 ? " emphasis" : ""}`);
    card.append(
      element("div", "metric-title", label),
      element("div", "metric-value", number(value, digits)),
      element("div", "metric-unit", unit),
    );
    target.append(card);
  });
}

function renderDailyWater(mode, dailyGallons, description) {
  const target = $(`${mode}-daily-water`);
  target.hidden = !Number.isFinite(dailyGallons);
  if (target.hidden) return;

  const annual = mode === "annual";
  const heading = element("div", "card-heading");
  const label = element("div");
  const title = element("h3", null, annual ? "Cooling water on an average campus day" : "Projected campus cooling water for this day");
  title.id = `${mode}-daily-water-title`;
  label.append(title);
  if (description) label.append(element("p", null, description));
  heading.append(label);
  const metrics = element("div", "metrics");
  const pools = dailyGallons / olympicPoolGallons;
  drawMetrics(metrics, [
    ["Cooling makeup", dailyGallons, "US gal per 24 hours", 0],
    ["Typical El Paso homes", dailyGallons / householdGallonsPerDay, "one day of water use each", 0],
    ["Olympic-size pool", pools >= 1 ? pools : pools * 100, pools >= 1 ? "pool volumes" : "% of one pool’s volume", pools >= 1 ? 2 : 1],
    ["Pecan orchards", dailyGallons / pecanGallonsPerAcrePerDay, "acres at annual-average irrigation", 1],
  ]);
  target.replaceChildren(heading, metrics, $("daily-water-benchmarks").content.cloneNode(true));
}

function shortfallNote(summary) {
  const room = summary.hours_with_unmet_room_cooling || 0;
  const liquid = summary.hours_with_unmet_liquid_cooling || 0;
  const affected = [room > 0 && `${number(room, 2)} room-air hours`, liquid > 0 && `${number(liquid, 2)} liquid-cooling hours`].filter(Boolean);
  return affected.length ? `Equipment fell short of its cooling target during ${affected.join(" and ")}. Read the water estimate with this operating constraint in mind.` : "";
}

function renderNotes(mode, result) {
  const target = $(`${mode}-warnings`);
  const banner = $(`${mode}-shortfall`);
  const shortfall = shortfallNote(result.summary);
  banner.textContent = shortfall;
  banner.hidden = !shortfall;
  const notes = (result.notes || []).filter((note) => typeof note === "string" && note.length > 0);
  target.replaceChildren(...notes.map((note) => element("p", null, note)));
  target.hidden = notes.length === 0;
}

function showResults(mode, result, preview) {
  if (!result?.summary || !Array.isArray(result.timeseries)) throw new Error("The result was incomplete. Try running the scenario again.");
  const current = modes[mode];
  current.result = result;
  $(`${mode}-empty`).hidden = true;
  $(`${mode}-results`).hidden = false;
  const summary = result.summary;
  const input = result.inputs || {};
  const campusDay = result.campus_day;
  const names = current.parameters.cooling_modes;
  const coolingName = names[input.cooling_mode] || "";
  const details = mode === "annual"
    ? [`${number(input.it_load_mw)} MW IT`, coolingName, `${number(input.groundwater_share_pct)}% groundwater share`]
    : [`${number(campusDay?.it_load_mw)} MW campus IT`, coolingName, `${number(fahrenheit(input.minimum_temperature_c))}–${number(fahrenheit(input.maximum_temperature_c))} °F`];
  $(`${mode}-result-context`).textContent = [preview ? "Saved reference run" : "Scenario result", ...details].filter(Boolean).join(" · ");
  if (mode === "annual") {
    drawMetrics($("annual-metrics"), [
      ["Cooling makeup", millionGallons(summary.makeup_us_gal), "million US gal"],
      ["Cooling consumption", millionGallons(summary.consumption_us_gal), "million US gal"],
      ["Groundwater pumping", millionGallons(summary.groundwater_withdrawal_us_gal), "million US gal"],
      ["Largest year-end decline", scale(summary.max_groundwater_decline_m, feetPerMeter), "feet in a model compartment", 3],
    ]);
    const moduleScale = $("annual-module-scale");
    const moduleCount = scale(input.it_load_mw, 1000 / referenceModulePowerKw);
    moduleScale.hidden = moduleCount === null;
    if (!moduleScale.hidden) {
      const roundedCount = number(Number(moduleCount.toPrecision(3)), 0);
      moduleScale.textContent = `The selected campus IT load is equivalent to about ${roundedCount} reference modules at ${referenceModulePowerKw} kW each. The campus model calculates water use separately.`;
    }
    const comparison = $("annual-water-comparison");
    const referenceValues = [
      ["Peak modeled cooling day", summary.peak_period_makeup_us_gal, "US gal"],
      ["Utility’s campus estimate", summary.utility_benchmark_us_gal_per_day, "US gal/day"],
      ["Contract daily limit", summary.service_limit_us_gal_per_day, "US gal/day"],
    ];
    const available = referenceValues.filter(([, value]) => Number.isFinite(value));
    comparison.textContent = available.map(([label, value, unit]) => `${label} ${number(value, 0)} ${unit}`).join(" · ");
    comparison.hidden = available.length === 0;
    const nodes = result.groundwater?.nodes || [];
    if (!nodes.some((node) => node.id === state.selectedNode)) {
      state.selectedNode = [...nodes].sort((left, right) =>
        (left.head_change_m ?? Infinity) - (right.head_change_m ?? Infinity))[0]?.id || null;
    }
    renderGroundwaterControls(nodes);
    renderMap();
    renderDailyWater("annual", summary.hours > 0
      ? scale(summary.makeup_us_gal, 24 / summary.hours) : null);
  } else {
    drawMetrics($("ideal-metrics"), [
      ["Cooling makeup", summary.makeup_us_gal, "US gal in 24 hours", 0],
      ["Cooling consumption", summary.consumption_us_gal, "US gal in 24 hours", 0],
      ["Assigned groundwater", summary.groundwater_withdrawal_us_gal, "US gal in 24 hours", 0],
      ["Cooling electricity", summary.cooling_electricity_mwh, "MWh in 24 hours", 2],
      ["Peak coolant state", fahrenheit(summary.maximum_coolant_temperature_c), "°F, effective model temperature"],
    ]);
    const projection = campusDay
      ? `The same-day projection multiplies one module’s water use by ${number(campusDay.module_count, 0)}. Every module uses the same settings and operates at ${number(campusDay.module_it_load_kw)} kW IT.`
      : "";
    renderDailyWater("ideal", campusDay?.makeup_us_gal, projection);
  }
  renderNotes(mode, result);
  redrawVisibleCharts();
}

function scale(value, factor) {
  return Number.isFinite(value) ? value * factor : null;
}

function shortMonth(label) {
  const month = Number(label.match(/^\d{4}-(\d{2})/)?.[1]);
  return month ? new Intl.DateTimeFormat("en-US", {month: "short", timeZone: "UTC"}).format(new Date(Date.UTC(2023, month - 1, 1))) : label;
}

function civilDateLabel(label) {
  const match = label.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return label;
  const [, year, month, day] = match;
  return new Intl.DateTimeFormat("en-US", {
    month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
  }).format(new Date(Date.UTC(Number(year), Number(month) - 1, Number(day))));
}

function weatherMonthTicks(days) {
  const ticks = [];
  let previousMonth = null;
  days.forEach((day, index) => {
    const month = day.date.slice(0, 7);
    if (month === previousMonth) return;
    ticks.push({index, label: shortMonth(day.date)});
    previousMonth = month;
  });
  return ticks;
}

function renderWeather(data) {
  const days = Array.isArray(data?.days) ? data.days.filter((day) => (
    typeof day.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day.date)
    && Number.isFinite(day.minimum_temperature_c)
    && Number.isFinite(day.maximum_temperature_c)
    && Number.isFinite(day.mean_relative_humidity_pct)
    && day.minimum_temperature_c <= day.maximum_temperature_c
    && day.mean_relative_humidity_pct >= 0
    && day.mean_relative_humidity_pct <= 100
  )) : [];
  if (!days.length) throw new Error("No complete daily weather records are available.");
  state.weather = {...data, days};
  $("annual-weather-status").hidden = true;
  $("annual-weather-content").hidden = false;
  const year = data.weather_year || days[0].date.slice(0, 4);
  const zone = data.time_zone || "the model's local time zone";
  const source = data.source ? `Source: ${data.source}. ` : "Source: the hourly weather forcing bundled with this El Paso model. ";
  $("annual-weather-note").textContent = `${source}${days.length} complete local days from ${year} are shown in ${zone}. Partial days are omitted.`;
  if (state.active === "annual") requestAnimationFrame(renderWeatherCharts);
}

function renderWeatherError(error) {
  const status = $("annual-weather-status");
  status.textContent = `The weather record is unavailable: ${error.message}`;
  status.classList.add("error");
}

function renderWeatherCharts() {
  const days = state.weather?.days;
  if (!days?.length || $("annual-weather-content").hidden) return;
  const result = modes.annual.result;
  const makeup = new Map(
    (result?.daily_cooling_makeup ?? [])
      .filter((day) => Number.isFinite(day.makeup_us_gal) && day.makeup_us_gal >= 0)
      .map((day) => [day.date, day.makeup_us_gal]),
  );
  const waterValues = days.map((day) => makeup.get(day.date) ?? null);
  const waterSeries = waterValues.some(Number.isFinite) ? {
    label: "Daily cooling makeup", color: "#654580", dashed: true,
    values: waterValues, units: "US gal", tickDivisor: 1000,
  } : null;
  $("annual-weather-water-note").textContent = waterSeries
    ? "The purple line shows daily cooling makeup for this annual run. Read the right axis in thousands of US gallons, or select a date to see the volume in US gallons."
    : "Run the annual scenario to show cooling makeup alongside the weather.";
  const labels = days.map((day) => civilDateLabel(day.date));
  const xTicks = weatherMonthTicks(days);
  plot($("annual-temperature-chart"), {
    label: waterSeries ? "Daily air temperature and cooling makeup" : "Daily minimum and maximum air temperature",
    labels, xTicks, units: "°F", digits: 1, rightSeries: waterSeries,
    series: [
      {label: "Daily high", color: rust, values: days.map((day) => fahrenheit(day.maximum_temperature_c))},
      {label: "Daily low", color: blue, values: days.map((day) => fahrenheit(day.minimum_temperature_c))},
    ],
  });
  plot($("annual-humidity-chart"), {
    label: waterSeries ? "Daily relative humidity and cooling makeup" : "Daily mean relative humidity",
    labels, xTicks, units: "%", digits: 1, rightSeries: waterSeries,
    series: [{label: "Mean relative humidity", color: green, values: days.map((day) => day.mean_relative_humidity_pct)}],
  });
}

function annualChart() {
  const result = modes.annual.result;
  if (!result) return;
  const entries = result.timeseries;
  plot($("annual-water-chart"), {
    label: "Monthly cooling water demand, consumption and groundwater pumping",
    labels: entries.map((entry) => shortMonth(entry.label)),
    units: "million gal",
    zero: true,
    series: [
      {label: "Cooling makeup", color: green, values: entries.map((entry) => millionGallons(entry.makeup_us_gal))},
      {label: "Cooling consumption", color: blue, dashed: true, values: entries.map((entry) => millionGallons(entry.consumption_us_gal))},
      {label: "Groundwater pumping", color: rust, dashed: true, values: entries.map((entry) => millionGallons(entry.groundwater_withdrawal_us_gal))},
    ],
  });
  renderGroundwaterChart();
}

function idealCharts() {
  const result = modes.ideal.result;
  if (!result) return;
  const entries = result.timeseries;
  const labels = entries.map((row) => row.label);
  const cumulative = ["00:00", ...labels];
  const consumption = [0];
  for (const entry of entries) consumption.push(consumption.at(-1) + entry.consumption_us_gal);
  plot($("ideal-water-chart"), {
    label: "Accumulated cooling makeup and consumption",
    labels: cumulative, units: "gal", zero: true,
    series: [
      {label: "Cooling makeup", color: green, values: [0, ...entries.map((row) => row.cumulative_makeup_us_gal)]},
      {label: "Cooling consumption", color: blue, dashed: true, values: consumption},
    ],
  });
  plot($("ideal-heat-chart"), {
    label: "Outdoor air, effective coolant and room temperatures",
    labels, units: "°F",
    series: [
      {label: "Outdoor air", color: green, values: entries.map((row) => fahrenheit(row.ambient_temperature_c))},
      {label: "Coolant state", color: rust, values: entries.map((row) => fahrenheit(row.coolant_temperature_c))},
      {label: "Room air", color: blue, dashed: true, values: entries.map((row) => fahrenheit(row.room_temperature_c))},
      {label: "Coolant target", color: rust, dashed: true, values: entries.map(() => fahrenheit(result.summary.coolant_target_temperature_c))},
    ],
  });
  const node = result.groundwater?.nodes?.[0];
  $("ideal-groundwater").hidden = !node?.hourly_head_change_m?.length;
  if (!$("ideal-groundwater").hidden) {
    plot($("ideal-groundwater-chart"), {
      label: "Illustrative change in groundwater head over one day",
      labels: cumulative, units: "ft", zero: true, digits: 4,
      series: [{
        label: "Illustrative change in groundwater head", color: rust,
        values: [0, ...node.hourly_head_change_m.map((value) => scale(value, feetPerMeter))],
      }],
    });
    const water = number(result.summary.groundwater_withdrawal_us_gal, 0);
    $("ideal-groundwater-note").textContent = `The single module is assigned ${water} US gal from groundwater. The simplified storage calculation illustrates a one-day response independent of the regional watershed model.`;
  }
}

function renderGroundwaterControls(nodes) {
  const select = $("groundwater-select");
  select.replaceChildren(...nodes.map((node) => new Option(node.name || node.id, node.id)));
  if (state.selectedNode) select.value = state.selectedNode;
  $("groundwater-select-label").hidden = nodes.length < 1;
}

function renderGroundwaterChart() {
  const result = modes.annual.result;
  const node = result?.groundwater?.nodes?.find(({id}) => id === state.selectedNode);
  const target = $("groundwater-chart");
  if (!node?.monthly_head_change_m?.length) {
    target.replaceChildren(element("p", "plot-empty", "No monthly change is available for this model compartment."));
    return;
  }
  plot(target, {
    label: `Change in modeled groundwater head at ${node.name || node.id}`,
    labels: ["Start", ...result.timeseries.map((entry) => shortMonth(entry.label))],
    units: "ft", zero: true, digits: 3,
    series: [{
      label: "Difference from no-facility baseline", color: rust,
      values: [0, ...node.monthly_head_change_m.map((value) => scale(value, feetPerMeter))],
    }],
  });
  const final = number(scale(node.head_change_m, feetPerMeter), 4);
  const assigned = number(millionGallons(node.withdrawal_us_gal), 3);
  $("groundwater-note").textContent = `${node.name || node.id} ends the year at ${final} ft relative to the no-facility baseline. Direct pumping assigned here is ${assigned} million US gal. Each value represents a large model compartment. Individual well levels are outside this model.`;
}

function redrawVisibleCharts() {
  if (state.active === "annual") {
    annualChart();
    renderWeatherCharts();
  }
  else idealCharts();
}

function plotScale(values, {zero, digits, tickDivisor = 1}) {
  let lower = Math.min(...values);
  let upper = Math.max(...values);
  if (zero) {
    lower = Math.min(0, lower);
    upper = Math.max(0, upper);
  }
  if (lower === upper) {
    if (!zero) lower -= tickDivisor;
    upper += tickDivisor;
  }
  const roughStep = (upper - lower) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const step = ([1, 2, 2.5, 5, 10].find((item) => item * magnitude >= roughStep) || 10) * magnitude;
  lower = Math.floor(lower / step) * step;
  upper = Math.ceil(upper / step) * step;
  const places = Math.max(digits, 0, 1 - Math.floor(Math.log10(step / tickDivisor)));
  const tickLabel = (value) => number(value / tickDivisor, places);
  const maxLabelLength = Math.max(tickLabel(lower).length, tickLabel(upper).length);
  const ticks = Array.from({length: Math.round((upper - lower) / step) + 1},
    (_, tick) => Number((lower + tick * step).toPrecision(10)));
  return {lower, upper, places, ticks, tickLabel, margin: Math.min(68, Math.max(32, maxLabelLength * 6 + 11))};
}

function plot(target, {label, labels, units, series, zero = false, digits = 2, xTicks = null, rightSeries = null}) {
  const activeSeries = series.filter((item) => item.values.some(Number.isFinite));
  const values = activeSeries.flatMap((item) => item.values.filter(Number.isFinite));
  if (!labels.length || !values.length) {
    target.replaceChildren(element("p", "plot-empty", "No values are available for this chart."));
    return;
  }
  const leftScale = plotScale(values, {zero, digits});
  const rightValues = rightSeries?.values.filter(Number.isFinite) ?? [];
  const rightScale = rightValues.length
    ? plotScale(rightValues, {zero: true, digits: 0, tickDivisor: rightSeries.tickDivisor})
    : null;
  if (rightScale) activeSeries.push(rightSeries);
  const selectedIndex = Number(target.querySelector("input[type=range]")?.value ?? labels.length - 1);
  const toggleable = activeSeries.length > 1;
  const hiddenSeries = toggleable ? hiddenSeriesByChart.get(target.id) || new Set() : new Set();
  if (toggleable) hiddenSeriesByChart.set(target.id, hiddenSeries);
  target.replaceChildren();
  const width = Math.max(230, Math.round(target.clientWidth || 690));
  const height = width < 400 ? 177 : 207;
  const left = leftScale.margin;
  const right = width - (rightScale?.margin ?? 24);
  const top = 10;
  const bottom = height - 26;
  const x = (index) => left + (right - left) * index / Math.max(1, labels.length - 1);
  const y = (value, scale = leftScale) =>
    bottom - (bottom - top) * (value - scale.lower) / (scale.upper - scale.lower);
  const chart = svgElement("svg", {viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": label});
  for (const value of leftScale.ticks) {
    const row = y(value);
    chart.append(svgElement("line", {x1: left, x2: right, y1: row, y2: row, class: value === 0 ? "axis-line" : "grid-line"}));
    chart.append(svgElement("text", {x: left - 7, y: row + 4, "text-anchor": "end"}, leftScale.tickLabel(value)));
  }
  if (rightScale) {
    chart.append(svgElement("line", {x1: right, x2: right, y1: top, y2: bottom, stroke: rightSeries.color}));
    for (const value of rightScale.ticks) {
      const row = y(value, rightScale);
      chart.append(svgElement("line", {x1: right, x2: right + 4, y1: row, y2: row, stroke: rightSeries.color}));
      chart.append(svgElement("text", {x: right + 7, y: row + 4, class: "right-axis-label"}, rightScale.tickLabel(value)));
    }
  }
  const displayedTicks = Math.min(labels.length - 1, Math.max(1, Math.floor((right - left) / 52)));
  let axisTicks;
  if (Array.isArray(xTicks) && xTicks.length) {
    const stride = Math.max(1, Math.ceil(xTicks.length / (displayedTicks + 1)));
    axisTicks = xTicks.filter((_, index) => index % stride === 0);
  } else {
    axisTicks = Array.from({length: displayedTicks + 1}, (_, tick) => {
      const index = Math.round(tick * (labels.length - 1) / Math.max(1, displayedTicks));
      return {index, label: labels[index]};
    });
  }
  for (const tick of axisTicks) {
    chart.append(svgElement("text", {x: x(tick.index), y: height - 5, "text-anchor": "middle"}, tick.label));
  }

  const paths = new Map();
  for (const item of activeSeries) {
    const axis = item === rightSeries ? rightScale : leftScale;
    let previousValid = false;
    const path = item.values.map((value, index) => {
      const valid = Number.isFinite(value);
      const command = valid ? `${previousValid ? "L" : "M"}${x(index)},${y(value, axis)}` : "";
      previousValid = valid;
      return command;
    }).join(" ");
    const attributes = {d: path, stroke: item.color, class: "series-line"};
    if (item.dashed) attributes["stroke-dasharray"] = "5 4";
    const line = svgElement("path", attributes);
    line.toggleAttribute("hidden", hiddenSeries.has(item.label));
    chart.append(line);
    paths.set(item.label, line);
  }

  const cursor = svgElement("g", {"aria-hidden": "true"});
  chart.append(cursor);
  const legend = element("div", "legend");
  for (const item of activeSeries) {
    const entry = element(toggleable ? "label" : "span", "legend-item");
    if (toggleable) {
      const checkbox = element("input");
      checkbox.type = "checkbox";
      checkbox.checked = !hiddenSeries.has(item.label);
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) hiddenSeries.delete(item.label);
        else hiddenSeries.add(item.label);
        paths.get(item.label).toggleAttribute("hidden", !checkbox.checked);
        select();
      });
      entry.append(checkbox);
    }
    const key = svgElement("svg", {width: 16, height: 9, viewBox: "0 0 16 9", "aria-hidden": "true", class: "legend-key"});
    const attributes = {x1: 0, x2: 16, y1: 4.5, y2: 4.5, stroke: item.color, "stroke-width": 2.5};
    if (item.dashed) attributes["stroke-dasharray"] = "5 3";
    key.append(svgElement("line", attributes));
    entry.append(key, document.createTextNode(item.label));
    legend.append(entry);
  }
  const inspector = element("div", "data-inspector");
  const slider = element("input");
  slider.type = "range";
  slider.min = 0;
  slider.max = labels.length - 1;
  slider.value = Math.max(0, Math.min(slider.max, selectedIndex));
  slider.setAttribute("aria-label", `Read a data point for ${label}`);
  const sample = element("output");
  const select = () => {
    const index = slider.valueAsNumber;
    const timestamp = labels[index];
    const column = x(index);
    const current = svgElement("line", {x1: column, x2: column, y1: top, y2: bottom, class: "cursor-line"});
    cursor.replaceChildren(current);
    const readings = [];
    for (const item of activeSeries) {
      if (hiddenSeries.has(item.label)) continue;
      const value = item.values[index];
      const useRightAxis = item === rightSeries;
      if (!Number.isFinite(value)) {
        if (useRightAxis) readings.push(`${item.label} unavailable`);
        continue;
      }
      const axis = useRightAxis ? rightScale : leftScale;
      cursor.append(svgElement("circle", {cx: column, cy: y(value, axis), r: 3.7, fill: item.color, class: "data-point"}));
      readings.push(`${item.label} ${number(value, useRightAxis ? 0 : leftScale.places)} ${useRightAxis ? item.units : units}`);
    }
    const selected = element("b", null, timestamp);
    const allHidden = activeSeries.every((item) => hiddenSeries.has(item.label));
    const emptyMessage = allHidden ? "Select a series to show its values" : "No value";
    sample.replaceChildren(selected, document.createTextNode(` · ${readings.length ? readings.join(" · ") : emptyMessage}`));
    slider.setAttribute("aria-valuetext", `${timestamp}. ${readings.join(". ")}`);
  };
  select();
  slider.addEventListener("input", select);
  chart.addEventListener("click", (event) => {
    const box = chart.getBoundingClientRect();
    const position = ((event.clientX - box.left) * width / box.width - left) / (right - left);
    slider.value = Math.max(0, Math.min(labels.length - 1, Math.round(position * (labels.length - 1))));
    select();
  });
  inspector.append(slider, sample);
  target.append(chart, legend, inspector);
}

function featureList(value) {
  if (value?.type === "FeatureCollection") return value.features;
  if (value?.type === "Feature") return [value];
  if (value?.coordinates) return [{type: "Feature", geometry: value, properties: {}}];
  return [];
}

function polygons(geometry) {
  if (geometry?.type === "Polygon") return [geometry.coordinates];
  if (geometry?.type === "MultiPolygon") return geometry.coordinates;
  return [];
}

function matchingNode(nodes, id) {
  if (!id) return null;
  const matches = nodes.filter((node) => node.id === id || node.unit_id === id || node.id.split(":")[0] === id);
  return matches.find((node) => node.id === state.selectedNode) || matches.find((node) => node.id.endsWith(":deep")) || matches[0];
}

function selectGroundwater(id) {
  state.selectedNode = id;
  $("groundwater-select").value = id;
  renderGroundwaterChart();
  const unit = id.split(":")[0];
  for (const path of $("groundwater-map").querySelectorAll(".aquifer")) {
    const selected = path.dataset.unit === unit || path.dataset.unit === id;
    path.classList.toggle("selected", selected);
    if (path.hasAttribute("aria-pressed")) path.setAttribute("aria-pressed", selected);
  }
}

function renderMap() {
  const target = $("groundwater-map");
  const result = modes.annual.result;
  const nodes = result?.groundwater?.nodes || [];
  const aquifers = featureList(state.map?.aquifers);
  const watershed = featureList(state.map?.watershed);
  const facility = featureList(state.map?.facility).find((feature) => feature.geometry?.type === "Point");
  const points = [...aquifers, ...watershed].flatMap((feature) => polygons(feature.geometry).flat(2));
  if (facility) points.push(facility.geometry.coordinates);
  target.hidden = !aquifers.length || !points.length;
  target.replaceChildren();
  if (target.hidden) return;

  const lons = points.map((point) => point[0]);
  const lats = points.map((point) => point[1]);
  const west = Math.min(...lons);
  const south = Math.min(...lats);
  const longitudeFactor = Math.cos(south * Math.PI / 180);
  const width = 260;
  const height = 205;
  const mapWidth = (Math.max(...lons) - west) * longitudeFactor;
  const mapHeight = Math.max(...lats) - south;
  if (mapWidth <= 0 || mapHeight <= 0) {
    target.hidden = true;
    return;
  }
  const mapScale = Math.min((width - 20) / mapWidth, (height - 20) / mapHeight);
  const xOffset = (width - mapScale * mapWidth) / 2;
  const yOffset = (height + mapScale * mapHeight) / 2;
  const project = ([lon, lat]) => [xOffset + (lon - west) * longitudeFactor * mapScale, yOffset - (lat - south) * mapScale];
  const map = svgElement("svg", {viewBox: `0 0 ${width} ${height}`, role: "group", "aria-label": "Map of modeled El Paso aquifer units"});
  const pathFor = (feature) => polygons(feature.geometry).flatMap((polygon) => polygon.map((ring) => (
    `${ring.map((point, index) => `${index === 0 ? "M" : "L"}${project(point).map((coordinate) => coordinate.toFixed(2)).join(",")}`).join(" ")} Z`
  ))).join(" ");
  for (const feature of aquifers) {
    const id = feature.properties?.unit_id || feature.properties?.id || feature.id;
    const node = matchingNode(nodes, id);
    const shape = svgElement("path", {d: pathFor(feature), class: "aquifer", "fill-rule": "evenodd"});
    shape.dataset.unit = id || "";
    const name = feature.properties?.name || node?.name || id || "Modeled aquifer unit";
    shape.append(svgElement("title", {}, name));
    if (node) {
      shape.setAttribute("role", "button");
      shape.setAttribute("tabindex", "0");
      shape.setAttribute("aria-label", `Show ${name} groundwater response`);
      shape.setAttribute("aria-pressed", "false");
      const choose = () => selectGroundwater(matchingNode(nodes, id).id);
      shape.addEventListener("click", choose);
      shape.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          choose();
        }
      });
    }
    map.append(shape);
  }
  for (const feature of watershed) map.append(svgElement("path", {d: pathFor(feature), class: "watershed"}));
  if (facility) {
    const [cx, cy] = project(facility.geometry.coordinates);
    const point = svgElement("circle", {cx, cy, r: 4, class: "facility-point"});
    point.append(svgElement("title", {}, "Approximate facility location"));
    map.append(point);
  }
  const caption = ["Conceptual aquifer areas", watershed.length ? "Dashed watershed boundary" : "", facility ? "Dot marks the approximate facility" : ""];
  target.append(map, element("p", "map-caption", caption.filter(Boolean).join(" · ")));
  if (state.selectedNode) selectGroundwater(state.selectedNode);
}

const sourceFallbacks = [
  {label: "El Paso Water project questions and answers", url: "https://www.epwater.org/meta-and-water-qa"},
  {label: "El Paso Water 2023 utility source mix", url: "https://www.epwater.org/ep-water/uploads/24-25budget-book-final.pdf#page=23"},
  {label: "Meta El Paso project update", url: "https://datacenters.atmeta.com/2026/03/big-things-are-happening-el-paso/"},
  {label: "NASA POWER hourly weather", url: "https://power.larc.nasa.gov/docs/services/api/temporal/hourly/"},
];

function renderSources(sources) {
  const items = [];
  for (const {label, url} of sources) {
    if (!label || typeof url !== "string" || !url.startsWith("https://")) continue;
    const item = element("li");
    const link = element("a", null, label);
    link.href = url;
    item.append(link);
    items.push(item);
  }
  $("source-list").replaceChildren(...items);
  $("evidence").hidden = items.length === 0;
}

async function initialize() {
  const optionalMap = request("/api/map").catch(() => null);
  const optionalPreview = request("/api/preview").catch(() => null);
  request("/api/weather").then(renderWeather).catch(renderWeatherError);
  renderSources(sourceFallbacks);
  try {
    const config = await request("/api/config");
    if (config.sources?.length) renderSources(config.sources);
    for (const mode of Object.keys(modes)) {
      renderInputs(mode, config[mode]);
      if (config[mode].available === false) {
        $(`${mode}-form`).querySelector("[type=submit]").disabled = true;
        setStatus(mode, "The local model files are required to run annual scenarios. The idealized day is available.");
      } else {
        setStatus(mode, "Choose the inputs, then run the scenario.");
      }
    }
    if (state.active === "ideal") runScenario("ideal");
  } catch (error) {
    for (const mode of Object.keys(modes)) setStatus(mode, error.message, true);
    return;
  }
  optionalMap.then((data) => {
    state.map = data;
    renderMap();
  });
  const preview = await optionalPreview;
  if (preview && !modes.annual.busy && !modes.annual.result) {
    try {
      showResults("annual", preview.result || preview, true);
      if (modes.annual.parameters.available !== false) {
        setStatus("annual", "Saved reference shown. Run the annual scenario to apply your inputs.");
      }
    } catch (error) {
      setStatus("annual", error.message, true);
    }
  }
}

for (const mode of Object.keys(modes)) {
  const tab = $(`${mode}-tab`);
  tab.addEventListener("click", () => updateActiveMode(mode));
  tab.addEventListener("keydown", (event) => {
    if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      const next = event.key === "Home" ? "annual" : event.key === "End" ? "ideal" : mode === "annual" ? "ideal" : "annual";
      updateActiveMode(next, true);
    }
  });
  const form = $(`${mode}-form`);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    runScenario(mode);
  });
  form.addEventListener("input", () => showInputChanges(mode));
  document.querySelector(`[data-reset=${mode}]`).addEventListener("click", () => {
    for (const [key, value] of Object.entries(modes[mode].parameters.defaults)) {
      const input = $(`${mode}-${key}`);
      if (!input) continue;
      input.value = value;
      input.dispatchEvent(new Event("input"));
    }
    showInputChanges(mode);
  });
  document.querySelector(`[data-export=${mode}]`).addEventListener("click", () => downloadResult(mode));
}
$("groundwater-select").addEventListener("change", (event) => selectGroundwater(event.target.value));
let resizeFrame;
window.addEventListener("resize", () => {
  cancelAnimationFrame(resizeFrame);
  resizeFrame = requestAnimationFrame(redrawVisibleCharts);
});
initialize();
