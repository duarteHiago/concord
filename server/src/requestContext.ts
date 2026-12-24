// Quem está chamando, durante um pedido HTTP ou um evento do socket: o IP e a conta (quando já se sabe).
// Os limites (recovery.ts) não recebem o pedido; quando um deles bloqueia alguém, o registro de bloqueios
// (blocks.ts) lê daqui o IP e a conta, sem precisar mudar cada rota.
import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';

interface Caller {
  ip: string;
  userId?: () => string | undefined;
}

const store = new AsyncLocalStorage<Caller>();

/** IPv4 que chega como ::ffff:1.2.3.4 vira 1.2.3.4. */
const cleanIp = (ip: string | undefined) => (ip ?? '').replace(/^::ffff:/, '');

/** Middleware do Express: o IP já vem certo pelo trust proxy; a conta, depois do login do pedido (res.locals). */
export function requestContext(req: Request, res: Response, next: NextFunction) {
  store.run({ ip: cleanIp(req.ip), userId: () => res.locals.userId as string | undefined }, next);
}

/**
 * IP de quem abriu o socket. Atrás do proxy da própria máquina (Caddy) o endereço é o do proxy, e o de verdade vem
 * no X-Forwarded-For dele (como o trust proxy 'loopback' faz no Express); de fora, o cabeçalho não vale.
 */
export function socketIp(address: string, forwarded: string | string[] | undefined): string {
  const ip = cleanIp(address);
  if (!/^(127\.|::1$)/.test(ip)) return ip;
  // da direita para a esquerda, pulando os proxies da própria máquina (cloudflared -> Caddy -> app)
  const list = (Array.isArray(forwarded) ? forwarded.join(',') : (forwarded ?? '')).split(',').map((s) => cleanIp(s.trim())).filter(Boolean);
  return list.reverse().find((a) => !/^(127\.|::1$)/.test(a)) ?? ip;
}

/** Roda `fn` como se fosse um pedido deste IP e desta conta (eventos do socket). */
export function runAs<T>(ip: string, userId: string, fn: () => T): T {
  return store.run({ ip, userId: () => userId }, fn);
}

export function currentCaller(): { ip: string; userId: string | undefined } | null {
  const c = store.getStore();
  return c ? { ip: c.ip, userId: c.userId?.() } : null;
}
