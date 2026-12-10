#!/usr/bin/env node
/* Corre la prueba de mesa: node pruebas/prueba_de_mesa.js  (sale con código 1 si falla algún caso) */
'use strict';
const { correr } = require('./casos.js');

const resultados = correr();
let grupo = null;
for (const r of resultados) {
  if (r.grupo !== grupo) {
    grupo = r.grupo;
    console.log(`\n${grupo}`);
  }
  console.log(`  ${r.ok ? 'OK  ' : 'FALLA'} ${r.nombre}`);
  if (!r.ok) console.log(`        esperado: ${r.esperado.join(' · ')}\n        obtenido: ${r.obtenido.join(' · ')}`);
}
const d010 = resultados.filter((r) => r.grupo === 'D-010');
const bien = resultados.filter((r) => r.ok).length;
console.log(`\nCriterio de D-010: ${d010.filter((r) => r.ok).length} de ${d010.length} · Total: ${bien} de ${resultados.length}`);
process.exit(bien === resultados.length ? 0 : 1);
