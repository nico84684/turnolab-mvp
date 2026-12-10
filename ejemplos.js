/*
 * Escenario de demostración y planillas de ejemplo. Todos los datos son ficticios.
 * Legajos sin nombre ni documento, como en el producto (S-10).
 */
(function (root) {
  'use strict';
  const TL = root.TurnoLab || require('./motor.js');
  const csv = TL.armarCSV;

  /** Planillas que el técnico puede cargar desde el panel. `corte` indica a qué hora corresponde cada una. */
  const PLANILLAS = [
    {
      id: 'lab1-1211',
      lab: 'LAB-1',
      corte: '2026-12-11 18:00',
      titulo: 'Día 2 · el técnico movió un turno y completó otro',
      detalle: 'R-0512 pasa de las 10:00 a las 11:00 (aviso automático); R-0530 ya trae equipo; R-0520 asignado.',
      texto: csv('2026-12-11 18:00', [
        'R-0498,T-0498,2026-12-09,14:00,OSC-1,L-0977,ASIGNADO',
        ',T-0401,2026-12-09,10:00,OSC-2,L-0900,REALIZADO',
        ',T-0402,2026-12-09,16:00,OSC-3,L-1061,ASIGNADO',
        'R-0512,T-0512,2026-12-12,11:00,OSC-2,L-1001,ASIGNADO',
        'R-0530,T-0530,2026-12-12,15:00,OSC-3,L-1080,ASIGNADO',
        'R-0520,T-0520,2026-12-13,09:00,OSC-1,L-1050,ASIGNADO',
        ',T-0533,2026-12-12,16:00,OSC-1,L-0950,ASIGNADO',
      ]),
    },
    {
      id: 'lab2-1211-cortada',
      lab: 'LAB-2',
      corte: '2026-12-11 18:00',
      titulo: 'Día 2 · la exportación llega cortada',
      detalle: 'Falta la fila FIN: se rechaza entera y nadie queda confirmado sobre un dato roto.',
      texto: [TL.ENCABEZADO.join(','), 'R-0519,T-0519,2026-12-12,10:00,ESP-1,L-1044,ASIGNADO', ',T-0450,2026-12-12,11:00,ESP-1,L-0912,ASI'].join('\n'),
    },
    {
      id: 'lab2-1211',
      lab: 'LAB-2',
      corte: '2026-12-11 18:00',
      titulo: 'Día 2 · la planilla completa',
      detalle: 'Llega bien: R-0519 se confirma.',
      texto: csv('2026-12-11 18:00', ['R-0519,T-0519,2026-12-12,10:00,ESP-1,L-1044,ASIGNADO', ',T-0450,2026-12-12,11:00,ESP-1,L-0912,ASIGNADO']),
    },
    {
      id: 'lab3-1211',
      lab: 'LAB-3',
      corte: '2026-12-11 18:00',
      titulo: 'Día 2 · el técnico resolvió los dos casos en revisión',
      detalle: 'Corrigió el legajo de R-0523 y pasó R-0527 a otra fuente: los dos se confirman.',
      texto: csv('2026-12-11 18:00', [
        'R-0523,T-0523,2026-12-12,09:00,FUENTE-1,L-1061,ASIGNADO',
        'R-0527,T-0527,2026-12-12,12:00,FUENTE-3,L-1072,ASIGNADO',
        ',T-0388,2026-12-12,12:00,FUENTE-2,L-0931,ASIGNADO',
        ',T-0390,2026-12-12,14:00,FUENTE-1,L-0944,ASIGNADO',
      ]),
    },
  ];

  /**
   * Situación al 10/12 a las 19:00:
   *  R-0498  confirmado el 08/12 para el 09/12; la planilla no lo marca realizado → «sin cierre».
 *  T-0402  turno común de L-1061 del 09/12, sin «realizado» → también «sin cierre» (D-007-G).
   *  R-0512  confirmado (R5).                    R-0520  el técnico todavía no lo asignó (R2).
   *  R-0530  su fila no trae equipo → cuarentena. R-0519  el Lab. 2 no cargó la planilla (R1).
   *  R-0523  la fila tiene otro legajo (R3).      R-0527  otro estudiante en el mismo equipo y hora (R4).
   */
  function escenario() {
    const db = TL.crearBase('2026-12-08 10:00');
    TL.nuevoPedido(db, { id: 'R-0498', legajo: 'L-0977', lab: 'LAB-1', fecha: '2026-12-05', hora: '15:00', motivo: 'Se cerró la sesión de la plataforma' });
    TL.setAhora(db, '2026-12-08 18:20');
    TL.procesarCarga(db, 'LAB-1', csv('2026-12-08 18:00', ['R-0498,T-0498,2026-12-09,14:00,OSC-1,L-0977,ASIGNADO', ',T-0401,2026-12-09,10:00,OSC-2,L-0900,ASIGNADO']));
    TL.setAhora(db, '2026-12-09 18:15');
    TL.procesarCarga(db, 'LAB-1', csv('2026-12-09 18:00', ['R-0498,T-0498,2026-12-09,14:00,OSC-1,L-0977,ASIGNADO', ',T-0401,2026-12-09,10:00,OSC-2,L-0900,ASIGNADO']));
    TL.procesarCarga(db, 'LAB-2', csv('2026-12-09 18:00', [',T-0440,2026-12-10,11:00,ESP-2,L-0915,ASIGNADO']));
    TL.procesarCarga(db, 'LAB-3', csv('2026-12-09 18:00', [',T-0380,2026-12-10,09:00,FUENTE-1,L-0930,ASIGNADO']));

    TL.setAhora(db, '2026-12-10 09:10');
    const pedidos = [
      ['R-0512', 'L-1001', 'LAB-1', '2026-12-09', '10:00', 'Se cortó mi conexión'],
      ['R-0519', 'L-1044', 'LAB-2', '2026-12-09', '11:00', 'El equipo del laboratorio dejó de responder'],
      ['R-0520', 'L-1050', 'LAB-1', '2026-12-09', '16:00', 'Otro motivo'],
      ['R-0523', 'L-1061', 'LAB-3', '2026-12-09', '09:00', 'Se cerró la sesión de la plataforma'],
      ['R-0527', 'L-1072', 'LAB-3', '2026-12-09', '12:00', 'Se cerró la sesión de la plataforma'],
      ['R-0530', 'L-1080', 'LAB-1', '2026-12-09', '15:00', 'Se cortó mi conexión'],
    ];
    pedidos.forEach(([id, legajo, lab, fecha, hora, motivo], i) => {
      TL.setAhora(db, TL.sumarMinutos('2026-12-10 09:10', i * 35));
      TL.nuevoPedido(db, { id, legajo, lab, fecha, hora, motivo });
    });

    TL.setAhora(db, '2026-12-10 18:20');
    TL.procesarCarga(db, 'LAB-1', csv('2026-12-10 18:00', [
      'R-0498,T-0498,2026-12-09,14:00,OSC-1,L-0977,ASIGNADO',
      ',T-0401,2026-12-09,10:00,OSC-2,L-0900,REALIZADO',
      ',T-0402,2026-12-09,16:00,OSC-3,L-1061,ASIGNADO',
      'R-0512,T-0512,2026-12-12,10:00,OSC-2,L-1001,ASIGNADO',
      'R-0530,T-0530,2026-12-12,15:00,,L-1080,ASIGNADO',
      ',T-0533,2026-12-12,16:00,OSC-1,L-0950,ASIGNADO',
    ]));
    TL.procesarCarga(db, 'LAB-3', csv('2026-12-10 18:00', [
      'R-0523,T-0523,2026-12-12,09:00,FUENTE-1,L-1016,ASIGNADO',
      'R-0527,T-0527,2026-12-12,12:00,FUENTE-2,L-1072,ASIGNADO',
      ',T-0388,2026-12-12,12:00,FUENTE-2,L-0931,ASIGNADO',
      ',T-0390,2026-12-12,14:00,FUENTE-1,L-0944,ASIGNADO',
      ',T-0390,2026-12-12,14:00,FUENTE-1,L-0944,ASIGNADO',
    ]));
    TL.setAhora(db, '2026-12-10 19:00');
    return db;
  }

  const LEGAJOS_DEMO = ['L-1001', 'L-1044', 'L-1050', 'L-1061', 'L-1072', 'L-1080', 'L-0977'];

  const api = { PLANILLAS, escenario, LEGAJOS_DEMO };
  root.Ejemplos = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
