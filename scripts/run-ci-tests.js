/**
 * Collect tests/*.test.js and pass the file list to node --test.
 * Node 20 on the deploy runner does not expand a quoted glob, and a
 * directory argument is not recursive on newer Node.
 */
const { readdirSync } = require("fs");
const { spawnSync } = require("child_process");
const path = require("path");

function collect(dir, files) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collect(full, files);
    else if (entry.name.endsWith(".test.js")) files.push(full);
  }
}

const files = [];
collect(path.join(__dirname, "..", "tests"), files);
files.sort();
if (!files.length) {
  console.error("No test files found under tests/");
  process.exit(1);
}

const result = spawnSync(process.execPath, ["--test", ...files], {
  stdio: "inherit",
});
process.exit(result.status == null ? 1 : result.status);
