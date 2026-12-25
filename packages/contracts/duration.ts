// Fixed cumulative buckets for the local Prometheus text endpoint.
export function duration(name: string) {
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
  return {
    async measure<T>(run: () => Promise<T>) {
      const start = performance.now();
      try {
        return await run();
      } catch (error) {
        errors++;
        throw error;
      } finally {
        const ms = performance.now() - start;
        sum += ms;
        for (let i = bounds.length - 1; i >= 0 && bounds[i] >= ms; i--)
          counts[i]++;
      }
    },
    text() {
      return (
        [
          `# TYPE ${name}_seconds histogram`,
          ...bounds.map(
            (ms, i) =>
              `${name}_seconds_bucket{le="${ms === Infinity ? "+Inf" : ms / 1000}"} ${counts[i]}`,
          ),
          `${name}_seconds_sum ${sum / 1000}`,
          `${name}_seconds_count ${counts.at(-1)}`,
          `${name}_errors_total ${errors}`,
        ].join("\n") + "\n"
      );
    },
  };
}
