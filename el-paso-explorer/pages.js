// Copyright © 2026 Jonathan Frame and project contributors
"use strict";

// GitHub Pages has no application server. This bridge preserves the local
// explorer's small JSON API while running the Python model in Web Workers.
(() => {
  const scriptUrl = document.currentScript?.src || document.baseURI;
  const assetBase = new URL(".", scriptUrl);
  const staticFiles = new Map([
    ["/api/config", "config.json"],
    ["/api/map", "map.json"],
    ["/api/preview", "preview.json"],
    ["/api/weather", "weather.json"],
  ]);
  const staticRequests = new Map();
  const annualJobs = new Map();
  const annualJobOrder = [];
  const clients = new Map();
  let activeAnnualJob = null;
  let nextRequestId = 1;

  function apiPath(path) {
    const pathname = new URL(String(path), document.baseURI).pathname;
    const marker = pathname.lastIndexOf("/api/");
    return marker >= 0 ? pathname.slice(marker) : pathname;
  }

  function objectPayload(payload) {
    if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
      throw new Error("Enter a set of scenario settings.");
    }
    return payload;
  }

  function identifier(prefix) {
    if (globalThis.crypto?.randomUUID) return `${prefix}-${crypto.randomUUID()}`;
    return `${prefix}-${Date.now().toString(36)}-${nextRequestId++}`;
  }

  async function staticJson(filename) {
    if (!staticRequests.has(filename)) {
      const request = fetch(new URL(filename, assetBase), {cache: "no-cache"})
        .then(async (response) => {
          if (!response.ok) throw new Error(`${filename} returned ${response.status}`);
          try {
            return await response.json();
          } catch {
            throw new Error(`${filename} is not valid JSON`);
          }
        })
        .catch((error) => {
          staticRequests.delete(filename);
          throw new Error(`The explorer could not load ${filename}. Reload the page and try again.`, {cause: error});
        });
      staticRequests.set(filename, request);
    }
    return staticRequests.get(filename);
  }

  class WorkerClient {
    constructor(role) {
      this.role = role;
      this.worker = null;
      this.pending = new Map();
    }

    async request(action, payload, progress) {
      const worker = this.ensureWorker();
      const id = identifier(this.role);
      return new Promise((resolve, reject) => {
        this.pending.set(id, {resolve, reject, progress});
        try {
          worker.postMessage({id, action, payload});
        } catch (error) {
          this.pending.delete(id);
          reject(new Error("The browser simulation could not start. Try the scenario again.", {cause: error}));
        }
      });
    }

    ensureWorker() {
      if (this.worker) return this.worker;
      const worker = new Worker(new URL("solver-worker.js", assetBase), {
        type: "module",
        name: `el-paso-${this.role}`,
      });
      worker.addEventListener("message", (event) => this.onMessage(worker, event));
      worker.addEventListener("error", (event) => {
        event.preventDefault();
        this.failWorker(worker, "The browser model could not start. Check your connection, then try again.");
      });
      worker.addEventListener("messageerror", () => {
        this.failWorker(worker, "The browser model returned unreadable data. Try the scenario again.");
      });
      this.worker = worker;
      return worker;
    }

    onMessage(worker, event) {
      if (worker !== this.worker) return;
      let message = event.data;
      if (typeof message === "string") {
        try {
          message = JSON.parse(message);
        } catch {
          this.failWorker(worker, "The browser model returned unreadable data. Try the scenario again.");
          return;
        }
      }
      const pending = message && this.pending.get(message.id);
      if (!pending) return;
      if (message.kind === "progress") {
        pending.progress?.(message);
        return;
      }
      this.pending.delete(message.id);
      if (message.kind === "result") {
        pending.resolve(message.result);
      } else {
        pending.reject(new Error(message.error || "The simulation could not finish. Try again."));
      }
      if (message.fatal) this.failWorker(worker, message.error, false);
    }

    failWorker(worker, message, rejectPending = true) {
      if (worker !== this.worker) return;
      worker.terminate();
      this.worker = null;
      if (rejectPending) {
        for (const {reject} of this.pending.values()) reject(new Error(message));
        this.pending.clear();
      }
    }
  }

  function client(role) {
    if (!clients.has(role)) clients.set(role, new WorkerClient(role));
    return clients.get(role);
  }

  function rememberAnnualJob(jobId, job) {
    while (annualJobOrder.length >= 3) {
      const expired = annualJobOrder.shift();
      annualJobs.delete(expired);
    }
    annualJobOrder.push(jobId);
    annualJobs.set(jobId, job);
  }

  function startAnnual(payload) {
    if (activeAnnualJob && annualJobs.get(activeAnnualJob)?.status === "running") {
      throw new Error("An annual simulation is already running. Wait for it to finish before starting another.");
    }
    const jobId = identifier("annual-job");
    const job = {status: "running", phase: "Loading the browser model"};
    rememberAnnualJob(jobId, job);
    activeAnnualJob = jobId;

    client("annual").request("annual", payload, (progress) => {
      if (annualJobs.get(jobId)?.status !== "running") return;
      Object.assign(job, {
        phase: progress.phase,
        completed_hours: progress.completed_hours,
        total_hours: progress.total_hours,
      });
    }).then((result) => {
      Object.assign(job, {status: "done", result});
    }).catch((error) => {
      Object.assign(job, {
        status: "error",
        error: error.message || "The annual simulation could not finish. Try the scenario again.",
      });
    }).finally(() => {
      if (activeAnnualJob === jobId) activeAnnualJob = null;
    });
    return {job_id: jobId};
  }

  async function pagesRequest(path, payload) {
    const route = apiPath(path);
    const filename = staticFiles.get(route);
    if (filename) return staticJson(filename);
    if (route === "/api/ideal") {
      return client("ideal").request("ideal", objectPayload(payload));
    }
    if (route === "/api/annual") return startAnnual(objectPayload(payload));
    if (route.startsWith("/api/annual/")) {
      const jobId = decodeURIComponent(route.slice("/api/annual/".length));
      const job = annualJobs.get(jobId);
      if (!job) throw new Error("This run is no longer available. Run the scenario again.");
      return {...job};
    }
    throw new Error("Page not found.");
  }

  window.elPasoPagesRequest = pagesRequest;
})();
