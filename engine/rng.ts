/** Seeded random numbers. Streams are forked by label so adding a draw in one system never shifts another. */
export class Rng {
  private s: number
  constructor(private readonly seed: string) {
    let h = 1779033703 ^ seed.length
    for (let i = 0; i < seed.length; i++) {
      h = Math.imul(h ^ seed.charCodeAt(i), 3432918353)
      h = (h << 13) | (h >>> 19)
    }
    this.s = h >>> 0
  }
  fork(label: string) { return new Rng(`${this.seed}/${label}`) }
  next() {
    this.s = (this.s + 0x6d2b79f5) >>> 0
    let t = this.s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  int(min: number, max: number) { return min + Math.floor(this.next() * (max - min + 1)) }
  chance(p: number) { return this.next() < p }
  pick<T>(a: readonly T[]): T {
    if (!a.length) throw new Error('pick from empty list')
    return a[Math.floor(this.next() * a.length)]
  }
  shuffle<T>(a: readonly T[]): T[] {
    const r = [...a]
    for (let i = r.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1))
      ;[r[i], r[j]] = [r[j], r[i]]
    }
    return r
  }
}
