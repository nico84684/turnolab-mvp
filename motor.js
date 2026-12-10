/*
 * TurnoLab · motor del MVP
 *
 * Implementa, sin servidor ni dependencias:
 *   - el pedido con código único de D-002 (reenviarlo no lo duplica);
 *   - la carga diaria de la planilla de D-007 (fila FIN, huella, cuarentena por fila, reenvío, versiones);
 *   - las cinco reglas de confirmación de D-010 (R1 a R5), en orden, guardando la regla aplicada;
 *   - el orden de la cola de D-009 (conflictos primero, tope de 2 por día y por técnico);
 *   - los turnos «sin cierre» de D-007-G y la regla del segundo corte de H08-E (decide la jefatura);
 *   - P-14 (PROPUESTA, pendiente de aprobación): campos obligatorios, horario futuro y comprobación de
 *     lo confirmado en cada carga. Se puede apagar con db.opciones.p14 = false.
 *
 * Corre en el navegador (window.TurnoLab) y en Node (require('./motor.js')).
 * Las fechas son texto 'AAAA-MM-DD HH:MM', hora local de la institución: se comparan como texto.
 */
(function (root) {
  'use strict';

  const VERSION_REGLAS = 'reglas v1.2 (D-010 + P-14)';
  const FORMATO = 'C1v2';
  const ENCABEZADO = ['codigo', 'id_turno', 'fecha', 'hora', 'equipo', 'legajo', 'estado'];
  const LABS = { 'LAB-1': 'Laboratorio 1', 'LAB-2': 'Laboratorio 2', 'LAB-3': 'Laboratorio 3' };
  const TOPE_CONFLICTOS = 2; // D-009: por día y por técnico (hay uno por laboratorio, S-34)
  const UMBRAL_REVISION = 0.1; // D-010-G
  /** Decisión del MVP (el dossier no la fija): una planilla exportada desde las 17:00 cuenta como la del día. */
  const TOLERANCIA_CORTE_MIN = 60;
  /** Decisión del MVP: el dossier pide «categoría de motivo» (H03) sin enumerarlas; se evita el texto libre (H11-B). */
  const MOTIVOS = ['Se cortó mi conexión', 'El equipo del laboratorio dejó de responder', 'Se cerró la sesión de la plataforma', 'Otro motivo', 'Sin indicar'];
  /** S-27: lo que la jefatura puede ofrecer ante un segundo corte (H08-E). */
  const CONDICIONES = ['Otra franja', 'Conexión del campus', 'Instancia presencial'];
  const E = {
    RECIBIDA: 'RECIBIDA',
    CONFIRMADA: 'CONFIRMADA',
    REVISION: 'EN_REVISIÓN',
    REALIZADO: 'REALIZADO',
    RECHAZADA: 'RECHAZADA',
  };
  const FINALES = [E.REALIZADO, E.RECHAZADA];
  const RE_CODIGO = /^R-\d{4,}$/;

  /* ---------------------------------------------------------------- tiempo */
  const RE_FECHA = /^\d{4}-\d{2}-\d{2}$/;
  const RE_HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

  function fechaValida(f) {
    if (!RE_FECHA.test(f || '')) return false;
    const [y, m, d] = f.split('-').map(Number);
    const t = new Date(Date.UTC(y, m - 1, d));
    return t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
  }
  /** Acepta AAAA-MM-DD y DD/MM/AAAA (convención argentina). Devuelve AAAA-MM-DD o null. */
  function normFecha(s) {
    s = String(s || '').trim();
    let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (m) s = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    return fechaValida(s) ? s : null;
  }
  /** Acepta H:MM, HH:MM y HH:MM:SS. Devuelve HH:MM o null. */
  function normHora(s) {
    const m = String(s || '').trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
    if (!m) return null;
    const h = m[1].padStart(2, '0') + ':' + m[2];
    return RE_HORA.test(h) ? h : null;
  }
  function normTs(s) {
    const [f, h] = String(s || '').trim().split(/[ T]+/);
    const nf = normFecha(f);
    const nh = normHora(h);
    return nf && nh ? `${nf} ${nh}` : null;
  }
  function tsValido(ts) {
    return normTs(ts) === ts;
  }
  function aMs(ts) {
    const [f, h = '00:00'] = ts.split(' ');
    const [y, m, d] = f.split('-').map(Number);
    const [hh, mm] = h.split(':').map(Number);
    return Date.UTC(y, m - 1, d, hh, mm);
  }
  function deMs(ms) {
    return new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
  }
  function sumarMinutos(ts, min) {
    return deMs(aMs(ts) + min * 60000);
  }
  /** La planilla que debería regir ahora: la de las 18:00 de hoy, o la de ayer si todavía no son las 18:00. */
  function corteEsperado(ahora) {
    const [f, h] = ahora.split(' ');
    return h >= '18:00' ? f + ' 18:00' : sumarMinutos(f + ' 18:00', -1440);
  }
  function alDia(carga, ahora) {
    return !!carga && carga.corte >= sumarMinutos(corteEsperado(ahora), -TOLERANCIA_CORTE_MIN);
  }
  function fmt(ts) {
    if (!ts) return '—';
    const [f, h] = ts.split(' ');
    const [, m, d] = f.split('-');
    return `${d}/${m}${h ? ' ' + h : ''}`;
  }
  function fmtTurno(fecha, hora) {
    return `${fmt(fecha)} a las ${hora}`;
  }

  /* ------------------------------------------------------------------- CSV */
  /** RFC 4180 simplificado. Acepta coma o punto y coma (Excel en español exporta con «;»). */
  function separador(texto) {
    const primera = String(texto || '').replace(/^﻿/, '').split(/\r?\n/, 1)[0] || '';
    return primera.includes(';') && !primera.includes(',') ? ';' : ',';
  }
  function parsearCSV(texto) {
    const t = String(texto || '').replace(/^﻿/, '');
    const sep = separador(t);
    const filas = [];
    let fila = [];
    let campo = '';
    let comillas = false;
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (comillas) {
        if (c === '"') {
          if (t[i + 1] === '"') {
            campo += '"';
            i++;
          } else comillas = false;
        } else campo += c;
      } else if (c === '"') comillas = true;
      else if (c === sep) {
        fila.push(campo);
        campo = '';
      } else if (c === '\n' || c === '\r') {
        if (c === '\r' && t[i + 1] === '\n') i++;
        fila.push(campo);
        filas.push(fila);
        fila = [];
        campo = '';
      } else campo += c;
    }
    if (campo !== '' || fila.length) {
      fila.push(campo);
      filas.push(fila);
    }
    return filas.filter((f) => !f.every((c) => c.trim() === ''));
  }

  /** Huella FNV-1a de 32 bits sobre el texto normalizado. Alcanza para detectar reenvíos; no es una firma criptográfica. */
  function huellaTexto(texto) {
    const t = String(texto || '')
      .replace(/^﻿/, '')
      .replace(/\r\n?/g, '\n')
      .replace(/[ \t]+$/gm, '')
      .trim();
    let h = 0x811c9dc5;
    for (let i = 0; i < t.length; i++) {
      h ^= t.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
  }

  /* ------------------------------------------------------------------ base */
  function crearBase(ahora, opciones) {
    if (!tsValido(ahora)) throw new Error('Hora inicial inválida: ' + ahora);
    return { version: 2, ahora, opciones: { p14: true, ...(opciones || {}) }, pedidos: [], cargas: [], avisos: [], cierres: {}, secuencia: 600, caidas: 0, claves: {} };
  }
  /** Comprueba que un objeto guardado tenga la forma mínima de la base. */
  function baseValida(db) {
    return (
      !!db &&
      typeof db === 'object' &&
      db.version === 2 &&
      tsValido(db.ahora) &&
      Array.isArray(db.pedidos) &&
      Array.isArray(db.cargas) &&
      Array.isArray(db.avisos) &&
      !!db.opciones &&
      !!db.cierres &&
      !!db.claves
    );
  }
  const p14 = (db) => db.opciones.p14 !== false;

  function vigente(db, lab) {
    let v = null;
    for (const c of db.cargas) {
      if (c.lab !== lab || c.estado !== 'ACEPTADA') continue;
      if (!v || c.corte > v.corte || (c.corte === v.corte && c.version > v.version)) v = c;
    }
    return v;
  }

  function avisar(db, para, asunto, texto, clave) {
    if (clave) {
      if (db.claves[clave]) return;
      db.claves[clave] = true;
    }
    db.avisos.push({ t: db.ahora, para, asunto, texto });
  }
  const paraTecnico = (lab) => `Técnico · ${LABS[lab]}`;

  function proximoCodigo(db) {
    let n = db.secuencia + 1;
    while (db.pedidos.some((p) => p.id === 'R-' + String(n).padStart(4, '0'))) n++;
    return 'R-' + String(n).padStart(4, '0');
  }

  function registrar(db, p, estado, regla, mensaje, corte) {
    p.historial.push({ t: db.ahora, estado, regla, version: VERSION_REGLAS, corte: corte || null, mensaje });
  }

  /* --------------------------------------------------------------- pedidos */
  /**
   * Alta de un pedido de reposición (contrato C2). Idempotente: si el código ya existe,
   * devuelve el pedido original y no crea otro (D-002-D, reenvío tras un corte de red).
   */
  function nuevoPedido(db, datos) {
    const id = String(datos.id || proximoCodigo(db)).trim().toUpperCase();
    if (!RE_CODIGO.test(id)) throw new Error('Código de pedido inválido.');
    const existente = db.pedidos.find((p) => p.id === id);
    if (existente) return { pedido: existente, reenvio: true };
    const legajo = String(datos.legajo || '').trim().toUpperCase();
    if (!legajo) throw new Error('Falta el legajo.');
    if (!LABS[datos.lab]) throw new Error('Laboratorio desconocido.');
    const fecha = normFecha(datos.fecha);
    const hora = normHora(datos.hora);
    if (!fecha || !hora) throw new Error('Indicá la fecha y la hora del turno que se cortó.');
    if (`${fecha} ${hora}` > db.ahora) throw new Error('El turno que se cortó no puede ser posterior a ahora.');
    const motivo = datos.motivo ? String(datos.motivo) : 'Sin indicar';
    if (!MOTIVOS.includes(motivo)) throw new Error('Elegí un motivo de la lista.');
    // H03-C: una sola solicitud abierta por turno
    const abierto = db.pedidos.find(
      (p) => p.legajo === legajo && p.lab === datos.lab && p.turno_original.fecha === fecha && p.turno_original.hora === hora && !FINALES.includes(p.estado),
    );
    if (abierto) throw new Error(`Ya tenés un pedido abierto para ese turno: ${abierto.id}.`);
    const n = Number(id.slice(2));
    if (n > db.secuencia) db.secuencia = n;
    const p = {
      id,
      legajo,
      lab: datos.lab,
      turno_original: { fecha, hora },
      motivo,
      origen: datos.origen || null,
      creado: db.ahora,
      estado: E.RECIBIDA,
      regla: '—',
      mensaje: 'Recibimos tu pedido. Todavía no es un turno: te avisamos cuando figure en la planilla del laboratorio.',
      detalle: null,
      prioridad: false,
      huella: null,
      evaluadoCon: null,
      respuesta: null,
      segundoCorte: null,
      historial: [],
    };
    registrar(db, p, E.RECIBIDA, '—', p.mensaje);
    db.pedidos.push(p);
    // F6: aviso al técnico sin datos personales
    avisar(db, paraTecnico(p.lab), `Pedido pendiente ${p.id}`, `Hay un pedido de reposición nuevo (${p.id}). Asignalo en la planilla copiando el código en la columna «codigo».`);
    reevaluar(db);
    return { pedido: p, reenvio: false };
  }

  /* ---------------------------------------------------------------- reglas */
  /** D-010: cinco reglas en orden; gana la primera que se cumple. Un dato faltante espera o deriva, nunca rechaza. */
  function evaluar(p, carga, ahora, opciones) {
    const conP14 = !opciones || opciones.p14 !== false;
    // R1 · ¿hay planilla del día, aceptada y posterior al pedido?
    if (!carga || !alDia(carga, ahora)) {
      return {
        estado: E.RECIBIDA,
        regla: 'R1',
        mensaje: carga
          ? `Recibimos tu pedido. La planilla del laboratorio es del ${fmt(carga.corte)}; te confirmamos cuando se actualice.`
          : 'Recibimos tu pedido. El laboratorio todavía no cargó su planilla; te confirmamos cuando llegue.',
      };
    }
    if (carga.corte < p.creado) {
      return {
        estado: E.RECIBIDA,
        regla: 'R1',
        mensaje: `Recibimos tu pedido. Lo buscamos en la próxima planilla del laboratorio (la vigente es del ${fmt(carga.corte)}, anterior a tu pedido).`,
      };
    }
    // R2 · ¿el código figura en la planilla? (si su fila está en cuarentena, todavía no)
    const enCuarentena = carga.cuarentena.find((q) => q.codigo === p.id);
    if (enCuarentena) {
      return {
        estado: E.RECIBIDA,
        regla: 'R2',
        mensaje: `El técnico todavía no completó la asignación (planilla del ${fmt(carga.corte)}).`,
        detalle: enCuarentena.motivo,
      };
    }
    const fila = carga.filas.find((f) => f.codigo === p.id);
    if (!fila) {
      return { estado: E.RECIBIDA, regla: 'R2', mensaje: `El técnico todavía no asignó tu turno (planilla del ${fmt(carga.corte)}).` };
    }
    // R3 · ¿coincide el legajo, y no falta?
    if (!fila.legajo || fila.legajo !== p.legajo) {
      return {
        estado: E.REVISION,
        regla: 'R3',
        mensaje: fila.legajo
          ? 'En revisión: el turno figura con otro legajo. Lo revisa el técnico.'
          : 'En revisión: el turno figura sin legajo. Lo revisa el técnico.',
      };
    }
    if (fila.estado === 'REALIZADO') {
      return { estado: E.REALIZADO, regla: 'R5', mensaje: 'La planilla registra tu práctica como realizada.' };
    }
    // P-14 · el horario asignado tiene que ser futuro
    if (conP14 && `${fila.fecha} ${fila.hora}` < carga.corte) {
      return {
        estado: E.RECIBIDA,
        regla: 'P-14',
        mensaje: `El turno que figura en la planilla (${fmtTurno(fila.fecha, fila.hora)}) ya pasó: el técnico tiene que asignarte otro.`,
      };
    }
    // R4 · ¿otro legajo (o una fila sin legajo) ocupa el mismo equipo y horario? Ante la duda, se deriva.
    const ocupa = carga.filas.find((f) => f !== fila && f.equipo === fila.equipo && f.fecha === fila.fecha && f.hora === fila.hora && f.legajo !== p.legajo);
    if (ocupa) {
      return {
        estado: E.REVISION,
        regla: 'R4',
        prioridad: true,
        mensaje: 'En revisión: el equipo y el horario figuran también con otro estudiante. Tu pedido va primero en la cola.',
      };
    }
    // R5 · confirmar, diciendo de cuándo es el dato
    return {
      estado: E.CONFIRMADA,
      regla: 'R5',
      huella: { equipo: fila.equipo, fecha: fila.fecha, hora: fila.hora, legajo: fila.legajo, corte: carga.corte },
      mensaje: `Tu reposición figura asignada en la planilla del ${fmt(carga.corte)}: ${fmtTurno(fila.fecha, fila.hora)} en ${fila.equipo || 'el equipo que indique el técnico'}.`,
    };
  }

  const MOTIVO_TECNICO = { R3: 'el legajo no coincide', R4: 'otro estudiante figura en el mismo equipo y horario', 'P-14': 'una confirmación dejó de estar respaldada' };

  function aplicar(db, p, r, carga) {
    p.mensaje = r.mensaje;
    p.detalle = r.detalle || null;
    p.evaluadoCon = carga ? carga.id : null;
    if (r.prioridad) p.prioridad = true;
    if (r.huella) p.huella = { ...r.huella, carga: carga.id };
    if (p.estado === r.estado && p.regla === r.regla) return;
    if (r.estado === E.CONFIRMADA) p.respuesta = null; // una nueva asignación vuelve a preguntar si se terminó
    p.estado = r.estado;
    p.regla = r.regla;
    registrar(db, p, r.estado, r.regla, r.mensaje, carga && carga.corte);
    if (r.estado === E.CONFIRMADA) avisar(db, p.legajo, `Tu reposición ${p.id} quedó asignada`, r.mensaje);
    if (r.estado === E.REVISION) {
      avisar(db, p.legajo, `Tu pedido ${p.id} está en revisión`, r.mensaje);
      avisar(db, paraTecnico(p.lab), `Revisar ${p.id}`, `El pedido ${p.id} quedó en revisión: ${MOTIVO_TECNICO[r.regla] || r.regla}.`);
    }
    if (r.estado === E.REALIZADO) avisar(db, p.legajo, `Práctica ${p.id} realizada`, r.mensaje);
  }

  /** Lo confirmado frente a una planilla nueva. Con P-14: avisa cambios y devuelve a revisión lo que dejó de estar respaldado. */
  function comprobar(db, p, carga) {
    const h = p.huella;
    const fila = carga.filas.find((f) => f.codigo === p.id);
    const realizado = fila && fila.estado === 'REALIZADO' && fila.legajo === p.legajo;
    // Un turno que ya ocurrió no se compara: o la planilla lo marca realizado, o queda «sin cierre».
    if (`${h.fecha} ${h.hora}` < carga.corte || !p14(db)) {
      if (realizado) aplicar(db, p, { estado: E.REALIZADO, regla: 'R5', mensaje: 'La planilla registra tu práctica como realizada.' }, carga);
      else p.huella.carga = carga.id;
      return;
    }
    const r = evaluar(p, carga, db.ahora, db.opciones);
    if (r.regla === 'R1') return; // la planilla nueva todavía no es la del día: la confirmación sigue en pie
    if (r.estado === E.CONFIRMADA) {
      const cambios = ['equipo', 'fecha', 'hora'].filter((k) => r.huella[k] !== h[k]);
      p.huella = { ...r.huella, carga: carga.id };
      p.mensaje = r.mensaje;
      p.evaluadoCon = carga.id;
      if (cambios.length) {
        const texto = `Cambió tu turno: ahora es el ${fmtTurno(r.huella.fecha, r.huella.hora)} en ${r.huella.equipo} (antes: ${fmtTurno(h.fecha, h.hora)} en ${h.equipo}). Dato de la planilla del ${fmt(carga.corte)}.`;
        p.mensaje = texto;
        registrar(db, p, E.CONFIRMADA, 'P-14', texto, carga.corte);
        avisar(db, p.legajo, `Cambió tu turno ${p.id}`, texto);
      }
      return;
    }
    if (r.estado === E.REALIZADO) {
      aplicar(db, p, r, carga);
      return;
    }
    const motivo =
      r.regla === 'R4'
        ? 'el equipo y el horario figuran también con otro estudiante'
        : r.regla === 'R3'
          ? 'el turno figura con otro legajo'
          : 'la asignación ya no figura completa en la planilla';
    db.caidas += 1;
    aplicar(
      db,
      p,
      {
        estado: E.REVISION,
        regla: 'P-14',
        prioridad: true,
        mensaje: `Tu turno volvió a revisión: ${motivo} (planilla del ${fmt(carga.corte)}). Fue un error nuestro: tu pedido va primero en la cola.`,
      },
      carga,
    );
  }

  /** Vuelve a aplicar las reglas con la planilla vigente y la hora actual. */
  function reevaluar(db) {
    for (const p of db.pedidos) {
      if (FINALES.includes(p.estado)) continue;
      const carga = vigente(db, p.lab);
      if (p.estado === E.CONFIRMADA) {
        if (carga && carga.id !== p.huella.carga) comprobar(db, p, carga);
        continue;
      }
      if (p.estado === E.REVISION) {
        // Lo que está en revisión lo resuelve el técnico (o la jefatura): solo se vuelve a mirar con una planilla nueva,
        // y solo sale si la planilla ya lo respalda.
        if (!carga || p.evaluadoCon === carga.id) continue;
        const r = evaluar(p, carga, db.ahora, db.opciones);
        p.evaluadoCon = carga.id;
        if (r.estado === E.RECIBIDA || (p.segundoCorte && r.estado === E.REVISION)) continue;
        aplicar(db, p, r, carga);
        continue;
      }
      aplicar(db, p, evaluar(p, carga, db.ahora, db.opciones), carga);
    }
    // Turnos vencidos sin «realizado»: se le pregunta al estudiante al día siguiente (D-007-G)
    for (const p of sinCierre(db)) {
      if (p.respuesta) continue;
      avisar(db, p.legajo, `¿Terminaste la práctica ${p.id}?`, `Tu turno del ${fmtTurno(p.huella.fecha, p.huella.hora)} no figura como realizado. Contanos si la terminaste o si se cortó.`, `cierre|${p.id}|${p.huella.fecha} ${p.huella.hora}`);
    }
    for (const t of sinCierreTurnos(db)) {
      if (t.respuesta) continue;
      avisar(db, t.legajo, `¿Terminaste tu práctica del ${fmt(t.fecha)}?`, `Tu turno del ${fmtTurno(t.fecha, t.hora)} en ${t.equipo} (${LABS[t.lab]}) no figura como realizado. Contanos si la terminaste o si se cortó.`, `cierre|${t.lab}|${t.id_turno}`);
    }
    // Planilla que falta: al técnico a las 19:00 y a la jefatura a las 07:30 (D-007-F). Solo laboratorios que ya cargan.
    const esperado = corteEsperado(db.ahora);
    for (const lab of Object.keys(LABS)) {
      if (!db.cargas.some((c) => c.lab === lab)) continue;
      if (alDia(vigente(db, lab), db.ahora)) continue;
      if (db.ahora >= sumarMinutos(esperado, 60)) {
        avisar(db, paraTecnico(lab), 'Falta la planilla de hoy', `No llegó la planilla del ${fmt(esperado)}. Los pedidos nuevos siguen en espera hasta que llegue.`, `falta|${lab}|${esperado}|t`);
      }
      if (db.ahora >= sumarMinutos(esperado, 810)) {
        avisar(db, 'Jefatura', `Reclamar la planilla del ${LABS[lab]}`, `El ${LABS[lab]} no cargó la planilla del ${fmt(esperado)}.`, `falta|${lab}|${esperado}|j`);
      }
    }
  }

  /* ----------------------------------------------------------------- carga */
  /**
   * Procesa el CSV diario de un laboratorio (contrato C1 v2). El laboratorio sale de la sesión del técnico,
   * no del archivo. Devuelve el acuse; si el mismo archivo ya fue aceptado, devuelve el acuse original (reenvío).
   * Un archivo rechazado no bloquea nada: si se vuelve a enviar, se valida de nuevo.
   */
  function procesarCarga(db, lab, texto) {
    if (!LABS[lab]) throw new Error('Laboratorio desconocido.');
    const huella = huellaTexto(texto);
    const previa = db.cargas.find((c) => c.lab === lab && c.huella === huella && c.estado === 'ACEPTADA');
    if (previa) return { ...previa, reenvio: true };

    const base = { id: 'C-' + String(db.cargas.length + 1).padStart(3, '0'), lab, huella, recibido: db.ahora, reenvio: false };
    const rechazo = (motivo) => {
      const c = { ...base, estado: 'RECHAZADA', motivo, corte: null, version: 0, filas: [], cuarentena: [], repetidas: 0, total: 0 };
      db.cargas.push(c);
      return c;
    };

    const filas = parsearCSV(texto);
    if (!filas.length) return rechazo('El archivo está vacío.');
    const enc = filas[0].map((s) => s.trim().toLowerCase());
    while (enc.length > ENCABEZADO.length && enc[enc.length - 1] === '') enc.pop();
    if (enc.join(',') !== ENCABEZADO.join(',')) return rechazo(`Las columnas no son las del formato ${FORMATO}: «${ENCABEZADO.join(', ')}».`);
    const fin = filas[filas.length - 1].map((s) => (s || '').trim());
    if (fin[0].toUpperCase() !== 'FIN') return rechazo('Falta la fila FIN: el archivo llegó cortado. Rige la planilla anterior.');
    const [, version, corteTxt, cantidad] = fin;
    if (version !== FORMATO) return rechazo(`La fila FIN declara el formato «${version || '—'}» y se espera ${FORMATO}.`);
    const corte = normTs(corteTxt);
    if (!corte) return rechazo('La fila FIN no trae un corte válido (AAAA-MM-DD HH:MM).');
    if (corte > db.ahora) return rechazo(`El corte ${fmt(corte)} es posterior a la hora actual.`);
    const datos = filas.slice(1, -1);
    if (String(datos.length) !== String(cantidad)) return rechazo(`La fila FIN dice ${cantidad} filas y llegaron ${datos.length}: el archivo llegó incompleto. Rige la planilla anterior.`);
    if (datos.some((f) => f.length < ENCABEZADO.length || f.slice(ENCABEZADO.length).some((c) => c.trim()))) return rechazo('Hay filas con más o menos columnas que el encabezado.');
    const v = vigente(db, lab);
    if (v && corte < v.corte) return rechazo(`El corte ${fmt(corte)} es anterior al vigente (${fmt(v.corte)}).`);

    const obligatorios = p14(db) ? ['id_turno', 'fecha', 'hora', 'equipo'] : ['id_turno', 'fecha', 'hora'];
    const ok = [];
    const cuarentena = [];
    let repetidas = 0;
    const porTurno = new Map();
    datos.forEach((f, i) => {
      const crudo = Object.fromEntries(ENCABEZADO.map((k, j) => [k, (f[j] || '').trim()]));
      const r = { ...crudo, linea: i + 2 };
      ['codigo', 'id_turno', 'equipo', 'legajo', 'estado'].forEach((k) => (r[k] = r[k].toUpperCase()));
      const faltan = obligatorios.filter((k) => !r[k]);
      let motivo = null;
      if (faltan.length) motivo = 'Falta ' + faltan.join(', ');
      else if (!(r.fecha = normFecha(r.fecha))) motivo = 'Fecha inválida (AAAA-MM-DD o DD/MM/AAAA)';
      else if (!(r.hora = normHora(r.hora))) motivo = 'Hora inválida (HH:MM)';
      else if (!['ASIGNADO', 'REALIZADO'].includes(r.estado)) motivo = 'Estado desconocido (ASIGNADO o REALIZADO)';
      else if (r.codigo && !RE_CODIGO.test(r.codigo)) motivo = 'Código con formato inválido (R-0000)';
      if (motivo) {
        cuarentena.push({ ...r, fecha: crudo.fecha, hora: crudo.hora, motivo });
        return;
      }
      const firma = ENCABEZADO.map((k) => r[k]).join('|');
      const prev = porTurno.get(r.id_turno);
      if (prev) {
        if (!prev.choque && prev.firma === firma) repetidas++; // fila repetida: no se cuenta dos veces
        else {
          prev.choque = true;
          cuarentena.push({ ...r, motivo: `El turno ${r.id_turno} aparece más de una vez con datos distintos` });
        }
        return;
      }
      porTurno.set(r.id_turno, { firma, r });
      ok.push(r);
    });
    // Un turno con versiones distintas, o un código en dos turnos: ninguna de esas filas se usa
    const porCodigo = {};
    ok.forEach((r) => r.codigo && (porCodigo[r.codigo] = (porCodigo[r.codigo] || 0) + 1));
    const filasOk = [];
    for (const r of ok) {
      if (porTurno.get(r.id_turno).choque) cuarentena.push({ ...r, motivo: `El turno ${r.id_turno} aparece más de una vez con datos distintos` });
      else if (r.codigo && porCodigo[r.codigo] > 1) cuarentena.push({ ...r, motivo: `El código ${r.codigo} figura en más de un turno` });
      else filasOk.push(r);
    }
    cuarentena.sort((a, b) => a.linea - b.linea);

    const nVersion = db.cargas.filter((c) => c.lab === lab && c.estado === 'ACEPTADA' && c.corte === corte).length + 1;
    const carga = { ...base, estado: 'ACEPTADA', motivo: null, corte, version: nVersion, filas: filasOk, cuarentena, repetidas, total: datos.length };
    db.cargas.push(carga);
    if (cuarentena.length) {
      avisar(db, paraTecnico(lab), `${cuarentena.length} fila(s) en cuarentena`, `Corregilas en la planilla: entran en la carga siguiente. ${cuarentena.map((q) => `Línea ${q.linea}: ${q.motivo}`).join(' · ')}`);
    }
    reevaluar(db);
    return carga;
  }

  /* --------------------------------------------------------------- acciones */
  /** Avanza el reloj. Pasa por las 07:30 y las 19:00 intermedias para no saltear avisos. */
  function setAhora(db, ts) {
    const nuevo = normTs(ts);
    if (!nuevo) throw new Error('Hora inválida.');
    if (nuevo < db.ahora) throw new Error('El reloj de la demostración solo avanza.');
    const hitos = [];
    for (let d = db.ahora.slice(0, 10); d <= nuevo.slice(0, 10); d = sumarMinutos(d + ' 00:00', 1440).slice(0, 10)) {
      hitos.push(d + ' 07:30', d + ' 19:00');
    }
    for (const t of hitos.filter((t) => t > db.ahora && t < nuevo)) {
      db.ahora = t;
      reevaluar(db);
    }
    db.ahora = nuevo;
    reevaluar(db);
  }

  function setOpcion(db, clave, valor) {
    if (clave !== 'p14') throw new Error('Opción desconocida.');
    db.opciones.p14 = !!valor;
  }

  /** El técnico rechaza con motivo. RECHAZADA nunca es automática (D-010) y no pisa un estado final. */
  function rechazar(db, id, motivo) {
    const p = db.pedidos.find((x) => x.id === id);
    if (!p) throw new Error('No existe el pedido ' + id);
    if (FINALES.includes(p.estado)) throw new Error(`El pedido ${id} ya está cerrado.`);
    if (!String(motivo || '').trim()) throw new Error('El rechazo necesita un motivo.');
    const m = `El técnico rechazó el pedido: ${String(motivo).trim()}`;
    p.estado = E.RECHAZADA;
    p.regla = 'Técnico';
    p.mensaje = m;
    registrar(db, p, E.RECHAZADA, 'Técnico', m);
    avisar(db, p.legajo, `Tu pedido ${p.id} fue rechazado`, m);
    return p;
  }

  /**
   * Respuesta del estudiante sobre una reposición «sin cierre».
   * «Se cortó» es un segundo corte (H08-E): pasa a EN_REVISIÓN, no se ofrece repetir lo mismo y decide la jefatura.
   */
  function responderCierre(db, id, respuesta) {
    const p = sinCierre(db).find((x) => x.id === id);
    if (!p) throw new Error('Ese pedido no está esperando cierre.');
    if (p.respuesta) throw new Error('Ya respondiste.');
    if (respuesta === 'realizada') {
      p.respuesta = 'realizada';
      registrar(db, p, E.CONFIRMADA, 'Estudiante', 'Dijiste que terminaste la práctica. Falta que el técnico la registre como realizada.');
      avisar(db, paraTecnico(p.lab), `Registrar ${p.id} como realizado`, `El estudiante dice que terminó la práctica del ${fmtTurno(p.huella.fecha, p.huella.hora)} en ${p.huella.equipo}. Marcala REALIZADO en la planilla.`);
      return { pedido: p };
    }
    if (respuesta !== 'corte') throw new Error('Respuesta desconocida.');
    p.respuesta = 'corte';
    p.segundoCorte = { t: db.ahora, condicion: null };
    p.estado = E.REVISION;
    p.regla = 'Segundo corte';
    p.prioridad = false;
    p.evaluadoCon = (vigente(db, p.lab) || {}).id || null;
    p.mensaje = 'Se volvió a cortar. No te ofrecemos repetir lo mismo: la jefatura te va a proponer otra condición (otra franja, una conexión del campus o una instancia presencial).';
    registrar(db, p, E.REVISION, 'Segundo corte', p.mensaje);
    avisar(db, p.legajo, `Tu reposición ${p.id} se volvió a cortar`, p.mensaje);
    avisar(db, 'Jefatura', `Segundo corte en ${p.id}`, `La reposición ${p.id} (${LABS[p.lab]}) se volvió a cortar. Elegí otra condición: ${CONDICIONES.join(', ').toLowerCase()}.`);
    return { pedido: p };
  }

  /** La jefatura elige la condición para un segundo corte (S-27). El técnico la asigna en la planilla. */
  function decidirCondicion(db, id, condicion) {
    const p = db.pedidos.find((x) => x.id === id);
    if (!p || !p.segundoCorte || p.estado !== E.REVISION) throw new Error('Ese pedido no espera una decisión de la jefatura.');
    if (!CONDICIONES.includes(condicion)) throw new Error('Condición desconocida.');
    p.segundoCorte.condicion = condicion;
    const m = `La jefatura te propone: ${condicion.toLowerCase()}. Te avisamos cuando figure en la planilla.`;
    p.mensaje = m;
    registrar(db, p, E.REVISION, 'Jefatura', m);
    avisar(db, p.legajo, `Nueva condición para ${p.id}`, m);
    avisar(db, paraTecnico(p.lab), `Asignar ${p.id}: ${condicion.toLowerCase()}`, `La jefatura eligió «${condicion}» para ${p.id}. Actualizá su fila en la planilla (fecha, hora y equipo); la carga siguiente lo confirma.`);
    return p;
  }

  /** Respuesta del estudiante sobre un turno común «sin cierre». «Se cortó» confirma el corte y abre la reposición. */
  function responderTurno(db, lab, idTurno, legajo, respuesta) {
    const t = sinCierreTurnos(db).find((x) => x.lab === lab && x.id_turno === idTurno && x.legajo === String(legajo || '').toUpperCase());
    if (!t) throw new Error('Ese turno no está esperando cierre.');
    if (t.respuesta) throw new Error('Ya respondiste.');
    if (!['realizada', 'corte'].includes(respuesta)) throw new Error('Respuesta desconocida.');
    db.cierres[`${lab}|${idTurno}`] = { respuesta, t: db.ahora, legajo: t.legajo };
    if (respuesta === 'realizada') {
      avisar(db, paraTecnico(lab), `Registrar ${idTurno} como realizado`, `El estudiante dice que terminó la práctica del ${fmtTurno(t.fecha, t.hora)} en ${t.equipo}. Marcala REALIZADO en la planilla.`);
      return { turno: t };
    }
    const nuevo = nuevoPedido(db, { legajo: t.legajo, lab, fecha: t.fecha, hora: t.hora, motivo: 'Sin indicar', origen: idTurno });
    return { turno: t, nuevo: nuevo.pedido };
  }

  /* ---------------------------------------------------------------- vistas */
  /** Reposiciones confirmadas cuyo turno fue un día anterior al de la planilla vigente y no figuran realizadas. */
  function sinCierre(db) {
    return db.pedidos.filter((p) => {
      if (p.estado !== E.CONFIRMADA || !p.huella) return false;
      const v = vigente(db, p.lab);
      return v && p.huella.fecha < v.corte.slice(0, 10);
    });
  }
  /** Turnos comunes (sin código) de días anteriores que la planilla vigente no marca realizados (D-007-G). */
  function sinCierreTurnos(db, lab) {
    const labs = lab ? [lab] : Object.keys(LABS);
    const out = [];
    for (const l of labs) {
      const v = vigente(db, l);
      if (!v) continue;
      for (const f of v.filas) {
        if (f.codigo || f.estado !== 'ASIGNADO' || !f.legajo || f.fecha >= v.corte.slice(0, 10)) continue;
        const c = db.cierres[`${l}|${f.id_turno}`];
        out.push({ lab: l, id_turno: f.id_turno, fecha: f.fecha, hora: f.hora, equipo: f.equipo, legajo: f.legajo, respuesta: c ? c.respuesta : null });
      }
    }
    return out;
  }

  const porLlegada = (a, b) => (a.creado < b.creado ? -1 : a.creado > b.creado ? 1 : 0);

  /** D-009: conflictos y confirmaciones caídas primero, hasta 2 por día; lo que excede el tope va a la jefatura. */
  function colaTecnico(db, lab) {
    const ps = db.pedidos.filter((p) => p.lab === lab);
    const revision = ps.filter((p) => p.estado === E.REVISION).sort((a, b) => Number(b.prioridad) - Number(a.prioridad) || porLlegada(a, b));
    let n = 0;
    const cola = revision.map((p) => {
      let turno = 'Por orden de llegada';
      if (p.segundoCorte) turno = p.segundoCorte.condicion ? `Asignar: ${p.segundoCorte.condicion.toLowerCase()}` : 'Segundo corte: decide la jefatura';
      else if (p.prioridad) turno = ++n <= TOPE_CONFLICTOS ? 'Primero hoy' : 'Excede el tope: decide la jefatura';
      return { pedido: p, turno };
    });
    const porAsignar = ps.filter((p) => p.estado === E.RECIBIDA).sort(porLlegada);
    const v = vigente(db, lab);
    return {
      cola,
      porAsignar,
      sinCierre: sinCierre(db).filter((p) => p.lab === lab),
      sinCierreTurnos: sinCierreTurnos(db, lab),
      cuarentena: v ? v.cuarentena : [],
      vigente: v,
      alDia: alDia(v, db.ahora),
    };
  }

  function indicadores(db) {
    const porEstado = {};
    Object.values(E).forEach((e) => (porEstado[e] = 0));
    db.pedidos.forEach((p) => (porEstado[p.estado] = (porEstado[p.estado] || 0) + 1));
    const activos = db.pedidos.length - porEstado[E.RECHAZADA];
    const esperado = corteEsperado(db.ahora);
    const labs = Object.keys(LABS).map((lab) => {
      const v = vigente(db, lab);
      const ultima = db.cargas.filter((c) => c.lab === lab).slice(-1)[0] || null;
      const conflictos = db.pedidos.filter((p) => p.lab === lab && p.estado === E.REVISION && p.prioridad && !p.segundoCorte).length;
      return {
        lab,
        nombre: LABS[lab],
        vigente: v,
        alDia: alDia(v, db.ahora),
        ultima,
        cuarentena: v ? v.cuarentena.length : 0,
        enCola: db.pedidos.filter((p) => p.lab === lab && p.estado === E.REVISION).length,
        conflictos,
        excedeTope: Math.max(0, conflictos - TOPE_CONFLICTOS),
      };
    });
    const turnos = sinCierreTurnos(db);
    return {
      total: db.pedidos.length,
      porEstado,
      revision: activos ? porEstado[E.REVISION] / activos : 0,
      umbralRevision: UMBRAL_REVISION,
      caidas: db.caidas,
      sinCierre: sinCierre(db).filter((p) => !p.respuesta).length + turnos.filter((t) => !t.respuesta).length,
      cortesConfirmados: Object.values(db.cierres).filter((c) => c.respuesta === 'corte').length,
      segundosCortes: db.pedidos.filter((p) => p.segundoCorte && p.estado === E.REVISION),
      conflictos: labs.reduce((s, l) => s + l.conflictos, 0),
      excedeTope: labs.reduce((s, l) => s + l.excedeTope, 0),
      esperado,
      labs,
    };
  }

  /** Exportación estándar de los pedidos: sin nombres ni documentos, y a prueba de fórmulas al abrirla en una planilla. */
  function exportarPedidosCSV(db) {
    const cols = ['id', 'legajo', 'laboratorio', 'turno_cortado', 'motivo', 'estado', 'regla', 'turno_asignado', 'equipo', 'corte_planilla', 'creado', 'origen'];
    const celda = (s) => {
      let v = String(s == null ? '' : s);
      if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; // inyección de fórmulas (CSV injection)
      return /[",;\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
    };
    const filas = db.pedidos.map((p) => {
      const asignado = (p.estado === E.CONFIRMADA || p.estado === E.REALIZADO) && p.huella;
      return [
        p.id,
        p.legajo,
        LABS[p.lab],
        `${p.turno_original.fecha} ${p.turno_original.hora}`,
        p.motivo,
        p.estado,
        p.regla,
        asignado ? `${p.huella.fecha} ${p.huella.hora}` : '',
        asignado ? p.huella.equipo : '',
        asignado ? p.huella.corte : '',
        p.creado,
        p.origen || '',
      ]
        .map(celda)
        .join(',');
    });
    return [cols.join(','), ...filas].join('\n');
  }

  /** Arma un CSV en formato C1 v2 con su fila FIN (lo que en la planilla hace una fórmula, S-22). */
  function armarCSV(corte, filas, sep) {
    sep = sep || ',';
    return [ENCABEZADO.join(sep), ...filas, ['FIN', FORMATO, corte, filas.length].join(sep)].join('\n');
  }

  const api = {
    VERSION_REGLAS,
    FORMATO,
    ENCABEZADO,
    LABS,
    TOPE_CONFLICTOS,
    UMBRAL_REVISION,
    TOLERANCIA_CORTE_MIN,
    MOTIVOS,
    CONDICIONES,
    E,
    crearBase,
    baseValida,
    nuevoPedido,
    proximoCodigo,
    procesarCarga,
    evaluar,
    reevaluar,
    setAhora,
    setOpcion,
    rechazar,
    responderCierre,
    decidirCondicion,
    responderTurno,
    vigente,
    alDia,
    sinCierre,
    sinCierreTurnos,
    colaTecnico,
    indicadores,
    exportarPedidosCSV,
    armarCSV,
    parsearCSV,
    separador,
    huellaTexto,
    corteEsperado,
    sumarMinutos,
    normFecha,
    normHora,
    normTs,
    fmt,
    fmtTurno,
    tsValido,
  };
  root.TurnoLab = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
