// Everything under `runner` belongs to one person and is refreshed together after a write.
export const keys = {
  me: ['me'],
  providers: ['providers'],
  accuracy: ['accuracy'],
  runner: ['runner'],
  today: (plannedKm) => ['runner', 'today', plannedKm ?? null],
  runs: (limit) => ['runner', 'runs', limit],
  run: (id) => ['runner', 'run', id],
  records: ['runner', 'records'],
  race: (distanceM) => ['runner', 'race', distanceM],
  checkIns: ['runner', 'checkins'],
  plan: ['runner', 'plan'],
}
