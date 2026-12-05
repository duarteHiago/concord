// Filtro do chat dos servidores só para adolescentes: barra links, telefones, e-mails, contatos de outros apps e
// palavrões, sem barrar conversa normal.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { kidsTextProblem } from '../../shared/kidsFilter.ts';

describe('filtro do chat dos adolescentes', () => {
  it('passa conversa normal', () => {
    for (const ok of [
      'bora jogar mais tarde?',
      'tá bom. com certeza vou',
      'meu ponto com ela foi alto',
      'a prova é dia 12/03 às 14h',
      'joguei uma pelada ontem',
      'o macaco do zoológico',
      'tirei 10 em matemática!',
      '@ana_teen vem pra sala',
      'bom dia galera',
    ]) {
      assert.equal(kidsTextProblem(ok), null, ok);
    }
  });

  it('barra links, e-mail e telefone', () => {
    for (const bad of ['olha https://x.io', 'entra em www.site', 'site.com.br', 'meusite(dot)com', 'manda em fulano@gmail.com', '11 98765-4321', '(11) 9 8765 4321']) {
      assert.ok(kidsTextProblem(bad), bad);
    }
  });

  it('barra chamar para outro app, mesmo disfarçado', () => {
    for (const bad of ['me chama no zap', 'passa teu insta', 'tem whatsapp?', 'me add no discord', 'chama no pv do t3l3gram', 'qual teu snap']) {
      assert.ok(kidsTextProblem(bad), bad);
    }
  });

  it('barra palavrão, mesmo com letra trocada ou repetida', () => {
    for (const bad of ['que porra é essa', 'P0RRRAAA', 'vai se foder', 'seu fdp', 'manda nudes']) {
      assert.ok(kidsTextProblem(bad), bad);
    }
  });
});
