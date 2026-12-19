#!/usr/bin/env node
import { watch } from "node:fs";
import { parseArgs } from "node:util";
import {
  buildProject,
  createProject,
  prepareContribution,
  readProject,
  testProject,
} from "./project.mjs";

const usage = `streamer-ai create <id> [--author NAME] [--endpoint URL] [--category subtitle|metadata]
streamer-ai validate
streamer-ai test [--health-response FILE]
streamer-ai dev [--once]
streamer-ai build
streamer-ai publish [--marketplace PATH] [--update]

Run other commands inside the created folder. Publish prepares local files for a pull request.`;

const string = { type: "string" };
const optionsFor = {
  create: { author: string, endpoint: string, category: string },
  validate: {},
  test: { "health-response": string },
  dev: { once: { type: "boolean" } },
  build: {},
  publish: { marketplace: string, update: { type: "boolean" } },
};

function run(command, options) {
  const service = readProject();
  if (command === "validate") {
    console.log("Valid manifest and adapter.");
    return;
  }
  const bytes = testProject(service, options["health-response"]);
  if (command === "test") {
    console.log("Passed local service checks. No requests were sent.");
    return;
  }
  console.log(buildProject(service, bytes));
  if (command === "publish") {
    const file = prepareContribution(service, bytes, options);
    console.log(
      "Prepared " +
        file +
        ". Open a pull request with your source, tag, license, privacy notes and test steps. No files were uploaded.",
    );
  }
}

function main([command, ...args]) {
  if (!command || command === "--help" || command === "-h")
    return console.log(usage);
  if (!Object.hasOwn(optionsFor, command)) throw new Error(usage);
  const { values, positionals } = parseArgs({
    args,
    options: optionsFor[command],
    allowPositionals: true,
  });
  if (positionals.length !== (command === "create" ? 1 : 0))
    throw new Error(usage);
  if (command === "create") {
    const [id] = positionals;
    createProject(id, values);
    console.log(
      "Created " +
        id +
        ". Edit manifest.json and adapter.json, then run streamer-ai test in that folder.",
    );
    return;
  }
  if (command !== "dev" || values.once) return run(command, values);

  function rebuild() {
    try {
      run(command, values);
    } catch (error) {
      console.error(error.message);
    }
  }
  let timer;
  watch(".", (_, file) => {
    if (!file || ["manifest.json", "adapter.json"].includes(file)) {
      clearTimeout(timer);
      timer = setTimeout(rebuild, 120);
    }
  });
  console.log("Watching manifest.json and adapter.json. Press Ctrl+C to stop.");
  rebuild();
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
