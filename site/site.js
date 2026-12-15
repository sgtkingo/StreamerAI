const languageButton = document.getElementById("lang");
const translations = Array.from(
  document.querySelectorAll("[data-en]"),
  (el) => [el, el.textContent],
);
function language(lang) {
  document.documentElement.lang = lang;
  document.title =
    lang === "cs"
      ? "StreamerAI — Vaše domácí kino"
      : "StreamerAI — Your home cinema";
  for (const [el, cs] of translations)
    el.textContent = lang === "cs" ? cs : el.dataset.en;
  languageButton.textContent = lang === "cs" ? "EN" : "CS";
  languageButton.setAttribute(
    "aria-label",
    lang === "cs" ? "Switch to English" : "Přepnout do češtiny",
  );
  document.dispatchEvent(new Event("language"));
}
languageButton.onclick = () =>
  language(document.documentElement.lang === "cs" ? "en" : "cs");
language(
  navigator.language.startsWith("cs") || navigator.language.startsWith("sk")
    ? "cs"
    : "en",
);

// Keep the bundled release links if the GitHub API is offline or rate-limited.
async function updateDownloads() {
  const response = await fetch(
    "https://api.github.com/repos/sgtkingo/StreamerAI/releases/latest",
    { credentials: "omit", referrerPolicy: "no-referrer" },
  );
  if (!response.ok) return;
  const release = await response.json();
  if (!/^v\d+\.\d+\.\d+$/.test(release.tag_name)) return;
  const version = release.tag_name.slice(1);
  const links = Array.from(document.querySelectorAll("[data-artifact]"));
  const names = links.map((link) =>
    link.dataset.artifact.replace("VERSION", version),
  );
  if (
    !names.every((name) => release.assets.some((asset) => asset.name === name))
  )
    return;
  document.getElementById("version").textContent = release.tag_name;
  links.forEach((link, index) => {
    link.href =
      "https://github.com/sgtkingo/StreamerAI/releases/download/" +
      release.tag_name +
      "/" +
      names[index];
  });
}
updateDownloads().catch(() => {});
