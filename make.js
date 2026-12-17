#!/usr/bin/env -S deno run --allow-read --allow-write --allow-env --allow-net --allow-run --allow-sys
// Usage: ./make.js command. Use -l to list commands.
// This is a set of tasks for building and testing Vimium in development.
import * as fs from "@std/fs";
import * as path from "@std/path";
import * as drake from "drake";
// We use a vendored version of shoulda, rather than jsr:@philc/shoulda, because tests import it
// directly without a package manager.
import * as shoulda from "./tests/vendor/shoulda.js";
import JSON5 from "json5";

const projectPath = new URL(".", import.meta.url).pathname;

async function shell(procName, argsArray = []) {
  // NOTE(philc): Does drake's `sh` function work on Windows? If so, that can replace this function.
  if (Deno.build.os == "windows") {
    // if win32, prefix arguments with "/c {original command}"
    // e.g. "mkdir c:\git\vimium" becomes "cmd.exe /c mkdir c:\git\vimium"
    argsArray.unshift("/c", procName);
    procName = "cmd.exe";
  }
  const command = new Deno.Command(procName, {
    args: argsArray,
    stdout: "inherit",
    stderr: "inherit",
  });
  const status = await command.output();
  if (!status.success) {
    throw new Error(`${procName} ${argsArray} exited with status ${status.code}`);
  }
}

// manifest.json holds keys for both Chrome and Firefox, so that it loads unpacked in both during
// development. These two functions return a copy of it with only the keys for one browser, for its
// store build.

function createChromeManifest(manifest) {
  manifest = structuredClone(manifest);
  delete manifest.background.scripts;
  delete manifest.browser_specific_settings;
  if (manifest.action) {
    delete manifest.action.default_area;
  }
  return manifest;
}

function createFirefoxManifest(manifest) {
  manifest = structuredClone(manifest);

  if (manifest.permissions) {
    manifest.permissions = manifest.permissions.filter((p) => p != "favicon");
  }
  delete manifest.background.service_worker;

  // Firefox supports SVG icons.
  Object.assign(manifest, {
    "icons": {
      "16": "icons/icon.svg",
      "32": "icons/icon.svg",
      "48": "icons/icon.svg",
      "64": "icons/icon.svg",
      "96": "icons/icon.svg",
      "128": "icons/icon.svg",
    },
  });

  if (manifest.action) {
    Object.assign(manifest.action, {
      "default_icon": "icons/icon.svg",
    });
  }

  return manifest;
}

async function parseManifestFile() {
  // Chrome's manifest.json supports JavaScript comment syntax. However, the Chrome Store rejects
  // manifests with JavaScript comments in them! So here we use the JSON5 library, rather than JSON
  // library, to parse our manifest.json and remove its comments.
  return JSON5.parse(await Deno.readTextFile("./manifest.json"));
}

async function checkForCommonBuildIssues() {
  // Ensure the version number is properly formed.
  const manifest = await parseManifestFile();
  const version = manifest["version"];
  const versionRegexp = /^\d\.\d+\.\d+$/;
  if (!versionRegexp.test(version)) {
    throw new Error(`The version string "${version}" is malformed.`);
  }

  // Ensure debug logging is turned off.
  const text = await Deno.readTextFile("./lib/utils.js");
  if (!text.includes("debug: false")) {
    throw new Error(
      "It looks like debug logging is turned on in lib/utils.js. " +
        "It should be off in builds for the store.",
    );
  }
}

// Verify all files referenced in the manifest are present in dist.
async function checkFilesFromManifestArePresent(manifest) {
  const missing = [];

  for (const file of getPathsFromManifest(manifest)) {
    const exists = await fs.exists(path.join("dist/vimium", file));
    if (!exists) {
      missing.push(file);
    }
  }

  if (missing.length > 0) {
    const msg = "These files are referenced in manifest.json but missing from the build:\n" +
      missing.map((f) => `  ${f}`).join("\n");
    throw new Error(msg);
  }
}

// Returns all file paths referenced in a parsed manifest object, excluding glob patterns.
function getPathsFromManifest(manifest) {
  let files = [];

  files = files.concat(Object.values(manifest.icons));

  if (manifest.background.service_worker) {
    files.push(manifest.background.service_worker);
  }

  if (manifest.background.scripts) {
    files = files.concat(manifest.background.scripts);
  }

  if (manifest.options_ui?.page) {
    files.push(manifest.options_ui.page);
  }
  if (manifest.action?.default_popup) {
    files.push(manifest.action.default_popup);
  }

  // The shape of the default_icon structure is different in Chrome vs. Firefox.
  const icon = manifest.action?.default_icon;
  if (typeof icon === "string") {
    files.push(icon);
  } else if (icon) {
    files = files.concat(Object.values(icon));
  }

  for (const script of manifest.content_scripts) {
    if (script.js) {
      files = files.concat(script.js);
    }
    if (script.css) {
      files = files.concat(script.css);
    }
  }

  for (const obj of manifest.web_accessible_resources || []) {
    for (const resource of (obj.resources)) {
      // Skip files with glob patterns.
      if (resource.includes("*")) {
        continue;
      }
      files.push(resource);
    }
  }

  if (files.some((f) => f == null)) {
    throw new Error("manifest.json is missing a path that was expected by getPathsFromManifest");
  }
  // Remove duplicates.
  return Array.from(new Set(files)).sort();
}

// Builds a zip file for submission to the Chrome and Firefox stores. The output is in dist/.
async function buildStorePackage() {
  await checkForCommonBuildIssues();

  const excludeList = [
    "*.md",
    ".*",
    "CREDITS",
    "MIT-LICENSE.txt",
    "dist",
    "make.js",
    "deno.json",
    "deno.lock",
    "tests",
  ];

  const manifest = await parseManifestFile();
  const chromeManifest = createChromeManifest(manifest);
  const firefoxManifest = createFirefoxManifest(manifest);
  const rsyncOptions = ["-r", ".", "dist/vimium"].concat(
    ...excludeList.map((item) => ["--exclude", item]),
  );
  const version = manifest["version"];
  const writeDistManifest = async (manifest) => {
    await Deno.writeTextFile("dist/vimium/manifest.json", JSON.stringify(manifest, null, 2));
  };
  // cd into "dist/vimium" before building the zip, so that the files in the zip don't each have the
  // path prefix "dist/vimium".
  // --filesync ensures that files in the archive which are no longer on disk are deleted. It's
  // equivalent to removing the zip file before the build.
  const zipCommand = "cd dist/vimium && zip -r --filesync ";

  await shell("rm", ["-rf", "dist/vimium"]);
  await shell("mkdir", [
    "-p",
    "dist/vimium",
    "dist/chrome-canary",
    "dist/chrome-store",
    "dist/firefox",
  ]);
  await shell("rsync", rsyncOptions);

  await checkFilesFromManifestArePresent(chromeManifest);

  // Build the Firefox / Mozilla Addons store package.
  await writeDistManifest(firefoxManifest);
  // Exclude PNG icons from the Firefox build, because we use the SVG directly.
  await shell("bash", [
    "-c",
    `${zipCommand} ../firefox/vimium-light-firefox-${version}.zip . -x icons/*.png`,
  ]);

  await checkFilesFromManifestArePresent(firefoxManifest);

  // Build the Chrome Store package.
  await writeDistManifest(chromeManifest);
  await shell("bash", [
    "-c",
    `${zipCommand} ../chrome-store/vimium-light-chrome-store-${version}.zip .`,
  ]);

  // Build the Chrome Store dev package.
  await writeDistManifest(Object.assign({}, chromeManifest, {
    name: "Vimium light Canary",
    description: "This is the development branch of Vimium light (it is beta software).",
  }));
  await shell("bash", [
    "-c",
    `${zipCommand} ../chrome-canary/vimium-light-canary-${version}.zip .`,
  ]);
}

async function runUnitTests() {
  // Import every test file.
  const dir = path.join(projectPath, "tests/unit_tests");
  const files = Array.from(Deno.readDirSync(dir)).map((f) => f.name).sort();
  for (const f of files) {
    if (f.endsWith("_test.js")) {
      await import(path.join(dir, f));
    }
  }

  return await shoulda.run();
}

drake.desc("Run unit tests");
drake.task("test-unit", [], async () => {
  const success = await runUnitTests();
  if (!success) {
    drake.abort("test-unit failed");
  }
});

drake.desc("Run unit tests");
drake.task("test", ["test-unit"]);

// The e2e harness is imported lazily, so that tasks which don't need it don't pay for its imports.
async function runE2ETests(testNameFilter) {
  const e2e = await import("./tests/e2e_tests/harness.js");
  const dir = path.join(projectPath, "tests/e2e_tests");
  const files = Array.from(Deno.readDirSync(dir)).map((f) => f.name).sort();
  for (const f of files) {
    if (f.endsWith("_test.js")) {
      await import(path.join(dir, f));
    }
  }
  try {
    return await shoulda.run(testNameFilter);
  } finally {
    await e2e.closeHarness();
  }
}

drake.desc("Run end-to-end tests in headless Chrome.");
drake.task("test-e2e", [], async () => {
  const success = await runE2ETests(drake.env("filter"));
  if (!success) {
    drake.abort("test-e2e failed");
  }
});

// Runs a script against the real extension using the e2e harness. This is mainly for agents
// reproducing bug reports, without first having to add a test to this repo. The script, given as
// `file=<path>`, must export a `run` function, which receives a fresh tab:
//
//   export async function run(tab, harness) {
//     await tab.load(`<a href="/fixtures/link_destination.html">link</a>`);
//     await tab.keys("f");
//     return await tab.hintMarkers();
//   }
//
// Whatever `run` returns is printed as JSON.
drake.desc("Run a script with the e2e harness and print its return value. Usage: file=<path>");
drake.task("run-test-script", [], async () => {
  const file = drake.env("file");
  if (!file) {
    drake.abort("Usage: ./make.js run-test-script file=<path to script>");
  }
  const script = await import(path.toFileUrl(path.resolve(Deno.cwd(), file)).href);
  const e2e = await import("./tests/e2e_tests/harness.js");
  try {
    const harness = await e2e.getHarness();
    const result = await script.run(await harness.newTab(), harness);
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await e2e.closeHarness();
  }
});

drake.desc("Format and lint everything, applying automatic fixes");
drake.task("fix", [], async () => {
  await shell("dprint", ["fmt"]);
  await shell("deno", ["lint", "--fix"]);
});

drake.desc("Check code formatting and lint issues, without changing any files");
drake.task("check", [], async () => {
  await shell("dprint", ["check"]);
  await shell("deno", ["lint"]);
});

drake.desc(
  "Builds a zip file for submission to the Chrome and Firefox stores. The output is in dist/",
);
drake.task("package", [], async () => {
  await buildStorePackage();
});

drake.desc("Enable the git hooks in .githooks, e.g. the pre-push hook which runs `check`");
drake.task("install-hooks", [], async () => {
  await shell("git", ["config", "core.hooksPath", ".githooks"]);
});

drake.run();
