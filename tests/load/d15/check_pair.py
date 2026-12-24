"""Validate the local 40-cycle paired probe. Run in its private evidence directory."""
import csv
import json
from pathlib import Path
from endurance import distribution
from kube_summary import consistent


def verify(before, after, values):
    if (len(values) != 40 or len(before) != 11 or len(after) != 11
            or not consistent(before) or not consistent(after)
            or after[10] != before[10] or after[2] - before[2] != 40):
        raise ValueError("Expected 40 debits and no new releases")
    stats = distribution(values)
    if stats['p95'] > 150 or stats['p99'] > 300 or stats['max'] > 400:
        raise ValueError(stats)
    return stats


if __name__ == '__main__':
    a, b, c = [list(map(int, Path(name + '.compare').read_text().split()))
               for name in ('start', 'mid', 'end')]
    m = json.loads(Path('compare.json').read_text())['metrics']
    if (any(m[key]['count'] != 40 for key in ('iterations', 'confirmed', 'deduped'))
            or m['http_reqs']['count'] != 160 or m['checks']['passes'] != 160
            or m['checks']['fails'] or m['http_req_failed']['value']):
        raise ValueError("Incomplete k6 run")
    points = [json.loads(line) for line in Path('points.json').read_text().splitlines()]
    values = [p['data']['value'] for p in points
              if p['type'] == 'Point' and p['metric'] == 'decision_ms']
    with open('compare.jtl') as stream:
        samples = list(csv.DictReader(stream))
    if any(s['success'] != 'true' or not s['responseMessage'].startswith('decision_us=')
           for s in samples):
        raise ValueError("Failed JMeter sampler")
    java = [int(s['responseMessage'].split('=')[1])/1000 for s in samples]
    durations = [p['data']['value'] for p in points
                 if p['type'] == 'Point' and p['metric'] == 'iteration_duration']
    if len(durations) != 40:
        raise ValueError("Incomplete k6 timing")
    pairs = [('k6', verify(a, b, values), sum(durations)),
             ('JMeter', verify(b, c, java),
              int(samples[-1]['timeStamp']) + int(samples[-1]['elapsed']) - int(samples[0]['timeStamp']))]
    for name, stats, ms in pairs:
        if not 9500 <= ms <= 10500:
            raise ValueError("Outside 10-second comparison window (+/- 5%)")
        print(name, stats, round(ms), 'ms', round(160000/ms, 2), 'HTTP/s')
