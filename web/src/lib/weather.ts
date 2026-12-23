export interface Hour {
  /** Local hour of the day. */
  hour: number;
  temperature: number;
  rainChance: number | null;
  rain: number;
  gust: number;
  code: number;
}

export const FORECAST_DAYS = 16;

/** Hourly forecast for one day at one place and height, from Open-Meteo. */
export async function forecast(lat: number, lon: number, metres: number, date: string, signal?: AbortSignal) {
  const query = new URLSearchParams({
    latitude: lat.toFixed(3),
    longitude: lon.toFixed(3),
    elevation: String(Math.round(metres)),
    hourly: 'temperature_2m,precipitation_probability,precipitation,wind_gusts_10m,weather_code',
    timezone: 'auto',
    start_date: date,
    end_date: date,
  });
  const response = await fetch(`https://api.open-meteo.com/v1/forecast?${query}`, { signal });
  if (!response.ok) throw new Error(`forecast ${response.status}`);
  const { hourly } = await response.json();
  return (hourly.time as string[]).map((time, i): Hour => ({
    hour: Number(time.slice(11, 13)),
    temperature: hourly.temperature_2m[i],
    rainChance: hourly.precipitation_probability[i],
    rain: hourly.precipitation[i],
    gust: hourly.wind_gusts_10m[i],
    code: hourly.weather_code[i],
  }));
}

/** WMO weather codes in plain words. */
export function sky(code: number) {
  if (code >= 95) return 'Thunderstorm';
  if (code >= 85) return 'Snow showers';
  if (code >= 80) return 'Showers';
  if (code >= 71 && code <= 77) return 'Snow';
  if (code === 66 || code === 67 || code === 56 || code === 57) return 'Freezing rain';
  if (code >= 61) return 'Rain';
  if (code >= 51) return 'Drizzle';
  if (code >= 45) return 'Fog';
  if (code === 3) return 'Overcast';
  if (code === 2) return 'Part cloud';
  return 'Clear';
}
