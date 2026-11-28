// Per-IP limiter for room creation (SPEC section 1: at most 10 new rooms per IP per hour).
// One global Durable Object; the Worker calls hit() over RPC.
import { DurableObject } from 'cloudflare:workers';
import { sha256Hex } from './util.js';

export class Limiter extends DurableObject {
  // Returns { ok: true } and records a hit, or { ok: false, retryAfter } (seconds).
  async hit(ip, max, windowMs) {
    try {
      const now = Date.now();
      const key = 'ip:' + (await sha256Hex(String(ip))).slice(0, 24);
      const list = ((await this.ctx.storage.get(key)) || []).filter((t) => now - t < windowMs);
      if (list.length >= max) {
        return { ok: false, retryAfter: Math.max(1, Math.ceil((list[0] + windowMs - now) / 1000)) };
      }
      list.push(now);
      await this.ctx.storage.put(key, list);
      await this.sweep(now, windowMs);
      return { ok: true };
    } catch (e) {
      return { ok: true };   // never block a class on a limiter fault
    }
  }

  // At most once an hour, drop entries that have fully aged out.
  async sweep(now, windowMs) {
    const last = (await this.ctx.storage.get('sweptAt')) || 0;
    if (now - last < 3600000) return;
    await this.ctx.storage.put('sweptAt', now);
    const all = await this.ctx.storage.list({ prefix: 'ip:' });
    const dead = [];
    for (const [k, list] of all) if (!list.some((t) => now - t < windowMs)) dead.push(k);
    if (dead.length) await this.ctx.storage.delete(dead);
  }
}
