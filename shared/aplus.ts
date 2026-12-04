/** Domain and objective numbers checked against CompTIA's official V15 objectives PDFs (document version 4.0 for both exams). Short labels are ours. */
export const APLUS_SOURCE = {
  core1: 'https://lecbyo.files.cmp.optimizely.com/download/34be017cb73211ef8985a6f347fbf652',
  core2: 'https://lecbyo.files.cmp.optimizely.com/download/cefedfb2b8a511ef809306d06d323538',
  version: 'V15, objectives document 4.0',
}

export const APLUS_DOMAINS: Record<string, { name: string; weight: number }> = {
  '1201:1': { name: 'Mobile Devices', weight: 13 },
  '1201:2': { name: 'Networking', weight: 23 },
  '1201:3': { name: 'Hardware', weight: 25 },
  '1201:4': { name: 'Virtualization and Cloud Computing', weight: 11 },
  '1201:5': { name: 'Hardware and Network Troubleshooting', weight: 28 },
  '1202:1': { name: 'Operating Systems', weight: 28 },
  '1202:2': { name: 'Security', weight: 28 },
  '1202:3': { name: 'Software Troubleshooting', weight: 23 },
  '1202:4': { name: 'Operational Procedures', weight: 21 },
}

/** Number of objectives per domain, used to reject tags that do not exist. */
export const APLUS_OBJECTIVE_COUNT: Record<string, number> = {
  '1201:1': 3, '1201:2': 8, '1201:3': 8, '1201:4': 2, '1201:5': 6,
  '1202:1': 11, '1202:2': 11, '1202:3': 4, '1202:4': 10,
}

export function parseAplus(tag: string) {
  const m = /^(1201|1202):(\d+)\.(\d+)$/.exec(tag)
  if (!m) return null
  const domain = `${m[1]}:${m[2]}`
  const n = Number(m[3])
  if (!APLUS_DOMAINS[domain] || n < 1 || n > APLUS_OBJECTIVE_COUNT[domain]) return null
  return { exam: m[1], domain, objective: n, label: `220-${m[1]} ${m[2]}.${m[3]} ${APLUS_DOMAINS[domain].name}` }
}
