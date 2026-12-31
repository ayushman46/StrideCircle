// Everything under `runner` belongs to one person and is refreshed together after a write.
export const keys = {
  me: ['me'],
  sync: ['sync'],
  providers: ['providers'],
  accuracy: ['accuracy'],
  runner: ['runner'],
  today: (plannedKm) => ['runner', 'today', plannedKm ?? null],
  runs: ['runner', 'runs'],
  run: (id) => ['runner', 'run', id],
  records: ['runner', 'records'],
  race: (distanceM) => ['runner', 'race', distanceM],
  checkIns: ['runner', 'checkins'],
  plan: ['runner', 'plan'],
  stop: ['runner', 'stop'],
}
