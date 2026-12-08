#!/usr/bin/env node
// Gera uma chave de serviço nova para a API de feedback: a chave vai para o agente (CONCORD_FEEDBACK_KEY) e o
// SHA-256 dela para o servidor (SERVICE_API_TOKEN_SHA256). O servidor nunca guarda a chave.
import { createHash, randomBytes } from 'node:crypto';

const key = `cfk_${randomBytes(32).toString('base64url')}`;
const hash = createHash('sha256').update(key).digest('hex');
console.log(`Chave (só no agente, CONCORD_FEEDBACK_KEY):\n  ${key}\n`);
console.log(`Hash (no servidor, SERVICE_API_TOKEN_SHA256):\n  ${hash}`);
