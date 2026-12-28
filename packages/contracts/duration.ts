// Fixed cumulative buckets for the local Prometheus text endpoint.
export function duration(name: string, service?: "ads" | "stream") {
  const label = service ? `service="${service}"` : "";
  const suffix = service ? `{${label}}` : "";
  const bounds = [
    1,
    5,
    10,
    25,
    50,
    100,
    150,
    250,
    500,
    1000,
    2000,
    5000,
    Infinity,
  ];
  const counts = bounds.map(() => 0);
  let sum = 0,
    errors = 0;
  function observe(ms: number) {
    sum += ms;
    for (let i = bounds.length - 1; i >= 0 && bounds[i] >= ms; i--) counts[i]++;
  }
  return {
    observe,
    async measure<T>(run: () => Promise<T>) {
      const start = performance.now();
      try {
        return await run();
      } catch (error) {
        errors++;
        throw error;
      } finally {
        observe(performance.now() - start);
      }
    },
    text() {
      return (
        [
          `# TYPE ${name}_seconds histogram`,
          ...bounds.map(
            (ms, i) =>
              `${name}_seconds_bucket{${label ? label + "," : ""}le="${ms === Infinity ? "+Inf" : ms / 1000}"} ${counts[i]}`,
          ),
          `${name}_seconds_sum${suffix} ${sum / 1000}`,
          `${name}_seconds_count${suffix} ${counts.at(-1)}`,
          ...(service ? [] : [`${name}_errors_total ${errors}`]),
        ].join("\n") + "\n"
      );
    },
  };
}
