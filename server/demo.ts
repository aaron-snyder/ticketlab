import type { ShiftConfig } from '../shared/schemas'

/** A ten-minute shift that shows calls, chat, an access request, an impersonator and a shared outage. No AI needed. */
export function demoConfig(): ShiftConfig {
  return {
    jobType: 'corporate', tier: 'mixed', lengthMin: 60, speed: 6, volume: 5, difficulty: 'normal', interruptions: 'some', focus: [], mode: 'practice', seed: 'demo-day', site: 'HQ1', useAi: false, aiCap: 5, demo: true,
    only: ['t1-spooler-stopped', 't1-account-locked', 't3-dns-service', 't1-impersonation', 't1-share-access'],
  }
}
