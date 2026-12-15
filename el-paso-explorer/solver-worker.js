// Copyright © 2026 Jonathan Frame and project contributors
"use strict";

// Pyodide 0.29.5 is the maintained CPython 3.13 line. Its release lock pins
// NumPy and tzdata, keeping both browser workers on the same numerical runtime.
import {loadPyodide} from "https://cdn.jsdelivr.net/pyodide/v0.29.5/full/pyodide.mjs";

const PYODIDE_INDEX_URL = "https://cdn.jsdelivr.net/pyodide/v0.29.5/full/";
const MODEL_ARCHIVE_URL = new URL("model.zip", self.location.href);

const BOOTSTRAP = `
from pathlib import Path, PurePosixPath
import sys
import zipfile

archive_path = Path("/tmp/el-paso-model.zip")
model_root = Path("/el-paso")
model_root.mkdir(parents=True, exist_ok=True)
with zipfile.ZipFile(archive_path) as archive:
    for member in archive.infolist():
        relative = PurePosixPath(member.filename)
        if relative.is_absolute() or ".." in relative.parts:
            raise RuntimeError("model.zip contains an unsafe path")
    archive.extractall(model_root)
archive_path.unlink(missing_ok=True)

sys.path.insert(0, str(model_root / "src"))
from datacenter_h2o.el_paso_public import ElPasoPublicModel

__model = ElPasoPublicModel(Path("/el-paso/configs/reference/texas_el_paso_2023.toml"))
__configuration = __model.configuration()
if not __configuration.get("annual", {}).get("available", False):
    raise RuntimeError("The complete annual El Paso model is unavailable")
`;

const IDEAL = `
import json
request = json.loads(__request_json)
result = __model.ideal(request["payload"])
json.dumps(result, allow_nan=False, separators=(",", ":"))
`;

const ANNUAL = `
import json
from js import postMessage

request = json.loads(__request_json)
request_id = request["id"]

def report_progress(phase, completed_hours, total_hours):
    postMessage(json.dumps({
        "kind": "progress",
        "id": request_id,
        "phase": str(phase),
        "completed_hours": int(completed_hours),
        "total_hours": int(total_hours),
    }, separators=(",", ":")))

result = __model.annual(request["payload"], progress=report_progress)
json.dumps(result, allow_nan=False, separators=(",", ":"))
`;

let runtimePromise = null;
let busy = false;

function readablePythonError(error) {
  const text = String(error?.message || error || "").trim();
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  const last = lines.at(-1) || "";
  const match = last.match(/^(?:[A-Za-z_][\w.]*Error):\s*(.+)$/);
  return match?.[1] || "The simulation could not finish. Try the scenario again.";
}

function bootstrapError(error) {
  const text = String(error?.message || error || "");
  if (text.startsWith("model.zip")) return `${text} Reload the page and try again.`;
  return "The browser model could not be prepared. Check your connection, reload the page, and try again.";
}

async function initialize() {
  const pyodide = await loadPyodide({indexURL: PYODIDE_INDEX_URL});
  await pyodide.loadPackage(["numpy", "tzdata"]);
  const response = await fetch(MODEL_ARCHIVE_URL, {cache: "no-cache"});
  if (!response.ok) throw new Error(`model.zip could not be loaded (${response.status}).`);
  const archive = new Uint8Array(await response.arrayBuffer());
  pyodide.FS.mkdirTree("/tmp");
  pyodide.FS.writeFile("/tmp/el-paso-model.zip", archive);
  await pyodide.runPythonAsync(BOOTSTRAP);
  return pyodide;
}

function runtime() {
  if (!runtimePromise) runtimePromise = initialize();
  return runtimePromise;
}

self.addEventListener("message", async (event) => {
  const {id, action, payload} = event.data || {};
  if (typeof id !== "string" || !["annual", "ideal"].includes(action)) return;
  if (busy) {
    self.postMessage({kind: "error", id, error: "This browser model is already running. Try again when it finishes."});
    return;
  }
  busy = true;
  let pyodide;
  try {
    pyodide = await runtime();
  } catch (error) {
    runtimePromise = null;
    self.postMessage({kind: "error", id, error: bootstrapError(error), fatal: true});
    busy = false;
    return;
  }

  try {
    pyodide.globals.set("__request_json", JSON.stringify({id, payload}));
    const json = await pyodide.runPythonAsync(action === "annual" ? ANNUAL : IDEAL);
    self.postMessage({kind: "result", id, result: JSON.parse(json)});
  } catch (error) {
    self.postMessage({kind: "error", id, error: readablePythonError(error), fatal: false});
  } finally {
    pyodide.globals.delete("__request_json");
    busy = false;
  }
});
