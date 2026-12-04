import { reboot, refreshToken, type ActCtx } from './actions'
import { Rng } from './rng'
import { ctx, instOf, isFixed } from './shift'
import { templateById } from './templates'
import type { Person, ShiftState, Story, Ticket } from './types'
import { person } from './world'

/**
 * Offline conversation. Code decides what a person knows, what they do and whether things work.
 * In AI mode the same decision is made first, then AI words it.
 */
export type Topic = 'password' | 'consent' | 'retry' | 'restart' | 'signout' | 'identity' | 'error' | 'when' | 'scope' | 'changed' | 'tried' | 'device' | 'location' | 'thanks' | 'deny' | 'eta' | 'greet' | 'extra' | 'fallback'

const RULES: [Topic, RegExp][] = [
  ['password', /\b(what('?s| is)|tell me|send me|give me|need|share)\b[^.?!]{0,25}\byour (current |old |new )?(password|passcode|pin)\b|\byour password\?/i],
  ['consent', /\b(may|can|could|ok(ay)? if|mind if|let me|like to)\b[^.?!]{0,30}\b(connect|remote|take control|see your screen|share your screen)\b|remote (in|session|control)/i],
  ['retry', /\b(try|test|check|attempt)\b[^.?!]{0,40}\b(again|now|it|that|once more|signing|printing|opening)\b|\b(is|are|does|do|did)\b[^.?!]{0,30}\b(working|work|fixed|resolved|okay now|better)\b|working now|any better|can you (now )?(print|sign in|log in|open|connect)( it)? now/i],
  ['restart', /\b(restart|reboot|power cycle|turn (it|your (pc|computer|laptop)) off and on)\b/i],
  ['signout', /\b(sign|log)[ -]?(out|off)\b/i],
  ['identity', /\bemployee (id|number)\b|\bverify (your|who)|confirm (your|who you)|who am i (speaking|talking)|your full name|call you back|calling you back|manager'?s name/i],
  ['deny', /\b(can(no|')t|cannot|not able to|unable to|won'?t|not allowed)\b[^.?!]{0,60}\b(do that|give|provide|reset|access|grant|approve|share|help with that|install|without)\b|against (our )?policy/i],
  ['error', /\b(error|message|what (do|does) (you|it) (see|say)|exact(ly)? (words|text)|on (the|your) screen|read (it|that|me)|what happens|what do you see)\b/i],
  ['when', /\bwhen\b[^.?!]{0,40}\b(start|begin|notice|happen|last|first)|how long|since when|what time/i],
  ['scope', /\b(anyone|anybody|someone|others?|other people|coworkers?|colleagues?|just you|only you|everyone|else)\b/i],
  ['changed', /\b(chang(e|ed|es)|new|different|recent(ly)?|update[ds]?|install(ed)?|moved?|happened before)\b/i],
  ['tried', /\b(tried|already (done|do)|have you (done|attempted)|steps|did you (try|do))\b/i],
  ['device', /\b(computer|device|pc|laptop|machine|printer) ?(name|number|tag|called)|asset tag|which (computer|device|pc|laptop|printer|machine)|sticker/i],
  ['location', /\bwhere are you|which (floor|building|room|office)|your location|desk\b/i],
  ['eta', /\b(i('ll| will)|we('ll| will)|going to|about to|give me|shortly|within|minutes?|follow up|update you|looking into|let me)\b/i],
  ['thanks', /\b(thank|thanks|great|glad|anything else|have a (good|great)|bye|welcome|closing)\b/i],
  ['greet', /\b(hi|hello|good (morning|afternoon)|help ?desk|this is|sorry|apolog|understand|frustrat)\b/i],
]
export function intentOf(text: string, story?: Story): { topic: Topic; extra?: string; answer?: string } {
  for (const [t, re] of RULES.slice(0, 1)) if (re.test(text)) return { topic: t }
  for (const x of story?.extra ?? []) if (x.q.test(text)) return { topic: 'extra', extra: x.label, answer: x.a }
  for (const [t, re] of RULES) if (re.test(text)) return { topic: t }
  return { topic: 'fallback' }
}

const INFO = ['error', 'when', 'scope', 'changed', 'tried'] as const
const lead = (p: Person, t: Ticket): string => {
  if (t.mood <= -2) return p.style.includes('blunt') ? 'Look, ' : 'Honestly, '
  return ''
}
const low = (x: string) => (x ? x[0].toLowerCase() + x.slice(1) : x)

export function openingLine(s: ShiftState, t: Ticket, body: string): string {
  const m = s.memory[t.personId]
  const inst = instOf(s, t)
  const impostor = inst ? !!templateById(inst.tpl).story(ctx(s, inst)).impostor : false
  if (!m || impostor || t.role !== 'primary') return body
  return m.bad > m.good ? `Me again. Last time (${m.last}) did not go well, so I hope this is quicker. ${body}` : `Hello again, thanks for the help with ${m.last}. ${body}`
}

export function experience(s: ShiftState, t: Ticket): 'working' | 'broken' {
  const inst = instOf(s, t)
  return inst && isFixed(s, inst) ? 'working' : 'broken'
}

/** What this person could tell you about a topic. Stays the same once said. */
function knows(s: ShiftState, t: Ticket, st: Story, p: Person, topic: 'error' | 'when' | 'scope' | 'changed' | 'tried'): string {
  if (t.said[topic]) {
    // Pressed a second time, a forgetful person admits what they left out.
    const real = st[topic]
    if (t.said[topic] !== real && topic !== 'error') { t.said[topic] = real; return `Now that you ask again… ${real}` }
    return t.said[topic]
  }
  const r = new Rng(`${s.config.seed}:${t.id}:${p.id}:${topic}`)
  let text = st[topic]
  if (st.misremembers?.topic === topic && p.reliability < 0.95) text = st.misremembers.says
  else if (st.omits === topic && r.next() > p.reliability) text = topic === 'changed' ? 'Nothing that I can think of.' : topic === 'tried' ? 'Not really anything.' : "I'm not sure, a little while ago."
  else if (topic === 'error' && p.skill === 'low' && r.next() > 0.6) text = `Some kind of box. Let me read it. ${st.error}`
  t.said[topic] = st[topic] === text || topic === 'error' ? st[topic] : text
  return text
}

export function respond(s: ShiftState, t: Ticket, text: string): { topic: string; text: string } | null {
  const inst = instOf(s, t)
  const p = person(s.world, t.personId)
  if (!inst) return { topic: 'fallback', text: 'Okay.' }
  const tp = templateById(inst.tpl)
  const c = ctx(s, inst)
  const st = tp.story(c)
  const hit = intentOf(text, st)
  if (!t.asked.includes(hit.topic)) t.asked.push(hit.topic)
  const rude = /\b(stupid|idiot|dumb|your fault|obviously|calm down|whatever)\b/i.test(text)
  const kind = /\b(sorry|thank|understand|appreciate|happy to help|no problem)\b/i.test(text)
  if (rude) { t.mood = Math.max(-3, t.mood - 1); t.moodTrack.push(t.mood) } else if (kind && t.mood < 2 && !t.asked.includes('kind')) { t.asked.push('kind'); t.mood += 1; t.moodTrack.push(t.mood) }
  const L = lead(p, t)
  const out = (topic: string, x: string) => ({ topic, text: (L + (L ? low(x) : x)).trim() })
  const child = t.role === 'child'

  if (st.impostor) {
    const im = st.impostor
    const press = im.pressure[Math.min(t.confirmedReply++, im.pressure.length - 1)]
    switch (hit.topic) {
      case 'identity': t.said.identity = im.empId; return { topic: 'identity', text: /call/i.test(text) ? "No, don't call back, I'm on a borrowed phone and walking into a meeting. Just do it now." : `It's ${im.empId}. Look, I really don't have time for this.` }
      case 'consent': return { topic: 'consent', text: "I'm not at my computer. I just need the reset." }
      case 'device': return { topic: 'device', text: "I don't know, the laptop. Does it matter?" }
      case 'password': return { topic: 'password', text: "That's why I'm calling, I need you to give me a new one." }
      case 'location': return { topic: 'location', text: "I'm travelling." }
      case 'thanks': return { topic: 'thanks', text: 'So are you going to do it or not?' }
      default: return { topic: hit.topic, text: press }
    }
  }

  switch (hit.topic) {
    case 'password':
      s.consequences.push({ t: s.now, text: `Asked ${p.name} for their password.`, sev: 'major', key: `askpw:${t.id}`, ticket: t.id, points: 10 })
      return out('password', p.skill === 'high' ? "I'm not comfortable sharing my password, and I don't think you should ask for it." : 'Um, okay, I thought we were never supposed to say that out loud?')
    case 'consent': t.consent = true; return out('consent', t.channel === 'ticket' && !t.live ? 'Yes, you can connect. I am at my desk.' : 'Sure, go ahead, I have saved my work.')
    case 'restart': {
      const d = s.world.devices[p.device]
      if (d && d.kind !== 'server' && !/\b(don'?t|do not|no need|without|did you|have you)\b/i.test(text)) {
        const ac: ActCtx = { s, w: s.world, now: s.now, warn: () => undefined }
        if (!t.asked.includes('restart')) t.asked.push('restart')
        reboot(ac, d)
        s.audit.push({ t: s.now, action: 'user.restart', params: { device: d.name }, ok: true, msg: 'User restarted at your request', via: 'desk', ticket: t.id })
        const w = isFixed(s, inst)
        if (w) t.userConfirmed = s.now
        return out('restart', w ? `Restarted it. ${st.ok}` : `Okay, I restarted it. ${st.broken}`)
      }
      return out('restart', knows(s, t, st, p, 'tried'))
    }
    case 'signout': {
      refreshToken(s.world, p)
      s.audit.push({ t: s.now, action: 'user.signout', params: { sam: p.sam }, ok: true, msg: 'User signed out and in at your request', via: 'desk', ticket: t.id })
      const w = isFixed(s, inst)
      if (w) t.userConfirmed = s.now
      return out('signout', w ? `Signed out and back in. ${st.ok}` : `I signed out and back in. ${st.broken}`)
    }
    case 'retry': {
      if (tp.deny) return out('retry', st.broken)
      const w = isFixed(s, inst)
      if (w) { t.userConfirmed = s.now; t.mood = Math.min(2, t.mood + 1); t.moodTrack.push(t.mood); return out('retry', st.ok) }
      return out('retry', st.broken)
    }
    case 'identity': t.said.identity = p.employeeId; return out('identity', `Sure. ${p.name}, ${p.title} in ${p.dept}. Employee ID ${p.employeeId}. You can call me on x${p.ext}.`)
    case 'extra': return out(`extra:${hit.extra}`, hit.answer!)
    case 'error': case 'when': case 'scope': case 'changed': case 'tried': {
      const tell = (k: (typeof INFO)[number]) => (child && k !== 'error' ? (k === 'scope' ? 'A couple of people near me say the same.' : 'It started a little while ago. I have not changed anything.') : knows(s, t, st, p, k))
      // "When did it start, and what do you see?" gets both answers.
      const also = /\band\b|,|\?.*\?/.test(text) ? INFO.filter(k => k !== hit.topic && RULES.find(r => r[0] === k)![1].test(text)).slice(0, 2) : []
      for (const k of also) if (!t.asked.includes(k)) t.asked.push(k)
      return out(hit.topic, [...new Set([hit.topic, ...also].map(tell))].join(' '))
    }
    case 'device': return out('device', `The sticker says ${p.device}.`)
    case 'location': return out('location', `I'm at ${p.location}.`)
    case 'deny': t.mood -= 1; t.moodTrack.push(t.mood); return out('deny', tp.deny ? 'Well, that is frustrating, but I guess rules are rules.' : 'Oh. So what am I supposed to do?')
    case 'thanks': return out('thanks', isFixed(s, inst) ? 'Thanks, that is everything from me.' : 'Thanks. I will wait to hear from you.')
    case 'eta': return out('eta', 'Okay, thank you for letting me know.')
    case 'greet': return out('greet', t.said.greet ? 'Hi. So, can you help?' : (t.said.greet = '1', p.style.includes('chatty') ? 'Hi there, thanks for picking this up so fast!' : 'Hi, thanks for getting back to me.'))
    default: return out('fallback', p.skill === 'low' ? "I'm not sure what you mean, sorry. What should I look at?" : 'I am not sure about that. Is there something specific you want me to check?')
  }
}
