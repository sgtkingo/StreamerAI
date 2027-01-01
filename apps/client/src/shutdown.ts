import { ipcRenderer } from "electron";

// Keep this in the isolated preload so it works in both the server chooser
// and the player, including fullscreen. The main process owns the deadline.
if (process.isMainFrame)
  ipcRenderer.once("client:shutdown", (_event, duration: number) => {
    if (!document.body) return;
    const screen = document.createElement("dialog");
    Object.assign(screen.style, {
      position: "fixed",
      inset: "0",
      width: "100%",
      height: "100%",
      maxWidth: "none",
      maxHeight: "none",
      padding: "0",
      margin: "0",
      border: "0",
      background: "#000",
      display: "grid",
      placeItems: "center",
    });
    screen.addEventListener("cancel", (event) => event.preventDefault());
    document.body.append(screen);
    screen.showModal();
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 64 64");
    svg.setAttribute("width", "72");
    svg.setAttribute("height", "72");
    const icon = document.createElementNS(svg.namespaceURI, "path");
    icon.setAttribute("d", "M32 6v24 M18 14a23 23 0 1 0 28 0");
    icon.setAttribute("stroke", "#ff3042");
    icon.setAttribute("stroke-width", "5");
    icon.setAttribute("stroke-linecap", "round");
    icon.setAttribute("fill", "none");
    svg.append(icon);
    screen.append(svg);
    screen.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: duration * 0.4,
      easing: "ease-out",
    });
    svg.animate(
      [
        { opacity: 0, transform: "scale(.8)" },
        { opacity: 1, transform: "scale(1)", offset: 0.35 },
        { opacity: 1, transform: "scale(.88)", offset: 0.65 },
        { opacity: 0, transform: "scale(.08)" },
      ],
      { duration: duration * 0.88, fill: "forwards", easing: "ease-in-out" },
    );
  });
