/*
 * TurnoLab · motor del MVP
 *
 * Implementa, sin servidor ni dependencias:
 *   - la carga diaria de la planilla de D-007 (fila FIN, huella, cuarentena por fila, reenvío);
 *   - las cinco reglas de confirmación de D-010 (R1 a R5), en orden, guardando la regla aplicada;
 *   - el orden de la cola de D-009 (conflictos primero, tope de 2 por día);
 *   - los turnos «sin cierre» de D-007-G;
 *   - la comprobación en cada carga de P-14 (PROPUESTA, pendiente de aprobación del equipo).
 *
 * Corre en el navegador (window.TurnoLab) y en Node (require('./motor.js')).
 * Las fechas son texto 'AAAA-MM-DD HH:MM', hora local de la institución: se comparan como texto.
 */
(function (root) {
  'use strict';

  const VERSION_REGLAS = 'reglas v1.1 (D-010 + P-14)';
  const FORMATO = 'C1v2';
  const ENCABEZADO = ['codigo', 'id_turno', 'fecha', 'hora', 'equipo', 'legajo', 'estado'];
  const OBLIGATORIOS = ['id_turno', 'fecha', 'hora', 'equipo']; // P-14: sin equipo, fecha u hora, la fila es inválida
  const LABS = { 'LAB-1': 'Laboratorio 1', 'LAB-2': 'Laboratorio 2', 'LAB-3': 'Laboratorio 3' };
  const TOPE_CONFLICTOS = 2; // D-009
  const UMBRAL_REVISION = 0.1; // D-010-G
  const E = {
    RECIBIDA: 'RECIBIDA',
    CONFIRMADA: 'CONFIRMADA',
    REVISION: 'EN_REVISIÓN',
    REALIZADO: 'REALIZADO',
    INTERRUMPIDO: 'INTERRUMPIDO',
    RECHAZADA: 'RECHAZADA',
  };
  const FINALES = [E.REALIZADO, E.INTERRUMPIDO, E.RECHAZADA];

  /* ---------------------------------------------------------------- tiempo */
  const RE_FECHA = /^\d{4}-\d{2}-\d{2}$/;
  const RE_HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

  function fechaValida(f) {
    if (!RE_FECHA.test(f || '')) return false;
    const [y, m, d] = f.split('-').map(Number);
    const t = new Date(Date.UTC(y, m - 1, d));
    return t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
  }
  function tsValido(ts) {
    const [f, h] = String(ts || '').split(' ');
    return fechaValida(f) && RE_HORA.test(h || '');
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
  /** RFC 4180 simplificado. Acepta coma o punto y coma (las planillas en español suelen exportar con «;»). */
  function parsearCSV(texto) {
    const t = String(texto || '').replace(/^﻿/, '');
    const primera = t.split(/\r?\n/, 1)[0] || '';
    const sep = primera.includes(';') && !primera.includes(',') ? ';' : ',';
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
    return filas.filter((f) => !(f.length === 1 && f[0].trim() === ''));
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
  function crearBase(ahora) {
    if (!tsValido(ahora)) throw new Error('Hora inicial inválida: ' + ahora);
    return { ahora, pedidos: [], cargas: [], avisos: [], secuencia: 600, caidas: 0, claves: {} };
  }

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

  function proximoCodigo(db) {
    let n = db.secuencia + 1;
    while (db.pedidos.some((p) => p.id === 'R-' + String(n).padStart(4, '0'))) n++;
    return 'R-' + String(n).padStart(4, '0');
  }

  /* --------------------------------------------------------------- pedidos */
  /**
   * Alta de un pedido de reposición (contrato C2). Idempotente: si el código ya existe,
   * devuelve el pedido original y no crea otro (D-002-D, reenvío tras un corte de red).
   */
  function nuevoPedido(db, datos) {
    const id = (datos.id || proximoCodigo(db)).trim().toUpperCase();
    const existente = db.pedidos.find((p) => p.id === id);
    if (existente) return { pedido: existente, reenvio: true };
    const legajo = String(datos.legajo || '').trim().toUpperCase();
    if (!legajo) throw new Error('Falta el legajo.');
    if (!LABS[datos.lab]) throw new Error('Laboratorio desconocido.');
    if (!fechaValida(datos.fecha) || !RE_HORA.test(datos.hora || '')) throw new Error('Indicá la fecha y la hora del turno que se cortó.');
    const n = Number(id.slice(2));
    if (n > db.secuencia) db.secuencia = n;
    const p = {
      id,
      legajo,
      lab: datos.lab,
      turno_original: { fecha: datos.fecha, hora: datos.hora },
      motivo: String(datos.motivo || '').trim().slice(0, 140),
      origen: datos.origen || null,
      creado: db.ahora,
      estado: E.RECIBIDA,
      regla: '—',
      mensaje: 'Recibimos tu pedido. Todavía no es un turno: te avisamos cuando figure en la planilla del laboratorio.',
      prioridad: false,
      huella: null,
      clave: null,
      respuesta: null,
      historial: [],
    };
    p.historial.push({ t: db.ahora, estado: E.RECIBIDA, regla: '—', version: VERSION_REGLAS, corte: null, mensaje: p.mensaje });
    db.pedidos.push(p);
    // F6: aviso al técnico sin datos personales
    avisar(db, `Técnico · ${LABS[p.lab]}`, `Pedido pendiente ${p.id}`, `Hay un pedido de reposición nuevo (${p.id}). Asignalo en la planilla copiando el código en la columna «codigo».`);
    reevaluar(db);
    return { pedido: p, reenvio: false };
  }

  /* ---------------------------------------------------------------- reglas */
  /** D-010: cinco reglas en orden; gana la primera que se cumple. Un dato faltante espera o deriva, nunca rechaza. */
  function evaluar(p, carga, ahora) {
    const esperado = corteEsperado(ahora);
    // R1 · ¿hay planilla del día, aceptada?
    if (!carga || carga.corte < esperado) {
      return {
        estado: E.RECIBIDA,
        regla: 'R1',
        mensaje: carga
          ? `Recibimos tu pedido. La planilla del laboratorio es del ${fmt(carga.corte)}; te confirmamos cuando se actualice.`
          : 'Recibimos tu pedido. El laboratorio todavía no cargó su planilla; te confirmamos cuando llegue.',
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
      return {
        estado: E.RECIBIDA,
        regla: 'R2',
        mensaje: `El técnico todavía no asignó tu turno (planilla del ${fmt(carga.corte)}).`,
      };
    }
    // R3 · ¿coincide el legajo, y no falta?
    if (!fila.legajo || fila.legajo.toUpperCase() !== p.legajo) {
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
    // R4 · ¿otro legajo ocupa el mismo equipo y horario?
    const ocupa = carga.filas.find(
      (f) => f !== fila && f.equipo === fila.equipo && f.fecha === fila.fecha && f.hora === fila.hora && f.legajo.toUpperCase() !== p.legajo,
    );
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
      huella: { equipo: fila.equipo, fecha: fila.fecha, hora: fila.hora, legajo: fila.legajo.toUpperCase(), corte: carga.corte },
      mensaje: `Tu reposición figura asignada en la planilla del ${fmt(carga.corte)}: ${fmtTurno(fila.fecha, fila.hora)} en ${fila.equipo}.`,
    };
  }

  function aplicar(db, p, r, carga) {
    p.mensaje = r.mensaje;
    p.detalle = r.detalle || null;
    if (r.prioridad) p.prioridad = true;
    if (r.huella) p.huella = { ...r.huella, carga: carga.id };
    if (p.estado === r.estado && p.regla === r.regla) return;
    p.estado = r.estado;
    p.regla = r.regla;
    p.historial.push({ t: db.ahora, estado: r.estado, regla: r.regla, version: VERSION_REGLAS, corte: carga ? carga.corte : null, mensaje: r.mensaje });
    if (r.estado === E.CONFIRMADA) avisar(db, p.legajo, `Tu reposición ${p.id} quedó asignada`, r.mensaje);
    if (r.estado === E.REVISION) {
      avisar(db, p.legajo, `Tu pedido ${p.id} está en revisión`, r.mensaje);
      avisar(db, `Técnico · ${LABS[p.lab]}`, `Revisar ${p.id}`, `El pedido ${p.id} quedó en revisión (${r.regla}).`);
    }
    if (r.estado === E.REALIZADO) avisar(db, p.legajo, `Práctica ${p.id} realizada`, r.mensaje);
  }

  /** P-14 (propuesta): cada carga compara lo confirmado con la planilla nueva. 0 minutos del técnico. */
  function comprobar(db, p, carga) {
    const r = evaluar(p, carga, db.ahora);
    if (r.regla === 'R1') return; // la planilla nueva todavía no es la del día: la confirmación sigue en pie
    const h = p.huella;
    if (r.estado === E.CONFIRMADA) {
      const cambios = ['equipo', 'fecha', 'hora'].filter((k) => r.huella[k] !== h[k]);
      p.huella = { ...r.huella, carga: carga.id };
      p.mensaje = r.mensaje;
      if (cambios.length) {
        const texto = `Cambió tu turno: ahora es el ${fmtTurno(r.huella.fecha, r.huella.hora)} en ${r.huella.equipo} (antes: ${fmtTurno(h.fecha, h.hora)} en ${h.equipo}). Dato de la planilla del ${fmt(carga.corte)}.`;
        p.mensaje = texto;
        p.historial.push({ t: db.ahora, estado: E.CONFIRMADA, regla: 'P-14', version: VERSION_REGLAS, corte: carga.corte, mensaje: texto });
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

  /** Vuelve a aplicar las reglas cuando cambia la planilla vigente o la hora del corte esperado. */
  function reevaluar(db) {
    const esperado = corteEsperado(db.ahora);
    for (const p of db.pedidos) {
      if (FINALES.includes(p.estado)) continue;
      const carga = vigente(db, p.lab);
      const clave = (carga ? carga.id : '-') + '|' + esperado;
      if (p.clave === clave) continue;
      p.clave = clave;
      if (p.estado === E.CONFIRMADA) {
        if (carga && carga.id !== p.huella.carga) comprobar(db, p, carga);
        continue;
      }
      const r = evaluar(p, carga, db.ahora);
      // Lo que está en revisión lo resuelve el técnico: solo sale si la planilla ya lo respalda.
      if (p.estado === E.REVISION && r.estado === E.RECIBIDA) continue;
      aplicar(db, p, r, carga);
    }
    // Turnos vencidos sin «realizado»: se le pregunta al estudiante (D-007-G)
    for (const p of sinCierre(db)) {
      avisar(
        db,
        p.legajo,
        `¿Terminaste la práctica ${p.id}?`,
        `Tu turno del ${fmtTurno(p.huella.fecha, p.huella.hora)} no figura como realizado. Contanos si la terminaste o si se cortó.`,
        'cierre|' + p.id,
      );
    }
    // Planilla que falta: al técnico una hora después del corte; a la jefatura a las 07:30 (D-007-F)
    for (const lab of Object.keys(LABS)) {
      const v = vigente(db, lab);
      if (v && v.corte >= esperado) continue;
      if (db.ahora >= sumarMinutos(esperado, 60)) {
        avisar(db, `Técnico · ${LABS[lab]}`, 'Falta la planilla de hoy', `No llegó la planilla del ${fmt(esperado)}. Los pedidos nuevos siguen en RECIBIDA hasta que llegue.`, `falta|${lab}|${esperado}|t`);
      }
      if (db.ahora >= sumarMinutos(esperado, 810)) {
        avisar(db, 'Jefatura', `Reclamar la planilla del ${LABS[lab]}`, `El ${LABS[lab]} no cargó la planilla del ${fmt(esperado)}.`, `falta|${lab}|${esperado}|j`);
      }
    }
  }

  /* ----------------------------------------------------------------- carga */
  /**
   * Procesa el CSV diario de un laboratorio (contrato C1 v2). El laboratorio sale de la sesión del técnico,
   * no del archivo. Devuelve el acuse; si el archivo ya llegó, devuelve el acuse original (reenvío).
   */
  function procesarCarga(db, lab, texto) {
    if (!LABS[lab]) throw new Error('Laboratorio desconocido.');
    const huella = huellaTexto(texto);
    const previa = db.cargas.find((c) => c.lab === lab && c.huella === huella);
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
    if (enc.join(',') !== ENCABEZADO.join(',')) return rechazo(`Las columnas no son las del formato ${FORMATO}: «${ENCABEZADO.join(', ')}».`);
    const fin = filas[filas.length - 1].map((s) => (s || '').trim());
    if (fin[0].toUpperCase() !== 'FIN') return rechazo('Falta la fila FIN: el archivo llegó cortado. Rige la planilla anterior.');
    const [, version, corte, cantidad] = fin;
    if (version !== FORMATO) return rechazo(`La fila FIN declara el formato «${version || '—'}» y se espera ${FORMATO}.`);
    if (!tsValido(corte)) return rechazo('La fila FIN no trae un corte válido (AAAA-MM-DD HH:MM).');
    if (corte > db.ahora) return rechazo(`El corte ${fmt(corte)} es posterior a la hora actual.`);
    const datos = filas.slice(1, -1);
    if (String(datos.length) !== String(cantidad)) return rechazo(`La fila FIN dice ${cantidad} filas y llegaron ${datos.length}: el archivo llegó incompleto. Rige la planilla anterior.`);
    if (datos.some((f) => f.length !== ENCABEZADO.length)) return rechazo('Hay filas con más o menos columnas que el encabezado.');
    const v = vigente(db, lab);
    if (v && corte < v.corte) return rechazo(`El corte ${fmt(corte)} es anterior al vigente (${fmt(v.corte)}).`);

    const ok = [];
    const cuarentena = [];
    let repetidas = 0;
    const porTurno = new Map();
    datos.forEach((f, i) => {
      const r = Object.fromEntries(ENCABEZADO.map((k, j) => [k, (f[j] || '').trim()]));
      r.estado = r.estado.toUpperCase();
      r.codigo = r.codigo.toUpperCase();
      r.linea = i + 2;
      const faltan = OBLIGATORIOS.filter((k) => !r[k]);
      let motivo = null;
      if (faltan.length) motivo = 'Falta ' + faltan.join(', ');
      else if (!fechaValida(r.fecha)) motivo = 'Fecha inválida (AAAA-MM-DD)';
      else if (!RE_HORA.test(r.hora)) motivo = 'Hora inválida (HH:MM)';
      else if (!['ASIGNADO', 'REALIZADO'].includes(r.estado)) motivo = 'Estado desconocido (ASIGNADO o REALIZADO)';
      else if (r.codigo && !/^R-\d{4}$/.test(r.codigo)) motivo = 'Código con formato inválido (R-0000)';
      if (motivo) {
        cuarentena.push({ ...r, motivo });
        return;
      }
      const firma = ENCABEZADO.map((k) => r[k]).join('|');
      const prev = porTurno.get(r.id_turno);
      if (prev) {
        if (prev.firma === firma) repetidas++; // fila repetida: no se cuenta dos veces
        else {
          prev.choque = true;
          cuarentena.push({ ...r, motivo: `El turno ${r.id_turno} aparece dos veces con datos distintos` });
        }
        return;
      }
      porTurno.set(r.id_turno, { firma, r });
      ok.push(r);
    });
    // Un turno con dos versiones distintas, o un código en dos turnos: ninguna fila se usa
    const porCodigo = {};
    ok.forEach((r) => r.codigo && (porCodigo[r.codigo] = (porCodigo[r.codigo] || 0) + 1));
    const filasOk = [];
    for (const r of ok) {
      if (porTurno.get(r.id_turno).choque) cuarentena.push({ ...r, motivo: `El turno ${r.id_turno} aparece dos veces con datos distintos` });
      else if (r.codigo && porCodigo[r.codigo] > 1) cuarentena.push({ ...r, motivo: `El código ${r.codigo} figura en más de un turno` });
      else filasOk.push(r);
    }
    cuarentena.sort((a, b) => a.linea - b.linea);

    const nVersion = db.cargas.filter((c) => c.lab === lab && c.estado === 'ACEPTADA' && c.corte === corte).length + 1;
    const carga = { ...base, estado: 'ACEPTADA', motivo: null, corte, version: nVersion, filas: filasOk, cuarentena, repetidas, total: datos.length };
    db.cargas.push(carga);
    if (cuarentena.length) {
      avisar(db, `Técnico · ${LABS[lab]}`, `${cuarentena.length} fila(s) en cuarentena`, `Corregilas en la planilla: entran en la carga siguiente. ${cuarentena.map((q) => `Línea ${q.linea}: ${q.motivo}`).join(' · ')}`);
    }
    reevaluar(db);
    return carga;
  }

  /* --------------------------------------------------------------- acciones */
  function setAhora(db, ts) {
    if (!tsValido(ts)) throw new Error('Hora inválida.');
    if (ts < db.ahora) throw new Error('El reloj de la demostración solo avanza.');
    db.ahora = ts;
    reevaluar(db);
  }

  /** El técnico rechaza con motivo. RECHAZADA nunca es automática (D-010). */
  function rechazar(db, id, motivo) {
    const p = db.pedidos.find((x) => x.id === id);
    if (!p) throw new Error('No existe el pedido ' + id);
    if (!String(motivo || '').trim()) throw new Error('El rechazo necesita un motivo.');
    const m = `El técnico rechazó el pedido: ${motivo.trim()}`;
    p.estado = E.RECHAZADA;
    p.regla = 'Técnico';
    p.mensaje = m;
    p.historial.push({ t: db.ahora, estado: E.RECHAZADA, regla: 'Técnico', version: VERSION_REGLAS, corte: null, mensaje: m });
    avisar(db, p.legajo, `Tu pedido ${p.id} fue rechazado`, m);
    return p;
  }

  /** Respuesta del estudiante a «¿terminaste la práctica?». Un corte confirmado abre un pedido nuevo (segundo corte, H08-E). */
  function responderCierre(db, id, respuesta) {
    const p = db.pedidos.find((x) => x.id === id);
    if (!p || p.estado !== E.CONFIRMADA) throw new Error('El pedido no está esperando cierre.');
    if (respuesta === 'realizada') {
      p.respuesta = 'realizada';
      p.historial.push({ t: db.ahora, estado: E.CONFIRMADA, regla: 'Estudiante', version: VERSION_REGLAS, corte: null, mensaje: 'El estudiante dice que terminó la práctica. Falta que el técnico la marque REALIZADO en la planilla.' });
      return { pedido: p };
    }
    if (respuesta !== 'corte') throw new Error('Respuesta desconocida.');
    p.respuesta = 'corte';
    p.estado = E.INTERRUMPIDO;
    p.regla = 'Estudiante';
    p.mensaje = 'Se cortó: abrimos un pedido nuevo para reponerla.';
    p.historial.push({ t: db.ahora, estado: E.INTERRUMPIDO, regla: 'Estudiante', version: VERSION_REGLAS, corte: null, mensaje: 'El estudiante confirmó que la práctica se cortó.' });
    const nuevo = nuevoPedido(db, { legajo: p.legajo, lab: p.lab, fecha: p.huella.fecha, hora: p.huella.hora, motivo: `Segundo corte (viene de ${p.id})`, origen: p.id });
    return { pedido: p, nuevo: nuevo.pedido };
  }

  /* ---------------------------------------------------------------- vistas */
  function sinCierre(db) {
    return db.pedidos.filter((p) => {
      if (p.estado !== E.CONFIRMADA || !p.huella) return false;
      const v = vigente(db, p.lab);
      return v && `${p.huella.fecha} ${p.huella.hora}` < v.corte;
    });
  }

  /** D-009: conflictos y confirmaciones caídas primero, hasta 2 por día; lo que excede el tope va a la jefatura. */
  function colaTecnico(db, lab) {
    const ps = db.pedidos.filter((p) => p.lab === lab);
    const revision = ps
      .filter((p) => p.estado === E.REVISION)
      .sort((a, b) => Number(b.prioridad) - Number(a.prioridad) || (a.creado < b.creado ? -1 : a.creado > b.creado ? 1 : 0));
    let n = 0;
    const cola = revision.map((p) => ({ pedido: p, turno: p.prioridad ? (++n <= TOPE_CONFLICTOS ? 'Primero hoy' : 'Excede el tope: decide la jefatura') : 'Por orden de llegada' }));
    const porAsignar = ps.filter((p) => p.estado === E.RECIBIDA && p.regla === 'R2').sort((a, b) => (a.creado < b.creado ? -1 : 1));
    const cierre = sinCierre(db).filter((p) => p.lab === lab);
    const v = vigente(db, lab);
    return { cola, porAsignar, sinCierre: cierre, cuarentena: v ? v.cuarentena : [], vigente: v };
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
      return {
        lab,
        nombre: LABS[lab],
        vigente: v,
        alDia: !!v && v.corte >= esperado,
        ultima,
        cuarentena: v ? v.cuarentena.length : 0,
        enCola: db.pedidos.filter((p) => p.lab === lab && p.estado === E.REVISION).length,
      };
    });
    const conflictos = db.pedidos.filter((p) => p.estado === E.REVISION && p.prioridad);
    return {
      total: db.pedidos.length,
      porEstado,
      revision: activos ? porEstado[E.REVISION] / activos : 0,
      umbralRevision: UMBRAL_REVISION,
      caidas: db.caidas,
      sinCierre: sinCierre(db).length,
      cortesConfirmados: porEstado[E.INTERRUMPIDO],
      conflictos: conflictos.length,
      excedeTope: Math.max(0, conflictos.length - TOPE_CONFLICTOS),
      esperado,
      labs,
    };
  }

  /** Exportación estándar: los pedidos con su estado y la regla que lo produjo (sin nombres ni documentos). */
  function exportarPedidosCSV(db) {
    const cols = ['id', 'legajo', 'laboratorio', 'turno_cortado', 'estado', 'regla', 'turno_asignado', 'equipo', 'corte_planilla', 'creado', 'origen'];
    const q = (s) => (/[",;\n]/.test(String(s)) ? `"${String(s).replace(/"/g, '""')}"` : String(s));
    const filas = db.pedidos.map((p) =>
      [p.id, p.legajo, LABS[p.lab], `${p.turno_original.fecha} ${p.turno_original.hora}`, p.estado, p.regla, p.huella ? `${p.huella.fecha} ${p.huella.hora}` : '', p.huella ? p.huella.equipo : '', p.huella ? p.huella.corte : '', p.creado, p.origen || '']
        .map(q)
        .join(','),
    );
    return [cols.join(','), ...filas].join('\n');
  }

  /** Arma un CSV en formato C1 v2 con su fila FIN (lo que en la planilla hace una fórmula, S-22). */
  function armarCSV(corte, filas) {
    return [ENCABEZADO.join(','), ...filas, `FIN,${FORMATO},${corte},${filas.length}`].join('\n');
  }

  const api = {
    VERSION_REGLAS,
    FORMATO,
    ENCABEZADO,
    LABS,
    TOPE_CONFLICTOS,
    UMBRAL_REVISION,
    E,
    crearBase,
    nuevoPedido,
    proximoCodigo,
    procesarCarga,
    evaluar,
    reevaluar,
    setAhora,
    rechazar,
    responderCierre,
    vigente,
    sinCierre,
    colaTecnico,
    indicadores,
    exportarPedidosCSV,
    armarCSV,
    parsearCSV,
    huellaTexto,
    corteEsperado,
    sumarMinutos,
    fmt,
    fmtTurno,
    tsValido,
  };
  root.TurnoLab = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
