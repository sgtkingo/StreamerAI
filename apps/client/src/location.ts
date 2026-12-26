import { t } from "./i18n.js";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const script = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Device
$watcher = New-Object System.Device.Location.GeoCoordinateWatcher
try {
  $watcher.Start($true)
  $elapsed = [Diagnostics.Stopwatch]::StartNew()
  do {
    if ($watcher.Permission -eq 'Denied') { throw 'WINDOWS_LOCATION_DENIED' }
    $location = $watcher.Position.Location
    if (-not $location.IsUnknown) {
      @{ latitude = [Math]::Round($location.Latitude, 2); longitude = [Math]::Round($location.Longitude, 2) } | ConvertTo-Json -Compress
      return
    }
    if ($watcher.Status -eq 'Disabled') { break }
    Start-Sleep -Milliseconds 200
  } while ($elapsed.Elapsed.TotalSeconds -lt 12)
  throw 'WINDOWS_LOCATION_UNAVAILABLE'
} finally { $watcher.Stop() }
`;

export async function windowsLocation(): Promise<{
  latitude: number;
  longitude: number;
}> {
  try {
    const { stdout } = await run(
      join(
        process.env.SystemRoot || "C:\\Windows",
        "System32",
        "WindowsPowerShell",
        "v1.0",
        "powershell.exe",
      ),
      [
        "-NoProfile",
        "-NonInteractive",
        "-EncodedCommand",
        Buffer.from(script, "utf16le").toString("base64"),
      ],
      { timeout: 16000, windowsHide: true, maxBuffer: 16384 },
    );
    const value: unknown = JSON.parse(stdout);
    if (
      typeof value !== "object" ||
      value === null ||
      !("latitude" in value) ||
      typeof value.latitude !== "number" ||
      !Number.isFinite(value.latitude) ||
      Math.abs(value.latitude) > 90 ||
      !("longitude" in value) ||
      typeof value.longitude !== "number" ||
      !Number.isFinite(value.longitude) ||
      Math.abs(value.longitude) > 180
    )
      throw new Error("Invalid location");
    return { latitude: value.latitude, longitude: value.longitude };
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "stderr" in error &&
      typeof error.stderr === "string" &&
      error.stderr.includes("WINDOWS_LOCATION_DENIED")
    )
      throw new Error(
        t(
          "Windows denied location access. Enable location services and desktop app access in Windows Privacy & security settings.",
        ),
      );
    throw new Error(
      t(
        "Windows could not determine your location. Check location services or search for your city instead.",
      ),
    );
  }
}
