import {
  WeatherLocationSchema,
  type WeatherLocation,
} from "@streamer-ai/contracts";

export function requestDeviceLocation(
  timeZone: string,
  label: string,
  success: (location: WeatherLocation) => void,
  fail: (message?: string) => void,
) {
  type Coordinates = Pick<WeatherLocation, "latitude" | "longitude">;
  const receive = ({ latitude, longitude }: Coordinates) => {
    const location = WeatherLocationSchema.safeParse({
      id: "device-location",
      label,
      latitude: Math.round(latitude * 100) / 100,
      longitude: Math.round(longitude * 100) / 100,
      timezone: timeZone,
    });
    if (location.success) success(location.data);
    else fail();
  };
  const native = (
    window as Window & {
      streamerDeviceLocation?: {
        locate: () => Promise<Coordinates | { error: string }>;
      };
    }
  ).streamerDeviceLocation;
  try {
    if (native) {
      void native.locate().then(
        (result) => {
          if ("error" in result) fail(result.error);
          else receive(result);
        },
        () => fail(),
      );
    } else if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (position) => receive(position.coords),
        () => fail(),
        { enableHighAccuracy: false, timeout: 10_000, maximumAge: 15 * 60_000 },
      );
    } else fail();
  } catch {
    fail();
  }
}
