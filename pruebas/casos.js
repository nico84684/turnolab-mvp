/*
 * Prueba de mesa de TurnoLab.
 * Los 7 primeros casos son los de D-010-G: «7 CSV sintéticos (uno por regla, un legajo vacío y una fila repetida).
 * Se acepta con 7 de 7 en el estado esperado y la regla correcta guardada». Los demás cubren D-007 y P-14.
 * Lo usan el panel de la jefatura (navegador) y `node pruebas/prueba_de_mesa.js`.
 */
(function (root) {
  'use strict';
  const TL = root.TurnoLab || require('../motor.js');

  const PEDIDO = { id: 'R-0512', legajo: 'L-1001', lab: 'LAB-1', fecha: '2026-12-10', hora: '08:00', motivo: 'Se cortó la conexión' };
  const OK = 'R-0512,T-0512,2026-12-12,10:00,OSC-2,L-1001,ASIGNADO';

  /** Pedido hecho a las 09:00 y planilla de las 18:00 cargada a las 18:30. */
  function conPlanilla(filas) {
    const db = TL.crearBase('2026-12-10 09:00');
    TL.nuevoPedido(db, PEDIDO);
    TL.setAhora(db, '2026-12-10 18:30');
    const carga = TL.procesarCarga(db, 'LAB-1', TL.armarCSV('2026-12-10 18:00', filas));
    return { db, carga, p: db.pedidos[0] };
  }
  /** Además, al día siguiente llega otra planilla: para la comprobación de P-14. */
  function alDiaSiguiente(filas) {
    const x = conPlanilla([OK]);
    TL.setAhora(x.db, '2026-12-11 18:30');
    const carga = TL.procesarCarga(x.db, 'LAB-1', TL.armarCSV('2026-12-11 18:00', filas));
    return { ...x, carga };
  }

  const casos = [
    {
      grupo: 'D-010',
      nombre: 'R1 · el laboratorio no cargó la planilla del día',
      esperado: ['RECIBIDA', 'R1'],
      correr() {
        const db = TL.crearBase('2026-12-10 09:00');
        TL.nuevoPedido(db, PEDIDO);
        TL.setAhora(db, '2026-12-10 19:00');
        const p = db.pedidos[0];
        return [p.estado, p.regla];
      },
    },
    {
      grupo: 'D-010',
      nombre: 'R2 · el código todavía no figura en la planilla',
      esperado: ['RECIBIDA', 'R2'],
      correr() {
        const { p } = conPlanilla([',T-0401,2026-12-12,10:00,OSC-1,L-0900,ASIGNADO']);
        return [p.estado, p.regla];
      },
    },
    {
      grupo: 'D-010',
      nombre: 'R3 · el turno figura con otro legajo',
      esperado: ['EN_REVISIÓN', 'R3'],
      correr() {
        const { p } = conPlanilla(['R-0512,T-0512,2026-12-12,10:00,OSC-2,L-1010,ASIGNADO']);
        return [p.estado, p.regla];
      },
    },
    {
      grupo: 'D-010',
      nombre: 'R4 · otro estudiante ocupa el mismo equipo y horario',
      esperado: ['EN_REVISIÓN', 'R4', 'primero en la cola'],
      correr() {
        const { db, p } = conPlanilla([OK, ',T-0388,2026-12-12,10:00,OSC-2,L-0931,ASIGNADO']);
        const primero = TL.colaTecnico(db, 'LAB-1').cola[0];
        return [p.estado, p.regla, primero && primero.pedido.id === p.id ? 'primero en la cola' : 'no es el primero'];
      },
    },
    {
      grupo: 'D-010',
      nombre: 'R5 · todo coincide: se confirma diciendo de cuándo es el dato',
      esperado: ['CONFIRMADA', 'R5', 'planilla del 10/12 18:00'],
      correr() {
        const { p } = conPlanilla([OK]);
        return [p.estado, p.regla, p.mensaje.includes('planilla del 10/12 18:00') ? 'planilla del 10/12 18:00' : p.mensaje];
      },
    },
    {
      grupo: 'D-010',
      nombre: 'Legajo vacío · no se confirma ni se rechaza: va a revisión',
      esperado: ['EN_REVISIÓN', 'R3'],
      correr() {
        const { p } = conPlanilla(['R-0512,T-0512,2026-12-12,10:00,OSC-2,,ASIGNADO']);
        return [p.estado, p.regla];
      },
    },
    {
      grupo: 'D-010',
      nombre: 'Fila repetida · se cuenta una sola vez',
      esperado: ['CONFIRMADA', 'R5', 'curadas 1 · repetidas 1'],
      correr() {
        const { p, carga } = conPlanilla([OK, OK]);
        return [p.estado, p.regla, `curadas ${carga.filas.length} · repetidas ${carga.repetidas}`];
      },
    },
    {
      grupo: 'D-007',
      nombre: 'El mismo archivo enviado dos veces · devuelve el acuse original',
      esperado: ['reenvío', 'cargas 1'],
      correr() {
        const { db } = conPlanilla([OK]);
        const otra = TL.procesarCarga(db, 'LAB-1', TL.armarCSV('2026-12-10 18:00', [OK]));
        return [otra.reenvio ? 'reenvío' : 'procesado otra vez', `cargas ${db.cargas.length}`];
      },
    },
    {
      grupo: 'D-007',
      nombre: 'Archivo cortado, sin fila FIN · se rechaza entero y rige la planilla anterior',
      esperado: ['RECHAZADA', 'vigente 10/12 18:00'],
      correr() {
        const { db } = conPlanilla([OK]);
        TL.setAhora(db, '2026-12-11 18:30');
        const mala = TL.procesarCarga(db, 'LAB-1', [TL.ENCABEZADO.join(','), OK].join('\n'));
        return [mala.estado, 'vigente ' + TL.fmt(TL.vigente(db, 'LAB-1').corte)];
      },
    },
    {
      grupo: 'P-14',
      nombre: 'Legajo correcto pero falta el equipo · cuarentena, no se confirma',
      esperado: ['RECIBIDA', 'R2', 'cuarentena 1'],
      correr() {
        const { p, carga } = conPlanilla(['R-0512,T-0512,2026-12-12,10:00,,L-1001,ASIGNADO']);
        return [p.estado, p.regla, `cuarentena ${carga.cuarentena.length}`];
      },
    },
    {
      grupo: 'P-14',
      nombre: 'El técnico cambia el horario después de confirmar · se avisa el dato nuevo',
      esperado: ['CONFIRMADA', 'P-14', '11:00', 'aviso enviado'],
      correr() {
        const { db, p } = alDiaSiguiente(['R-0512,T-0512,2026-12-12,11:00,OSC-2,L-1001,ASIGNADO']);
        const aviso = db.avisos.some((a) => a.para === 'L-1001' && a.asunto.startsWith('Cambió tu turno'));
        return [p.estado, p.historial[p.historial.length - 1].regla, p.huella.hora, aviso ? 'aviso enviado' : 'sin aviso'];
      },
    },
    {
      grupo: 'P-14',
      nombre: 'Otro estudiante ocupa el turno ya confirmado · vuelve a revisión, primero en la cola',
      esperado: ['EN_REVISIÓN', 'P-14', 'prioridad'],
      correr() {
        const { p } = alDiaSiguiente([OK, ',T-0390,2026-12-12,10:00,OSC-2,L-0944,ASIGNADO']);
        return [p.estado, p.regla, p.prioridad ? 'prioridad' : 'sin prioridad'];
      },
    },
  ];

  function correr() {
    return casos.map((c) => {
      let obtenido;
      try {
        obtenido = c.correr();
      } catch (e) {
        obtenido = ['error: ' + e.message];
      }
      return { grupo: c.grupo, nombre: c.nombre, esperado: c.esperado, obtenido, ok: JSON.stringify(obtenido) === JSON.stringify(c.esperado) };
    });
  }

  const api = { casos, correr };
  root.PruebaDeMesa = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
