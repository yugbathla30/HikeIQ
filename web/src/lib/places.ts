export interface Place {
  id: number;
  name: string;
  region: string;
  lat: number;
  lon: number;
}

/** Places by name, from Open-Meteo's search over GeoNames. */
export async function findPlaces(name: string): Promise<Place[]> {
  const query = new URLSearchParams({ name, count: '5', language: 'en' });
  const response = await fetch(`https://geocoding-api.open-meteo.com/v1/search?${query}`);
  if (!response.ok) throw new Error(`place search ${response.status}`);
  const { results = [] } = await response.json();
  return results.map(
    (r: { id: number; name: string; admin1?: string; country?: string; latitude: number; longitude: number }) => ({
      id: r.id,
      name: r.name,
      region: [r.admin1, r.country].filter(Boolean).join(', '),
      lat: r.latitude,
      lon: r.longitude,
    }),
  );
}
