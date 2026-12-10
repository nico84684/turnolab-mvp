/*
 * Prueba de mesa de TurnoLab.
 * Los 7 casos del grupo D-010 son los de D-010-G: «7 CSV sintéticos (uno por regla, un legajo vacío y una fila repetida).
 * Se acepta con 7 de 7 en el estado esperado y la regla correcta guardada». Los demás cubren D-007, D-009, H08-E,
 * P-14 y los hallazgos de la revisión externa (H-xx en Bitacora/REVISION_MVP_ANTIGRAVITY.md).
 * Lo usan el panel de la jefatura (navegador) y `node pruebas/prueba_de_mesa.js`.
 */
(function (root) {
  'use strict';
  const TL = root.TurnoLab || require('../motor.js');
  const Ej = root.Ejemplos || require('../ejemplos.js');

  const GRUPOS = {
    'D-010': 'Reglas de confirmación (criterio de aceptación: 7 de 7)',
    'D-007': 'Carga diaria de la planilla',
    'D-009': 'Cola del técnico',
    'H08-E': 'Turnos sin cierre y segundo corte',
    'P-14': 'Propuesta P-14 (pendiente de aprobación)',
    Robustez: 'Entradas reales y protecciones',
  };

  const PEDIDO = { id: 'R-0512', legajo: 'L-1001', lab: 'LAB-1', fecha: '2026-12-10', hora: '08:00', motivo: 'Se cortó mi conexión' };
  const OK = 'R-0512,T-0512,2026-12-12,10:00,OSC-2,L-1001,ASIGNADO';

  /** Pedido hecho a las 09:00 y planilla de las 18:00 cargada a las 18:30. */
  function conPlanilla(filas, opciones) {
    const db = TL.crearBase('2026-12-10 09:00', opciones);
    TL.nuevoPedido(db, PEDIDO);
    TL.setAhora(db, '2026-12-10 18:30');
    const carga = TL.procesarCarga(db, 'LAB-1', TL.armarCSV('2026-12-10 18:00', filas));
    return { db, carga, p: db.pedidos[0] };
  }
  /** Además, al día siguiente llega otra planilla: para la comprobación de P-14. */
  function alDiaSiguiente(filas, primeras) {
    const x = conPlanilla(primeras || [OK]);
    TL.setAhora(x.db, '2026-12-11 18:30');
    const carga = TL.procesarCarga(x.db, 'LAB-1', TL.armarCSV('2026-12-11 18:00', filas));
    return { ...x, carga };
  }
  const error = (fn) => {
    try {
      fn();
      return 'sin error';
    } catch (e) {
      return 'error';
    }
  };

  const casos = [
    /* ------------------------------------------------------------- D-010 */
    {
      grupo: 'D-010',
      nombre: 'R1 · el laboratorio no cargó la planilla del día',
      esperado: ['RECIBIDA', 'R1'],
      correr() {
        const db = TL.crearBase('2026-12-10 09:00');
        TL.nuevoPedido(db, PEDIDO);
        TL.setAhora(db, '2026-12-10 19:00');
        return [db.pedidos[0].estado, db.pedidos[0].regla];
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
      esperado: ['CONFIRMADA', 'R5', 'válidas 1 · repetidas 1'],
      correr() {
        const { p, carga } = conPlanilla([OK, OK]);
        return [p.estado, p.regla, `válidas ${carga.filas.length} · repetidas ${carga.repetidas}`];
      },
    },
    /* ------------------------------------------------------------- D-010, más allá de la mesa */
    {
      grupo: 'D-010',
      nombre: 'R4 no depende de mayúsculas: «osc-2» es el mismo equipo que «OSC-2» (H-02)',
      esperado: ['EN_REVISIÓN', 'R4'],
      extra: true,
      correr() {
        const { p } = conPlanilla([OK, ',T-0388,2026-12-12,10:00,osc-2,L-0931,ASIGNADO']);
        return [p.estado, p.regla];
      },
    },
    {
      grupo: 'D-010',
      nombre: 'Un pedido de hoy no se evalúa contra la planilla de ayer (H-10)',
      esperado: ['RECIBIDA', 'R1', 'próxima planilla'],
      extra: true,
      correr() {
        const db = TL.crearBase('2026-12-09 18:20');
        TL.procesarCarga(db, 'LAB-1', TL.armarCSV('2026-12-09 18:00', [',T-0401,2026-12-12,10:00,OSC-1,L-0900,ASIGNADO']));
        TL.setAhora(db, '2026-12-10 10:00');
        const p = TL.nuevoPedido(db, { ...PEDIDO, fecha: '2026-12-09' }).pedido;
        return [p.estado, p.regla, p.mensaje.includes('próxima planilla') ? 'próxima planilla' : p.mensaje];
      },
    },
    /* ------------------------------------------------------------- D-007 */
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
      grupo: 'D-007',
      nombre: 'Un archivo rechazado por la hora se acepta al reenviarlo más tarde (H-01)',
      esperado: ['RECHAZADA', 'ACEPTADA', 'vigente 11/12 18:00'],
      correr() {
        const db = Ej.escenario();
        const t = Ej.PLANILLAS.find((x) => x.id === 'lab3-1211').texto;
        const a = TL.procesarCarga(db, 'LAB-3', t);
        TL.setAhora(db, '2026-12-11 18:30');
        const b = TL.procesarCarga(db, 'LAB-3', t);
        return [a.estado, b.reenvio ? 'reenvío' : b.estado, 'vigente ' + TL.fmt(TL.vigente(db, 'LAB-3').corte)];
      },
    },
    {
      grupo: 'D-007',
      nombre: 'Mayúsculas y triplicados: «t-0388» = «T-0388»; A, B, A va entero a cuarentena (H-15)',
      esperado: ['válidas 1 · repetidas 1 · cuarentena 0', 'válidas 0 · repetidas 0 · cuarentena 3'],
      correr() {
        const db = TL.crearBase('2026-12-10 18:30');
        const a = TL.procesarCarga(db, 'LAB-1', TL.armarCSV('2026-12-10 18:00', [',T-0388,2026-12-12,10:00,OSC-1,L-0931,ASIGNADO', ',t-0388,2026-12-12,10:00,osc-1,l-0931,asignado']));
        const b = TL.procesarCarga(db, 'LAB-2', TL.armarCSV('2026-12-10 18:00', [',T-1,2026-12-12,10:00,E,L-1,ASIGNADO', ',T-1,2026-12-12,11:00,E,L-1,ASIGNADO', ',T-1,2026-12-12,10:00,E,L-1,ASIGNADO']));
        const r = (c) => `válidas ${c.filas.length} · repetidas ${c.repetidas} · cuarentena ${c.cuarentena.length}`;
        return [r(a), r(b)];
      },
    },
    {
      grupo: 'D-007',
      nombre: 'Si un laboratorio no carga, avisa al técnico a las 19:00 y a la jefatura a las 07:30, aunque el reloj salte (H-10, H-17)',
      esperado: ['técnico 10/12 19:00', 'jefatura 11/12 07:30', 'sin avisos de laboratorios que nunca cargaron'],
      correr() {
        const db = TL.crearBase('2026-12-09 18:20');
        TL.procesarCarga(db, 'LAB-2', TL.armarCSV('2026-12-09 18:00', [',T-0440,2026-12-10,11:00,ESP-2,L-0915,ASIGNADO']));
        TL.setAhora(db, '2026-12-11 18:20');
        const falta = db.avisos.filter((a) => /Falta|Reclamar/.test(a.asunto));
        const tec = falta.find((a) => a.para.startsWith('Técnico') && a.t === '2026-12-10 19:00');
        const jef = falta.find((a) => a.para === 'Jefatura' && a.t === '2026-12-11 07:30');
        const otros = falta.some((a) => !a.texto.includes('Laboratorio 2') && !a.para.includes('Laboratorio 2'));
        return [tec ? 'técnico 10/12 19:00' : 'sin aviso al técnico', jef ? 'jefatura 11/12 07:30' : 'sin aviso a la jefatura', otros ? 'avisos de más' : 'sin avisos de laboratorios que nunca cargaron'];
      },
    },
    /* ------------------------------------------------------------- D-009 */
    {
      grupo: 'D-009',
      nombre: 'Los pedidos que esperan la planilla también figuran «por asignar» (H-04)',
      esperado: ['R-0519 R1'],
      correr() {
        const db = Ej.escenario();
        return TL.colaTecnico(db, 'LAB-2').porAsignar.map((p) => `${p.id} ${p.regla}`);
      },
    },
    {
      grupo: 'D-009',
      nombre: 'El tope de 2 conflictos es por técnico: un conflicto por laboratorio no excede nada (H-08)',
      esperado: ['jefatura 0', 'técnicos 0'],
      correr() {
        const db = TL.crearBase('2026-12-10 09:00');
        const labs = ['LAB-1', 'LAB-2', 'LAB-3'];
        labs.forEach((l, i) => TL.nuevoPedido(db, { id: 'R-070' + i, legajo: 'L-200' + i, lab: l, fecha: '2026-12-09', hora: '08:00' }));
        TL.setAhora(db, '2026-12-10 18:30');
        labs.forEach((l, i) => TL.procesarCarga(db, l, TL.armarCSV('2026-12-10 18:00', [`R-070${i},T-1${i},2026-12-12,10:00,EQ,L-200${i},ASIGNADO`, `,T-2${i},2026-12-12,10:00,EQ,L-9999,ASIGNADO`])));
        const tec = labs.reduce((s, l) => s + TL.colaTecnico(db, l).cola.filter((c) => c.turno.startsWith('Excede')).length, 0);
        return ['jefatura ' + TL.indicadores(db).excedeTope, 'técnicos ' + tec];
      },
    },
    /* ------------------------------------------------------------- H08-E y D-007-G */
    {
      grupo: 'H08-E',
      nombre: 'Segundo corte: la reposición vuelve a revisión y decide la jefatura, sin repetir lo mismo (H-05)',
      esperado: ['EN_REVISIÓN', 'Segundo corte', 'aviso a la jefatura', 'sin pedido nuevo'],
      correr() {
        const db = Ej.escenario();
        const n = db.pedidos.length;
        const { pedido: p } = TL.responderCierre(db, 'R-0498', 'corte');
        const aviso = db.avisos.some((a) => a.para === 'Jefatura' && a.asunto.includes('R-0498'));
        return [p.estado, p.regla, aviso ? 'aviso a la jefatura' : 'sin aviso', db.pedidos.length === n ? 'sin pedido nuevo' : 'abrió otro pedido'];
      },
    },
    {
      grupo: 'H08-E',
      nombre: 'La jefatura elige la condición y la carga siguiente confirma la nueva asignación',
      esperado: ['Instancia presencial', 'CONFIRMADA', 'R5'],
      correr() {
        const db = Ej.escenario();
        TL.responderCierre(db, 'R-0498', 'corte');
        TL.decidirCondicion(db, 'R-0498', 'Instancia presencial');
        TL.setAhora(db, '2026-12-11 18:30');
        TL.procesarCarga(db, 'LAB-1', TL.armarCSV('2026-12-11 18:00', ['R-0498,T-0498,2026-12-14,09:00,AULA-2,L-0977,ASIGNADO']));
        const p = db.pedidos.find((x) => x.id === 'R-0498');
        return [p.segundoCorte.condicion, p.estado, p.regla];
      },
    },
    {
      grupo: 'H08-E',
      nombre: '«Sí, la terminé» avisa al técnico para que la registre (H-09)',
      esperado: ['aviso al técnico'],
      correr() {
        const db = Ej.escenario();
        TL.responderCierre(db, 'R-0498', 'realizada');
        return [db.avisos.some((a) => a.para === 'Técnico · Laboratorio 1' && a.asunto.includes('R-0498')) ? 'aviso al técnico' : 'sin aviso'];
      },
    },
    {
      grupo: 'H08-E',
      nombre: 'Un turno común vencido sin «realizado» también queda sin cierre; «se cortó» confirma el corte y abre la reposición (H-05)',
      esperado: ['T-0402 L-1061', 'cortes confirmados 1', 'pedido de T-0402'],
      correr() {
        const db = Ej.escenario();
        const t = TL.sinCierreTurnos(db).map((x) => `${x.id_turno} ${x.legajo}`);
        const r = TL.responderTurno(db, 'LAB-1', 'T-0402', 'L-1061', 'corte');
        return [t.join(','), 'cortes confirmados ' + TL.indicadores(db).cortesConfirmados, r.nuevo && r.nuevo.origen === 'T-0402' ? 'pedido de T-0402' : 'sin pedido'];
      },
    },
    /* ------------------------------------------------------------- P-14 */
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
      nombre: 'Con P-14 apagada, la fila sin equipo se confirma: es lo que objetó el docente',
      esperado: ['CONFIRMADA', 'R5', 'cuarentena 0'],
      correr() {
        const { p, carga } = conPlanilla(['R-0512,T-0512,2026-12-12,10:00,,L-1001,ASIGNADO'], { p14: false });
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
    {
      grupo: 'P-14',
      nombre: 'No se confirma un turno cuyo horario ya pasó (H-07a)',
      esperado: ['RECIBIDA', 'P-14', 'sin pregunta de cierre'],
      correr() {
        const { db, p } = conPlanilla(['R-0512,T-0512,2026-12-01,10:00,OSC-2,L-1001,ASIGNADO']);
        return [p.estado, p.regla, db.avisos.some((a) => a.asunto.includes('Terminaste')) ? 'preguntó' : 'sin pregunta de cierre'];
      },
    },
    {
      grupo: 'P-14',
      nombre: 'Un turno ya vencido que la planilla nueva no trae no cuenta como confirmación caída (H-07b)',
      esperado: ['CONFIRMADA', 'caídas 0'],
      correr() {
        const db = Ej.escenario();
        TL.setAhora(db, '2026-12-11 18:30');
        TL.procesarCarga(db, 'LAB-1', TL.armarCSV('2026-12-11 18:00', ['R-0512,T-0512,2026-12-12,10:00,OSC-2,L-1001,ASIGNADO']));
        const p = db.pedidos.find((x) => x.id === 'R-0498');
        return [p.estado, 'caídas ' + db.caidas];
      },
    },
    /* ------------------------------------------------------------- Robustez */
    {
      grupo: 'Robustez',
      nombre: 'Exportación de Excel en español: «;», BOM, CRLF, comillas, DD/MM/AAAA y H:MM (H-06, H-12)',
      esperado: ['ACEPTADA', 'válidas 1', '2026-12-12 09:00'],
      correr() {
        const db = TL.crearBase('2026-12-10 18:30');
        const t = '﻿codigo;id_turno;fecha;hora;equipo;legajo;estado\r\n;"T-0401";12/12/2026;9:00;OSC-1;L-0900;ASIGNADO\r\nFIN;C1v2;10/12/2026 18:00:00;1;;;\r\n';
        const c = TL.procesarCarga(db, 'LAB-1', t);
        return [c.estado, 'válidas ' + c.filas.length, c.filas[0] ? `${c.filas[0].fecha} ${c.filas[0].hora}` : '—'];
      },
    },
    {
      grupo: 'Robustez',
      nombre: 'Una planilla exportada a las 17:55 cuenta como la del día (H-12)',
      esperado: ['al día a las 19:00', 'sin reclamo'],
      correr() {
        const db = TL.crearBase('2026-12-10 17:56');
        TL.procesarCarga(db, 'LAB-1', TL.armarCSV('2026-12-10 17:55', [',T-0401,2026-12-12,10:00,OSC-1,L-0900,ASIGNADO']));
        TL.setAhora(db, '2026-12-10 19:00');
        return [TL.alDia(TL.vigente(db, 'LAB-1'), db.ahora) ? 'al día a las 19:00' : 'atrasada', db.avisos.some((a) => a.asunto.includes('Falta')) ? 'reclamó' : 'sin reclamo'];
      },
    },
    {
      grupo: 'Robustez',
      nombre: 'Guardas: no se rechaza un pedido cerrado, no se cierra un turno futuro, no hay dos pedidos abiertos por turno (H-14)',
      esperado: ['error', 'error', 'error', 'error'],
      correr() {
        const db = Ej.escenario();
        const p = db.pedidos.find((x) => x.id === 'R-0512');
        const rechazoCerrado = error(() => {
          p.estado = 'REALIZADO';
          TL.rechazar(db, 'R-0512', 'x');
        });
        p.estado = 'CONFIRMADA';
        return [
          rechazoCerrado,
          error(() => TL.responderCierre(db, 'R-0512', 'corte')),
          error(() => TL.nuevoPedido(db, { legajo: 'L-1001', lab: 'LAB-1', fecha: '2026-12-09', hora: '10:00' })),
          error(() => TL.nuevoPedido(db, { legajo: 'L-1001', lab: 'LAB-1', fecha: '2099-01-01', hora: '10:00' })),
        ];
      },
    },
    {
      grupo: 'Robustez',
      nombre: 'La exportación no muestra un turno caído como asignado y neutraliza fórmulas (H-13)',
      esperado: ['sin turno asignado', "'=CMD"],
      correr() {
        const db = TL.crearBase('2026-12-10 09:00');
        TL.nuevoPedido(db, { ...PEDIDO, legajo: '=CMD' });
        TL.setAhora(db, '2026-12-10 18:30');
        TL.procesarCarga(db, 'LAB-1', TL.armarCSV('2026-12-10 18:00', ['R-0512,T-0512,2026-12-12,10:00,OSC-2,=CMD,ASIGNADO']));
        TL.setAhora(db, '2026-12-11 18:30');
        TL.procesarCarga(db, 'LAB-1', TL.armarCSV('2026-12-11 18:00', ['R-0512,T-0512,2026-12-12,10:00,OSC-2,L-7777,ASIGNADO']));
        const linea = TL.exportarPedidosCSV(db).split('\n')[1].split(',');
        return [linea[7] === '' && linea[8] === '' ? 'sin turno asignado' : 'exporta ' + linea[7], linea[1]];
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
      return { grupo: c.grupo, nombre: c.nombre, esperado: c.esperado, obtenido, mesa: c.grupo === 'D-010' && !c.extra, ok: JSON.stringify(obtenido) === JSON.stringify(c.esperado) };
    });
  }

  const api = { casos, correr, GRUPOS };
  root.PruebaDeMesa = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
