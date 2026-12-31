const paths = {
  settings:
    "M10 2h4l.5 2.4 1.7.7 2-1.3 2.8 2.8-1.3 2 .7 1.7L23 11v2l-2.6.7-.7 1.7 1.3 2-2.8 2.8-2-1.3-1.7.7L14 22h-4l-.5-2.4-1.7-.7-2 1.3L3 17.4l1.3-2-.7-1.7L1 13v-2l2.6-.7.7-1.7-1.3-2 2.8-2.8 2 1.3 1.7-.7ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0Z",
  install: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 7v10M7 12h10",
  reserve: "M5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16l-7-4-7 4ZM12 7v6M9 10h6",
  link: "M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7L12 5M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7L12 19",
  close: "M6 6l12 12M18 6 6 18",
  power: "M12 2v10M6 5a9 9 0 1 0 12 0",
  pause: "M8 5v14M16 5v14",
  back: "M20 12H4m7-7-7 7 7 7",
  copy: "M9 9h12v12H9zM15 5V3H3v12h2",
  wifi: "M2 8a16 16 0 0 1 20 0M5 12a11 11 0 0 1 14 0M8.5 16a5.5 5.5 0 0 1 7 0M12 20h.01",
  pair: "M3 3h6v6H3zM15 3h6v6h-6zM3 15h6v6H3zM15 15h3v3h3v3h-6zM12 3v3m0 6h3m6 0v3M3 12h3m6 3v6",
  disconnect: "M10 4H4v16h6M9 12h12m-5-5 5 5-5 5",
  household: "m3 10 9-7 9 7M5 9v12h14V9M9 21v-8h6v8",
  cloud: "M7 18h11a4 4 0 0 0 .4-8A6.5 6.5 0 0 0 6 8.5 4.8 4.8 0 0 0 7 18Z",
  profiles:
    "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M16 4a4 4 0 0 1 0 8m6 9v-2a4 4 0 0 0-3-3.9M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z",
  devices: "M3 4h18v13H3zM8 21h8m-4-4v4",
  cpu: "M7 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM9 9h6v6H9zM8 2v3m4-3v3m4-3v3M8 19v3m4-3v3m4-3v3M2 8h3m-3 4h3m-3 4h3M19 8h3m-3 4h3m-3 4h3",
  gpu: "M1 4h2v15M3 6h17a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H3m4 0v3h9v-3m-5-5.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Zm8 0a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Z",
  gauge:
    "M3 18a10 10 0 1 1 18 0M12 6v2M5 10l1.5 1M19 10l-1.5 1M13 14l3-6M14 16a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z",
  network: "M8 3h8v6H8zM12 9v4M5 17v-4h14v4M2 17h6v4H2zM16 17h6v4h-6z",
  connection:
    "M12 12v9m-4 0 4-9 4 9m-7-3h6M10 9a2 2 0 1 1 4 0 2 2 0 1 1-4 0M7 5a6 6 0 0 0 0 8m10-8a6 6 0 0 1 0 8M4 2a10 10 0 0 0 0 14M20 2a10 10 0 0 1 0 14",
  storage: "M3 13 6 4h12l3 9v7H3zM3 13h18M7 16h1m3 0h1",
  services: "M8 3v5m8-5v5M6 8h12v3a6 6 0 0 1-12 0V8Zm6 9v4",
  agent:
    "M12 3v4M5 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2ZM8 12v2m8-2v2m-6 3h4",
  backups: "M3 11a9 9 0 1 1 2.6 7M3 4v7h7m2-4v5l3 2",
  updates:
    "M20 11a8 8 0 0 0-14.3-4.9M4 13a8 8 0 0 0 14.3 4.9M5 3v4h4m10 14v-4h-4",
  security: "m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Zm-4 9 3 3 5-6",
  support:
    "M9 9a3 3 0 1 1 5 2c-2 1-2 2-2 3m0 3h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z",
  reports:
    "M8 6 6 3m10 3 2-3M8 9V8a4 4 0 0 1 8 0v1M6 9h12v5a6 6 0 0 1-12 0V9Zm6 0v11M3 9l3 2m12 0 3-2M3 14h3m12 0h3m-18 6 4-3m10 0 4 3",
  arrow: "M7 17 17 7M7 7h10v10",
  check: "m5 12 4 4L19 6",
  location:
    "M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  lock: "M7 10V7a5 5 0 0 1 10 0v3M5 10h14v11H5zM12 14v3",
  trash: "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7",
  download: "M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5",
  info: "M12 11v6m0-10h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z",
  captions:
    "M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM6 12h3m4 0h5M6 16h7m3 0h2",
  waveform: "M2 10v4m4-8v12m4-15v18m4-13v8m4-11v14m4-9v4",
  bolt: "M14 2 3 14h7l-1 8L21 9h-8Z",
  clock: "M12 7v5l3 2M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z",
  microphone:
    "M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0ZM5 10v1a7 7 0 0 0 14 0v-1M12 18v4M8 22h8",
  success: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM7.5 12l3 3 6-6",
  warning:
    "M10.3 4a2 2 0 0 1 3.4 0l8 14a2 2 0 0 1-1.7 3H4a2 2 0 0 1-1.7-3ZM12 9v5m0 3h.01",
  error: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 7v6m0 4h.01",
  offline:
    "m2 2 20 20M2 8q1.6-1.4 3.6-2.2M10 4.5Q16 3.6 22 8M5 12a11 11 0 0 1 4.6-2.5m5-.2q2.6.7 4.4 2.7M8.5 16a5 5 0 0 1 6.6-.4M12 20h.01",
  loading: "M21.5 12a9.5 9.5 0 1 1-9.5-9.5",
  user: "M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2",
  sliders:
    "M3 7h3m5 0h10M3 17h10m5 0h3M11 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0ZM18 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z",
  chart: "M4 20V10m8 10V4m8 16v-7",
  library: "M3 4h4v16H3zM10 4h3v16h-3zM16 5l3-1 3 15-3 1z",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6",
  play: "M6 4.6a1 1 0 0 1 1.5-.86l13 7.4a1 1 0 0 1 0 1.72l-13 7.4A1 1 0 0 1 6 19.4Z",
  fullscreen: "M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6",
  plus: "M5 12h14M12 5v14",
  forward: "M4 12h16m-7-7 7 7-7 7",
  enter: "M20 5v10H4m6-6-6 6 6 6",
  backspace: "M9 5h12v14H9l-7-7zM12 9l6 6m0-6-6 6",
  chevronRight: "m9 6 6 6-6 6",
  chevronDown: "m6 9 6 6 6-6",
  star: "m12 2 3.1 6.4 7 1-5.1 5 1.2 7-6.2-3.3-6.2 3.3 1.2-7-5.1-5 7-1z",
  sparkle:
    "M10 4c0 6-3 9-8 9 5 0 8 3 8 9 0-6 3-9 8-9-5 0-8-3-8-9Zm9-2v6m-3-3h6",
} as const;

export type IconName = keyof typeof paths;

export function Icon({
  name,
  size = 18,
  className = "ui-icon",
}: {
  name: IconName;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      className={className}
      data-icon={name}
      aria-hidden="true"
      focusable="false"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={name === "play" ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
