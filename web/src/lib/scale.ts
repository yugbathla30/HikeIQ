/** Round values between two limits, about `count` of them. */
export function ticks(low: number, high: number, count: number) {
  const span = high - low;
  if (!(span > 0) || count < 1) return [low];
  const rough = span / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= rough) ?? rough;
  const values = [];
  for (let v = Math.ceil(low / step - 1e-9) * step; v <= high + step * 1e-6; v += step) {
    // Adding zero turns -0 into 0.
    values.push(Math.round(v / step) * step + 0);
  }
  return values;
}

/** Index of the sample nearest to a distance along the route. */
export function nearest(d: number[], target: number) {
  let low = 0;
  let high = d.length - 1;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (d[mid] < target) low = mid;
    else high = mid;
  }
  return target - d[low] <= d[high] - target ? low : high;
}

/** At most `max` samples from a range, always with both ends. */
export function thin(from: number, to: number, max: number) {
  const step = Math.max(1, (to - from) / max);
  const out = [];
  for (let i = from; i < to; i += step) out.push(Math.round(i));
  out.push(to);
  return out;
}
