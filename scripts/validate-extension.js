const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
const errors = [];

function requireFile(file, where) {
  if (!fs.existsSync(path.join(root, file))) {
    errors.push(`${where} points at missing file ${file}`);
  }
}

function filesIn(directory) {
  return fs.readdirSync(path.join(root, directory), { withFileTypes: true }).flatMap((entry) => {
    const relative = path.join(directory, entry.name);
    return entry.isDirectory() ? filesIn(relative) : [relative];
  });
}

for (const icon of Object.values({ ...manifest.icons, ...manifest.action.default_icon })) {
  requireFile(icon, "icons");
}

requireFile(manifest.action.default_popup, "action.default_popup");
requireFile(manifest.background.service_worker, "background.service_worker");

for (const [index, entry] of manifest.content_scripts.entries()) {
  for (const file of entry.js) {
    requireFile(file, `content_scripts[${index}]`);
  }

  // every content script needs host access for the pages it is injected into
  for (const match of entry.matches) {
    if (!manifest.host_permissions.includes(match)) {
      errors.push(`content_scripts[${index}] matches ${match} without a host permission`);
    }
  }
}

// platform scripts lean on the core, so it has to be injected everywhere they
// are. main world scripts get a separate global scope and stand alone
const [coreEntry, ...platformEntries] = manifest.content_scripts;
for (const entry of platformEntries.filter((candidate) => candidate.world !== "MAIN")) {
  for (const match of entry.matches) {
    if (!coreEntry.matches.includes(match)) {
      errors.push(`${match} gets ${entry.js.join(", ")} without the core bundle`);
    }
  }
}

// sites the user enables get the core bundle plus the skips table, whose
// self-hosted entries (jellyfin) detect themselves on any address
const { siteScriptFiles } = require("../src/shared/settings.js");
const expectedSiteFiles = [...coreEntry.js, "src/content/skips.js"];
if (JSON.stringify(siteScriptFiles) !== JSON.stringify(expectedSiteFiles)) {
  errors.push(`siteScriptFiles must be ${JSON.stringify(expectedSiteFiles)}`);
}

const workerDir = path.dirname(manifest.background.service_worker);
const workerSource = fs.readFileSync(path.join(root, manifest.background.service_worker), "utf8");
const workerImports = [];
for (const [, list] of workerSource.matchAll(/importScripts\(([^)]*)\)/g)) {
  for (const [, file] of list.matchAll(/"([^"]+)"/g)) {
    requireFile(path.join(workerDir, file), "importScripts");
    workerImports.push(path.posix.join(workerDir, file));
  }
}

// firefox loads background.scripts instead of the worker, so both must load the same files in order
const firefoxScripts = [...workerImports, manifest.background.service_worker];
if (JSON.stringify(manifest.background.scripts) !== JSON.stringify(firefoxScripts)) {
  errors.push(`background.scripts must be ${JSON.stringify(firefoxScripts)}`);
}

const popupDir = path.dirname(manifest.action.default_popup);
const popupHtml = fs.readFileSync(path.join(root, manifest.action.default_popup), "utf8");
for (const [, file] of popupHtml.matchAll(/(?:src|href)="([^"]+)"/g)) {
  requireFile(path.join(popupDir, file), "popup.html");
}

for (const file of filesIn("src").filter((file) => file.endsWith(".js"))) {
  try {
    new vm.Script(fs.readFileSync(path.join(root, file), "utf8"), { filename: file });
  } catch (error) {
    errors.push(`${file}: ${error.message}`);
  }
}

if (errors.length) {
  console.error(errors.map((error) => `- ${error}`).join("\n"));
  process.exit(1);
}

console.log("extension manifest and sources look valid");
