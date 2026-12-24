// Placa integrada: decide a qualidade padrão da transmissão de tela.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanGpuName, isIntegratedGpu } from '../src/lib/h265.ts';

test('reconhece as placas integradas', () => {
  const iris = 'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x00009A49) Direct3D11 vs_5_0 ps_5_0, D3D11)';
  for (const name of [cleanGpuName(iris), 'Intel UHD Graphics 620', 'Intel HD Graphics 520', 'Intel Arc Graphics', 'Intel Arc 140V GPU', 'AMD Radeon Graphics', 'AMD Radeon Vega 8 Graphics', 'AMD Radeon RX Vega 10 Graphics', 'AMD Radeon 780M Graphics', 'AMD Radeon R5 Graphics']) {
    assert.equal(isIntegratedGpu(name), true, name);
  }
});

test('não confunde com as dedicadas, a Apple ou o que não conhece', () => {
  for (const name of ['NVIDIA GeForce RTX 4060', 'NVIDIA GeForce GTX 1060 6GB', 'AMD Radeon RX 6600 XT', 'AMD Radeon RX 6700M', 'AMD Radeon RX Vega 56', 'AMD Radeon RX Vega 64', 'AMD Radeon RX 580 Series', 'Intel Arc A770 Graphics', 'Intel Arc B580 Graphics', 'Intel Iris Xe MAX Graphics', 'Apple M2', null]) {
    assert.equal(isIntegratedGpu(name), false, String(name));
  }
});
