export function dataDate(meta: { run_id: string; run_end: string | null }) {
  const iso = meta.run_end ?? meta.run_id.slice(0, 10);
  return new Date(iso).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
}
