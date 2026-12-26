import type { Translate } from "../i18n";

// The server includes model names in these messages. Translate the known
// formats while preserving names and unrecognized provider diagnostics.
const formats: [RegExp, string][] = [
  [/^(.+) is installed and signed in\.$/, "{0} is installed and signed in."],
  [/^(.+) executable was not found\.$/, "{0} executable was not found."],
  [
    /^(.+) is not signed in or could not be checked\.$/,
    "{0} is not signed in or could not be checked.",
  ],
  [/^Ollama (.+) or newer is required\.$/, "Ollama {0} or newer is required."],
  [
    /^Install the approved model '(.+)' to enable local AI\.$/,
    "Install the approved model '{0}' to enable local AI.",
  ],
  [
    /^The (.+) API key returned a model list; generation access and quota are checked on use\.$/,
    "The {0} API key returned a model list; generation access and quota are checked on use.",
  ],
  [
    /^(.+) API key is stored; model access is checked on the first request\.$/,
    "{0} API key is stored; model access is checked on the first request.",
  ],
  [
    /^Configure a (.+) API key for this profile\.$/,
    "Configure a {0} API key for this profile.",
  ],
  [/^Activating (.+)…$/, "Activating {0}…"],
  [/^Active model · (.+)$/, "Active model · {0}"],
  [/^Preparing (.+) on (CPU|GPU)…$/, "Preparing {0} on {1}…"],
  [/^Testing (.+) with Ollama…$/, "Testing {0} with Ollama…"],
];

export function agentStatus(t: Translate, message: string) {
  for (const [pattern, source] of formats) {
    const matches = pattern.exec(message);
    if (matches) return t(source, ...matches.slice(1));
  }
  return t(message);
}
