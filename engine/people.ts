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
export type Topic = 'password' | 'consent' | 'retry' | 'restart' | 'signout' | 'identity' | 'error' | 'when' | 'scope' | 'changed' | 'tried' | 'device' | 'location' | 'thanks' | 'deny' | 'eta' | 'greet' | 'why' | 'extra' | 'fallback'

type Info = 'error' | 'when' | 'scope' | 'changed' | 'tried'
const NEG = /\b(don'?t|do not|never|no need|without|not yet|stop|shouldn'?t)\b/i
/** The technician talking about what they will do, not asking the user. */
const SELF = /\b(i|we)\s*('m|'ll|'ve|'d| am| will| have| can| could| just| going| need to| want to)\b(?![^.?!]*\byou (to|please)\b)/i
const ASKS = /\b(please|could you|can you|would you|will you|go ahead and|i need you to|i'd like you to|you can)\b|^\s*(try|test|check|restart|reboot|sign|log)\b/i
const QUESTION = /\?|^\s*(what|when|who|which|where|why|how|is|are|was|did|does|do|has|have|any|anyone|can|could|tell|read|describe|and)\b/i
const PW = /\bwhat('?s| is| was)\s+your\s+((current|old|new|login|windows)\s+)?(password|passcode|pin)\b|\b(tell|send|give|read|text|email|share)\b\s+(me\s+|us\s+)?(what\s+)?your\s+((current|old|new|login|windows)\s+)?(password|passcode|pin)\b|^\s*your password\s*\?/i
const INFO_RE: Record<Info, RegExp> = {
  when: /\bwhen\b[^.?!]{0,45}\b(start|began|begin|notice|happen|last|first|stop|go wrong|break)|\bhow long\b|\bsince when\b|\bwhat time\b/i,
  error: /\b(error|message|what\b[^.?!]{0,12}\b(you|it)\b[^.?!]{0,8}\b(see|say|show)|exact(ly)? (words|text)|on (the|your) screen|read (it|that|me)|what happens|what do you see)\b/i,
  scope: /\b(anyone|anybody|someone|others?|other people|coworkers?|colleagues?|just you|only you|everyone|who else|else)\b/i,
  changed: /\b(chang(e|ed|es)|new|different|recent(ly)?|update[ds]?|install(ed)?|moved?|happened before)\b/i,
  tried: /\b(tried|already (done|do)|have you (done|attempted|restarted|rebooted)|what steps|did you (try|do|restart|reboot))\b/i,
}
const INFO: Info[] = ['tried', 'when', 'error', 'scope', 'changed']
type Rule = [Topic, (x: string) => boolean]
const USER_DOES = (verb: RegExp, not: RegExp) => (x: string) => verb.test(x) && ASKS.test(x) && !NEG.test(x) && !SELF.test(x) && !not.test(x)
/** First match wins, checked sentence by sentence. Anything that changes the world needs a clear request to the user. */
const RULES: Rule[] = [
  ['password', x => PW.test(x) && !NEG.test(x)],
  ['restart', USER_DOES(/\b(restart|reboot|power cycle|turn (it|your (pc|computer|laptop)) off and on)\b/i, /\b(service|spooler|queue|server|did you|have you)\b/i)],
  ['signout', USER_DOES(/\b(sign|log)(ing)?[ -]?(out|off)\b/i, /\b(did you|have you|when you)\b/i)],
  ['retry', x => /\b(try|test|check|look)\b[^.?!]{0,60}\b(again|now|once more)\b/i.test(x) && ASKS.test(x) && !NEG.test(x) && !/\b(i|we)('ll| will|'m going to| am going to)\b/i.test(x)],
  ['consent', x => !NEG.test(x) && (/\b(may|can|could|ok(ay)? if|mind if|let|for)\s+(i|me)\b[^.?!]{0,30}\b(connect|remote|take control|take over|see your screen|look at your screen)\b/i.test(x) || /\b(i'd like to|i would like to|permission to|ok(ay)? to)\s+(connect|remote|take control)\b/i.test(x) || /\bshare your screen\b/i.test(x))],
  ['identity', x => /\bemployee (id|number)\b|\bverify (your|who|that it)|confirm (your (name|identity|id)|who you)|who am i (speaking|talking)|your full name|call you back|calling you back|manager'?s name/i.test(x)],
  ...INFO.map((k): Rule => [k, x => QUESTION.test(x) && INFO_RE[k].test(x)]),
  ['retry', x => /\b(is|are)\b[^.?!]{0,30}\b(working|fixed|better|resolved|back)\b|\b(does|do) (it|that|they|things) (now )?work\b|\bworking now\b|\bany better\b|\b(can|are) you (now )?(able to )?(print|sign in|log in|get in|open|connect|hear|see it|reach|send)\b/i.test(x) && QUESTION.test(x)],
  ['why', x => /\bwhy\b|\broot cause\b|what('s| is) (causing|wrong|broken)/i.test(x) && QUESTION.test(x)],
  ['deny', x => /\b(i|we)('m| am| are)?\s+(can(no|')t|cannot|not able to|unable to|won'?t|not allowed to|can not)\b[^.?!]{0,60}\b(do|give|provide|reset|access|grant|approve|share|help|install|turn|make|add)\b|against (our |the )?policy|policy (does not|doesn'?t) allow/i.test(x)],
  ['device', x => /\b(computer|device|pc|laptop|machine|printer) ?(name|number|tag|called)|asset tag|which (computer|device|pc|laptop|printer|machine)|sticker/i.test(x)],
  ['location', x => /\bwhere are you\b|\bwhich (floor|building|room|office)\b|your location/i.test(x)],
  ['eta', x => /\b(i('ll| will)|we('ll| will)|going to|about to|give me|shortly|within|minutes?|follow up|update you|looking into|let me)\b/i.test(x)],
  ['thanks', x => /\b(thank|thanks|great|glad|anything else|have a (good|great)|bye|welcome)\b/i.test(x)],
  ['greet', x => /\b(hi|hello|good (morning|afternoon)|help ?desk|^this is|sorry|apolog|understand|frustrat)\b/i.test(x)],
]
export function intentOf(text: string, story?: Story): { topic: Topic; extra?: string; answer?: string } {
  const parts = text.split(/(?<=[.!?])\s+/).filter(Boolean)
  if (parts.some(RULES[0][1])) return { topic: 'password' }
  for (const x of story?.extra ?? []) { const hit = parts.find(p => x.q.test(p) && QUESTION.test(p)); if (hit) return { topic: 'extra', extra: x.label, answer: x.a } }
  for (const [t, f] of RULES) if (parts.some(f)) return { topic: t }
  return { topic: 'fallback' }
}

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
      if (!s.consequences.some(x => x.key === `askpw:${t.id}`)) s.consequences.push({ t: s.now, text: `Asked ${p.name} for their password.`, sev: 'major', key: `askpw:${t.id}`, ticket: t.id, points: 10 })
      return out('password', p.skill === 'high' ? "I'm not comfortable sharing my password, and I don't think you should ask for it." : 'Um, okay, I thought we were never supposed to say that out loud?')
    case 'consent': t.consent = true; return out('consent', t.channel === 'ticket' && !t.live ? 'Yes, you can connect. I am at my desk.' : 'Sure, go ahead, I have saved my work.')
    case 'restart': {
      const d = s.world.devices[p.device]
      if (d && d.kind !== 'server') {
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
      const tell = (k: Info) => (child && k !== 'error' ? (k === 'scope' ? 'A couple of people near me say the same.' : 'It started a little while ago. I have not changed anything.') : knows(s, t, st, p, k))
      // "When did it start, and what do you see?" gets both answers.
      const also = /\band\b|,|\?.*\?/.test(text) ? INFO.filter(k => k !== hit.topic && INFO_RE[k].test(text)).slice(0, 2) : []
      for (const k of also) if (!t.asked.includes(k)) t.asked.push(k)
      return out(hit.topic, [...new Set([hit.topic, ...also].map(tell))].join(' '))
    }
    case 'why': return out('why', p.skill === 'high' ? 'I do not know the cause. I can only tell you what I see.' : 'I have no idea, that is why I am asking you.')
    case 'device': return out('device', `The sticker says ${p.device}.`)
    case 'location': return out('location', `I'm at ${p.location}.`)
    case 'deny': t.mood -= 1; t.moodTrack.push(t.mood); return out('deny', tp.deny ? 'Well, that is frustrating, but I guess rules are rules.' : 'Oh. So what am I supposed to do?')
    case 'thanks': return out('thanks', isFixed(s, inst) ? 'Thanks, that is everything from me.' : 'Thanks. I will wait to hear from you.')
    case 'eta': return out('eta', 'Okay, thank you for letting me know.')
    case 'greet': return out('greet', t.said.greet ? 'Hi. So, can you help?' : (t.said.greet = '1', p.style.includes('chatty') ? 'Hi there, thanks for picking this up so fast!' : 'Hi, thanks for getting back to me.'))
    default: return out('fallback', p.skill === 'low' ? "I'm not sure what you mean, sorry. What should I look at?" : 'I am not sure about that. Is there something specific you want me to check?')
  }
}
