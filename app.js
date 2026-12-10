/* TurnoLab · interfaz del MVP. Tres puestos (estudiante, técnico, jefatura) y la bandeja de avisos simulada. */
(function () {
  'use strict';
  const TL = window.TurnoLab;
  const Ej = window.Ejemplos;
  const CLAVE = 'turnolab-mvp-v2';
  const TABS = ['estudiante', 'tecnico', 'jefatura', 'avisos'];

  /* ------------------------------------------------------------- estado */
  function leerJSON(clave) {
    try {
      return JSON.parse(localStorage.getItem(clave) || 'null');
    } catch (e) {
      return null;
    }
  }
  function cargar() {
    const db = leerJSON(CLAVE);
    return TL.baseValida(db) ? db : Ej.escenario();
  }
  let db = cargar();
  const guardado = leerJSON(CLAVE + '-ui') || {};
  const ui = {
    tab: TABS.includes(guardado.tab) ? guardado.tab : 'estudiante',
    legajo: typeof guardado.legajo === 'string' ? guardado.legajo : null,
    lab: TL.LABS[guardado.lab] ? guardado.lab : 'LAB-1',
    filtro: ['todos', 'estudiantes', 'tecnicos', 'jefatura'].includes(guardado.filtro) ? guardado.filtro : 'todos',
    acuse: null,
    envio: null,
    borrador: null,
    abiertos: {},
    rechazando: null,
    texto: '',
    prueba: null,
  };
  let avisoGuardado = false;
  function guardar() {
    try {
      localStorage.setItem(CLAVE, JSON.stringify(db));
      const { tab, legajo, lab, filtro } = ui;
      localStorage.setItem(CLAVE + '-ui', JSON.stringify({ tab, legajo, lab, filtro }));
    } catch (e) {
      if (!avisoGuardado) toast('No se pudo guardar en este navegador: la demo funciona, pero se pierde al recargar.', 'error');
      avisoGuardado = true;
    }
  }

  /* ------------------------------------------------------------ helpers */
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const TONO = { RECIBIDA: 'ambar', CONFIRMADA: 'verde', 'EN_REVISIÓN': 'violeta', REALIZADO: 'verde', RECHAZADA: 'rojo', ACEPTADA: 'verde', RECHAZADO: 'rojo' };
  const NOMBRE = { RECIBIDA: 'Recibida', CONFIRMADA: 'Confirmada', 'EN_REVISIÓN': 'En revisión', REALIZADO: 'Realizada', RECHAZADA: 'Rechazada' };
  const chip = (e, texto) => `<span class="chip ${TONO[e] || ''}">${esc(texto || NOMBRE[e] || e)}</span>`;
  const REGLA = {
    R1: 'Esperando la planilla',
    R2: 'Todavía no asignado',
    R3: 'El legajo no coincide',
    R4: 'Turno ocupado por otro',
    R5: 'La planilla lo respalda',
    'P-14': 'Comprobación de cada carga (propuesta)',
    'Segundo corte': 'Segundo corte',
    Jefatura: 'Decisión de la jefatura',
    Técnico: 'Decisión del técnico',
    Estudiante: 'Respuesta del estudiante',
    '—': 'Pedido recibido',
  };
  const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
  function fmtLargo(ts) {
    const [f, h] = ts.split(' ');
    const [y, m, d] = f.split('-').map(Number);
    return `${DIAS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${TL.fmt(f)} · ${h}`;
  }
  let toastT;
  function toast(msg, tipo) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast visible ' + (tipo || '');
    clearTimeout(toastT);
    toastT = setTimeout(() => (t.className = 'toast'), 4200);
  }
  function descargar(nombre, contenido, tipo) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([contenido], { type: tipo }));
    a.download = nombre;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function hacer(fn) {
    try {
      const r = fn();
      guardar();
      render();
      return r;
    } catch (e) {
      toast(e.message, 'error');
      return null;
    }
  }
  const tabla = (html) => `<div class="tabla-scroll"><table class="tabla">${html}</table></div>`;

  /* ----------------------------------------------------------- cabecera */
  function renderCabecera() {
    const n = db.avisos.length;
    const tabs = [
      ['estudiante', 'Estudiante'],
      ['tecnico', 'Técnico'],
      ['jefatura', 'Jefatura'],
      ['avisos', `Avisos <b>${n}</b>`],
    ];
    $('#pestanas').innerHTML = tabs.map(([k, t]) => `<button class="${ui.tab === k ? 'activa' : ''}" data-tab="${k}" aria-pressed="${ui.tab === k}">${t}</button>`).join('');
    const [f, h] = db.ahora.split(' ');
    const manana = TL.sumarMinutos(f + ' 00:00', 1440).slice(0, 10);
    const saltos = [
      ['+1 h', TL.sumarMinutos(db.ahora, 60)],
      [h < '18:30' ? 'Hoy 18:30' : 'Mañana 18:30', (h < '18:30' ? f : manana) + ' 18:30'],
      ['Mañana 08:00', manana + ' 08:00'],
    ];
    $('#reloj').innerHTML = `
      <div class="ahora"><small>Hora de la demostración</small><b>${fmtLargo(db.ahora)}</b></div>
      ${saltos.map(([t, ts]) => `<button class="mini" data-reloj="${esc(ts)}">${t}</button>`).join('')}
      <button class="mini fantasma" data-accion="reiniciar" title="Vuelve al escenario del 10/12 a las 19:00">Reiniciar demo</button>`;
  }

  /* ---------------------------------------------------------- estudiante */
  function renderEstudiante() {
    if (!ui.legajo) {
      return `
      <section class="centro">
        <div class="tarjeta ingreso">
          <p class="kicker">Portal del estudiante</p>
          <h1>Pedí la reposición de un turno que se cortó.</h1>
          <form data-form="ingreso" class="fila">
            <input name="legajo" placeholder="Tu legajo, por ejemplo L-1001" autocomplete="off" required aria-label="Legajo" />
            <button class="primario">Entrar</button>
          </form>
          <p class="nota">En el producto se entra con un enlace de un solo uso que llega al correo institucional, sin contraseñas. Para la demostración:</p>
          <div class="chips">${Ej.LEGAJOS_DEMO.map((l) => `<button class="chip-btn" data-legajo="${esc(l)}">${esc(l)}</button>`).join('')}</div>
        </div>
      </section>`;
    }
    if (!ui.borrador || db.pedidos.some((p) => p.id === ui.borrador)) ui.borrador = TL.proximoCodigo(db);
    const mios = db.pedidos.filter((p) => p.legajo === ui.legajo).slice().reverse();
    const pendientes = new Set(TL.sinCierre(db).map((p) => p.id));
    const turnos = TL.sinCierreTurnos(db).filter((t) => t.legajo === ui.legajo);
    const hoy = db.ahora.slice(0, 10);
    return `
    <section class="dos">
      <div>
        <div class="tarjeta">
          <div class="cabeza"><p class="kicker">Legajo ${esc(ui.legajo)}</p><button class="mini fantasma" data-accion="salir">Salir</button></div>
          <h2>Pedir una reposición</h2>
          <form data-form="pedido" class="formulario">
            <label>Laboratorio<select name="lab">${Object.entries(TL.LABS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
            <div class="fila">
              <label>Día del turno que se cortó<input type="date" name="fecha" max="${hoy}" value="${TL.sumarMinutos(hoy + ' 00:00', -1440).slice(0, 10)}" required /></label>
              <label>Hora<input type="time" name="hora" value="10:00" required /></label>
            </div>
            <label>Qué pasó<select name="motivo">${TL.MOTIVOS.map((m) => `<option${m === 'Sin indicar' ? ' selected' : ''}>${esc(m)}</option>`).join('')}</select></label>
            <button class="primario">Enviar pedido</button>
            <p class="nota">Tu código va a ser <b class="mono">${esc(ui.borrador)}</b>. Si se corta la red y lo enviás de nuevo, no se duplica.</p>
          </form>
          <div role="status" aria-live="polite">${
            ui.envio
              ? `<div class="acuse ${ui.envio.reenvio ? 'reenvio' : ''}">
                  <small>${ui.envio.reenvio ? 'Ya lo teníamos: no se duplicó' : 'Pedido recibido'}</small>
                  <b class="mono grande">${esc(ui.envio.id)}</b>
                  <p>Todavía no es un turno. El técnico copia este código en la planilla cuando te asigna uno, y te avisamos.</p>
                </div>
                <p class="demo-nota"><span>Demostración</span><button class="mini" data-accion="reenviar">Enviar el mismo pedido otra vez</button> simula que se cortó la red antes del acuse.</p>`
              : ''
          }</div>
        </div>
      </div>
      <div>
        ${
          turnos.length
            ? `<h2 class="seccion">Turnos sin cierre <span>${turnos.length}</span></h2>${turnos.map(tarjetaTurno).join('')}`
            : ''
        }
        <h2 class="seccion">Mis pedidos <span>${mios.length}</span></h2>
        ${mios.length ? mios.map((p) => tarjetaPedido(p, pendientes.has(p.id))).join('') : '<p class="vacio">Todavía no hiciste pedidos.</p>'}
      </div>
    </section>`;
  }

  function tarjetaTurno(t) {
    const respuesta =
      t.respuesta === 'corte'
        ? '<p class="meta">Confirmaste que se cortó: abrimos un pedido de reposición.</p>'
        : t.respuesta === 'realizada'
          ? '<p class="meta">Respondiste que la terminaste: falta que el técnico la registre.</p>'
          : `<div class="fila"><button class="mini" data-turno="realizada" data-lab="${esc(t.lab)}" data-id="${esc(t.id_turno)}">Sí, la terminé</button><button class="mini rojo" data-turno="corte" data-lab="${esc(t.lab)}" data-id="${esc(t.id_turno)}">No, se cortó</button></div>`;
    return `<article class="pedido alerta">
      <div class="cabeza"><b>Tu turno del ${esc(TL.fmtTurno(t.fecha, t.hora))}</b>${chip('RECIBIDA', 'Sin cierre')}</div>
      <p class="mensaje">¿Terminaste la práctica? La planilla del ${esc(TL.LABS[t.lab])} todavía no la marca como realizada.</p>
      <p class="meta">${esc(t.equipo)} · ${esc(TL.LABS[t.lab])}</p>${respuesta}</article>`;
  }

  function tarjetaPedido(p, sinCierre) {
    const abierto = ui.abiertos[p.id];
    const id = esc(p.id);
    return `
    <article class="pedido ${sinCierre && !p.respuesta ? 'alerta' : ''}">
      <div class="cabeza"><b class="mono">${id}</b>${chip(p.estado)}</div>
      <p class="mensaje">${esc(p.mensaje)}</p>
      <p class="meta">${esc(TL.LABS[p.lab])} · turno cortado el ${esc(TL.fmtTurno(p.turno_original.fecha, p.turno_original.hora))} · ${esc(p.motivo)}${p.origen ? ` · viene del turno ${esc(p.origen)}` : ''}</p>
      ${
        sinCierre && !p.respuesta
          ? `<div class="pregunta"><b>¿Terminaste la práctica del ${esc(TL.fmtTurno(p.huella.fecha, p.huella.hora))}?</b> La planilla todavía no la marca como realizada.
              <div class="fila"><button class="mini" data-cierre="realizada" data-id="${id}">Sí, la terminé</button><button class="mini rojo" data-cierre="corte" data-id="${id}">No, se cortó</button></div></div>`
          : ''
      }
      ${p.respuesta === 'realizada' && p.estado === 'CONFIRMADA' ? '<p class="meta">Respondiste que la terminaste: falta que el técnico la registre.</p>' : ''}
      <button class="enlace" data-abrir="${id}" aria-expanded="${!!abierto}">${abierto ? 'Ocultar' : 'Ver'} el recorrido</button>
      ${
        abierto
          ? `<ol class="historial">${p.historial
              .map((h) => `<li><span>${esc(fmtLargo(h.t))}</span>${chip(h.estado)}<em>${esc(REGLA[h.regla] || h.regla)}</em><p>${esc(h.mensaje)}</p></li>`)
              .join('')}</ol>`
          : ''
      }
    </article>`;
  }

  /* ------------------------------------------------------------- técnico */
  function renderTecnico() {
    const c = TL.colaTecnico(db, ui.lab);
    const planillas = Ej.PLANILLAS.filter((x) => x.lab === ui.lab);
    const cargas = db.cargas.filter((x) => x.lab === ui.lab).slice().reverse();
    const esperado = TL.corteEsperado(db.ahora);
    const sinCierreN = c.sinCierre.length + c.sinCierreTurnos.length;
    return `
    <section class="sesion">
      <p class="kicker">Sesión del técnico</p>
      <div class="segmentos">${Object.entries(TL.LABS).map(([k, v]) => `<button class="${ui.lab === k ? 'activa' : ''}" data-lab="${k}" aria-pressed="${ui.lab === k}">${v}</button>`).join('')}</div>
      <p class="nota">El laboratorio sale de la sesión, no del archivo. Planilla vigente: <b>${c.vigente ? TL.fmt(c.vigente.corte) : 'ninguna'}</b>${
        c.alDia ? ' · al día' : ` · <span class="rojo">falta la del ${TL.fmt(esperado)}</span>`
      }</p>
    </section>
    <section class="dos">
      <div>
        <div class="tarjeta">
          <h2>Cargar la planilla del día</h2>
          <p class="nota">Exportación CSV (con «,» o «;») con las columnas <span class="mono">${TL.ENCABEZADO.join(', ')}</span> y, al final, la fila <span class="mono">FIN</span> que calcula la planilla: formato, corte y cantidad de filas.</p>
          <form data-form="carga" class="formulario">
            <textarea name="texto" rows="9" spellcheck="false" aria-label="Contenido del CSV" placeholder="Pegá aquí la exportación o elegí un archivo">${esc(ui.texto)}</textarea>
            <div class="fila">
              <label class="archivo">Elegir archivo<input type="file" accept=".csv,text/csv,text/plain" data-archivo /></label>
              <button type="button" class="mini" data-accion="fin" title="Agrega la fila FIN con el corte esperado, como haría la fórmula de la planilla">Agregar fila FIN</button>
              <button class="primario">Procesar</button>
            </div>
          </form>
          <div role="status" aria-live="polite">${ui.acuse ? acuse(ui.acuse) : ''}</div>
          ${
            planillas.length
              ? `<h3>Planillas de ejemplo</h3><ul class="ejemplos">${planillas
                  .map((x) => `<li><div><b>${esc(x.titulo)}</b><p>${esc(x.detalle)}</p></div><button class="mini" data-ejemplo="${esc(x.id)}">Usar</button></li>`)
                  .join('')}</ul>`
              : ''
          }
        </div>
        <h2 class="seccion">Cargas <span>${cargas.length}</span></h2>
        ${tabla(`<thead><tr><th>Recibida</th><th>Corte</th><th>Resultado</th><th>Filas</th><th>Huella</th></tr></thead><tbody>
        ${
          cargas
            .map(
              (x) => `<tr><td>${esc(TL.fmt(x.recibido))}</td><td>${x.corte ? esc(TL.fmt(x.corte)) + (x.version > 1 ? ` · v${x.version}` : '') : '—'}</td><td>${chip(x.estado === 'ACEPTADA' ? 'ACEPTADA' : 'RECHAZADO', x.estado === 'ACEPTADA' ? 'Aceptada' : 'Rechazada')}${
                x.motivo ? `<small class="bloque">${esc(x.motivo)}</small>` : ''
              }</td><td>${x.estado === 'ACEPTADA' ? `${x.filas.length} + ${x.cuarentena.length} + ${x.repetidas}` : '—'}</td><td class="mono">${esc(x.huella)}</td></tr>`,
            )
            .join('') || '<tr><td colspan="5" class="vacio">Sin cargas.</td></tr>'
        }
        </tbody>`)}
        <p class="nota">Filas: válidas + en cuarentena + repetidas.</p>
      </div>
      <div>
        <h2 class="seccion">Para revisar <span>${c.cola.length}</span></h2>
        <p class="nota">Primero los conflictos, hasta ${TL.TOPE_CONFLICTOS} por día; lo que excede el tope lo decide la jefatura. Se resuelve corrigiendo la planilla: la carga siguiente lo confirma sola.</p>
        ${c.cola.length ? c.cola.map(({ pedido: p, turno }) => itemRevision(p, turno)).join('') : '<p class="vacio">Nada para revisar.</p>'}

        <h2 class="seccion">Por asignar en la planilla <span>${c.porAsignar.length}</span></h2>
        ${
          c.porAsignar.length
            ? c.porAsignar
                .map(
                  (p) => `<div class="item"><div class="cabeza"><b class="mono">${esc(p.id)}</b><span class="mono">${esc(p.legajo)}</span></div>
                  <p>Turno cortado el ${esc(TL.fmtTurno(p.turno_original.fecha, p.turno_original.hora))} · ${esc(p.motivo)}</p>
                  ${
                    p.detalle
                      ? `<p class="rojo">Su fila está en cuarentena: ${esc(p.detalle)}</p>`
                      : p.regla === 'P-14'
                        ? `<p class="rojo">${esc(p.mensaje)}</p>`
                        : `<p class="nota">Asignale un turno en la planilla y copiá el código en la columna «codigo».${p.regla === 'R1' ? ' Se confirma cuando llegue la planilla siguiente.' : ''}</p>`
                  }
                  ${botonRechazo(p)}</div>`,
                )
                .join('')
            : '<p class="vacio">No hay pedidos esperando turno.</p>'
        }

        <h2 class="seccion">Sin cierre <span>${sinCierreN}</span></h2>
        <p class="nota">Turnos de días anteriores que la planilla no marca como realizados. TurnoLab le pregunta al estudiante; vos no registrás nada nuevo.</p>
        ${
          sinCierreN
            ? c.sinCierre
                .map(
                  (p) => `<div class="item"><div class="cabeza"><b class="mono">${esc(p.id)}</b><span>${esc(TL.fmtTurno(p.huella.fecha, p.huella.hora))} · ${esc(p.huella.equipo)}</span><span class="etiqueta">Reposición</span></div>
                  <p>${p.respuesta === 'realizada' ? 'El estudiante dice que la terminó: marcala REALIZADO en la planilla.' : 'Esperando la respuesta del estudiante.'}</p></div>`,
                )
                .join('') +
              c.sinCierreTurnos
                .map(
                  (t) => `<div class="item"><div class="cabeza"><b class="mono">${esc(t.id_turno)}</b><span>${esc(TL.fmtTurno(t.fecha, t.hora))} · ${esc(t.equipo)}</span><span class="etiqueta">Turno común</span></div>
                  <p>${t.respuesta === 'realizada' ? 'El estudiante dice que la terminó: marcala REALIZADO en la planilla.' : t.respuesta === 'corte' ? 'El estudiante confirmó el corte: ya tiene un pedido de reposición.' : 'Esperando la respuesta del estudiante.'}</p></div>`,
                )
                .join('')
            : '<p class="vacio">Ninguno.</p>'
        }

        <h2 class="seccion">Cuarentena <span>${c.cuarentena.length}</span></h2>
        ${
          c.cuarentena.length
            ? tabla(
                `<thead><tr><th>Línea</th><th>Turno</th><th>Motivo</th></tr></thead><tbody>${c.cuarentena
                  .map((q) => `<tr><td>${q.linea}</td><td class="mono">${esc(q.id_turno || '—')} ${esc(q.codigo)}</td><td>${esc(q.motivo)}</td></tr>`)
                  .join('')}</tbody>`,
              ) + '<p class="nota">Corregilas en la planilla: entran en la carga siguiente.</p>'
            : '<p class="vacio">Sin filas en cuarentena.</p>'
        }
      </div>
    </section>`;
  }

  function itemRevision(p, turno) {
    return `<div class="item ${p.prioridad || p.segundoCorte ? 'prioridad' : ''}">
      <div class="cabeza"><b class="mono">${esc(p.id)}</b><span class="mono">${esc(p.legajo)}</span><span class="etiqueta">${esc(turno)}</span></div>
      <p><span class="regla">${esc(p.regla)}</span> ${esc(REGLA[p.regla] || '')} · ${esc(p.mensaje)}</p>
      ${botonRechazo(p)}</div>`;
  }

  function botonRechazo(p) {
    if (ui.rechazando === p.id) {
      return `<form data-form="rechazo" data-id="${esc(p.id)}" class="fila rechazo"><input name="motivo" placeholder="Motivo del rechazo (lo ve el estudiante)" required aria-label="Motivo del rechazo" /><button class="mini rojo">Rechazar</button><button type="button" class="mini fantasma" data-accion="cancelar">Cancelar</button></form>`;
    }
    return `<button class="enlace" data-rechazar="${esc(p.id)}">Rechazar con motivo…</button>`;
  }

  function acuse(a) {
    if (a.reenvio) return `<div class="acuse reenvio"><small>Reenvío</small><p>Este archivo ya se había aceptado el ${esc(TL.fmt(a.recibido))}. Se devuelve el acuse original y no se procesa otra vez.</p></div>`;
    if (a.estado !== 'ACEPTADA') return `<div class="acuse error"><small>Rechazada entera</small><p>${esc(a.motivo)}</p></div>`;
    const cuadra = a.filas.length + a.cuarentena.length + a.repetidas === a.total;
    return `<div class="acuse"><small>Aceptada · corte ${esc(TL.fmt(a.corte))}${a.version > 1 ? ` · versión ${a.version}` : ''}</small>
      <p><b>${a.filas.length}</b> válidas + <b>${a.cuarentena.length}</b> en cuarentena + <b>${a.repetidas}</b> repetidas = <b>${a.total}</b> recibidas ${cuadra ? '✓' : '✗'}</p></div>`;
  }

  /* ------------------------------------------------------------ jefatura */
  function renderJefatura() {
    const k = TL.indicadores(db);
    const pct = (x) => (x * 100).toLocaleString('es-AR', { maximumFractionDigits: 1 }) + ' %';
    const kpis = [
      ['Pedidos', k.total, `${k.porEstado.CONFIRMADA} confirmados · ${k.porEstado.RECIBIDA} en espera`, ''],
      ['En revisión', pct(k.revision), `umbral ${pct(k.umbralRevision)}`, k.revision > k.umbralRevision ? 'mal' : 'bien'],
      ['Confirmaciones que se cayeron', k.caidas, 'meta: 0', k.caidas ? 'mal' : 'bien'],
      ['Conflictos en cola', k.conflictos, k.excedeTope ? `${k.excedeTope} ${k.excedeTope === 1 ? 'excede' : 'exceden'} el tope: decide la jefatura` : `tope de ${TL.TOPE_CONFLICTOS} por día y técnico`, k.excedeTope ? 'mal' : ''],
      ['Sin cierre', k.sinCierre, 'turnos vencidos sin respuesta', k.sinCierre ? 'atencion' : ''],
      ['Cortes confirmados', k.cortesConfirmados, 'por el estudiante; abren una reposición', ''],
    ];
    const prueba = ui.prueba;
    const grupos = prueba ? [...new Set(prueba.map((r) => r.grupo))] : [];
    return `
    <section>
      <p class="kicker">Jefatura de laboratorios</p>
      <h1>Lo que pasa hoy, sin abrir la planilla.</h1>
      <div class="kpis">${kpis.map(([t, v, s, c]) => `<div class="kpi ${c}"><small>${esc(t)}</small><b>${esc(v)}</b><span>${esc(s)}</span></div>`).join('')}</div>
    </section>
    ${
      k.segundosCortes.length
        ? `<section><h2 class="seccion">Segundos cortes: elegí otra condición <span>${k.segundosCortes.length}</span></h2>
          <p class="nota">Si una reposición se vuelve a cortar, no se ofrece repetir lo mismo.</p>
          ${k.segundosCortes
            .map(
              (p) => `<div class="item prioridad"><div class="cabeza"><b class="mono">${esc(p.id)}</b><span>${esc(TL.LABS[p.lab])} · turno del ${esc(TL.fmtTurno(p.huella.fecha, p.huella.hora))}</span>${
                p.segundoCorte.condicion ? `<span class="etiqueta">Elegida: ${esc(p.segundoCorte.condicion.toLowerCase())}</span>` : ''
              }</div>
              ${
                p.segundoCorte.condicion
                  ? '<p class="nota">El técnico la asigna en la planilla; la carga siguiente la confirma.</p>'
                  : `<div class="fila">${TL.CONDICIONES.map((c) => `<button class="mini" data-condicion="${esc(c)}" data-id="${esc(p.id)}">${esc(c)}</button>`).join('')}</div>`
              }</div>`,
            )
            .join('')}</section>`
        : ''
    }
    <section class="dos">
      <div>
        <h2 class="seccion">Laboratorios</h2>
        ${tabla(`<thead><tr><th>Laboratorio</th><th>Planilla vigente</th><th>Estado</th><th>Cuarentena</th><th>En revisión</th></tr></thead><tbody>
        ${k.labs
          .map(
            (l) => `<tr><td>${esc(l.nombre)}</td><td>${l.vigente ? esc(TL.fmt(l.vigente.corte)) : '—'}</td><td>${
              l.alDia ? chip('CONFIRMADA', 'Al día') : chip('RECHAZADA', `Falta la del ${TL.fmt(k.esperado)}`)
            }${l.ultima && l.ultima.estado === 'RECHAZADA' ? `<small class="bloque">Último envío rechazado: ${esc(l.ultima.motivo)}</small>` : ''}</td><td>${l.cuarentena}</td><td>${l.enCola}</td></tr>`,
          )
          .join('')}
        </tbody>`)}
        <p class="nota">Si falta una planilla, los pedidos de ese laboratorio siguen en espera: nadie queda confirmado sobre un dato viejo.</p>

        <h2 class="seccion">Propuesta en evaluación</h2>
        <label class="interruptor"><input type="checkbox" data-opcion="p14" ${db.opciones.p14 !== false ? 'checked' : ''} /> <span><b>P-14 · fila completa y comprobación de cada carga.</b> Propuesta para responder la observación del docente; <b>el equipo todavía no la aprobó</b>. Exige equipo, fecha y hora, no confirma horarios que ya pasaron y vuelve a comparar lo confirmado en cada carga. Rige desde la carga siguiente.</span></label>

        <h2 class="seccion">Exportar</h2>
        <p class="nota">Los datos son de la institución y se llevan en formato estándar. Incluyen legajos (sin nombres ni documentos): no circularlos fuera de la institución.</p>
        <div class="fila"><button class="mini" data-accion="csv">Pedidos (CSV)</button><button class="mini" data-accion="json">Respaldo completo (JSON)</button></div>
      </div>
      <div>
        <h2 class="seccion">Prueba de mesa</h2>
        <p class="nota">Criterio de aceptación antes del piloto: los 7 casos de las reglas en el estado esperado y con la regla correcta guardada. Se suman los casos de la carga, la cola, el segundo corte y la propuesta P-14.</p>
        <button class="primario" data-accion="prueba">Correr la prueba</button>
        <div role="status" aria-live="polite">${
          prueba
            ? `<p class="resultado">${prueba.filter((r) => r.mesa && r.ok).length} de ${prueba.filter((r) => r.mesa).length} en las reglas · ${prueba.filter((r) => r.ok).length} de ${prueba.length} en total</p>
              ${grupos
                .map(
                  (g) => `<h3>${esc(window.PruebaDeMesa.GRUPOS[g] || g)}</h3><ul class="casos">${prueba
                    .filter((r) => r.grupo === g)
                    .map((r) => `<li class="${r.ok ? 'ok' : 'falla'}"><span aria-label="${r.ok ? 'bien' : 'falla'}">${r.ok ? '✓' : '✗'}</span><div><b>${esc(r.nombre)}</b><small>${esc(r.obtenido.join(' · '))}</small></div></li>`)
                    .join('')}</ul>`,
                )
                .join('')}`
            : ''
        }</div>
      </div>
    </section>`;
  }

  /* -------------------------------------------------------------- avisos */
  function renderAvisos() {
    const esTecnico = (a) => a.para.startsWith('Técnico');
    const filtros = { todos: () => true, estudiantes: (a) => !esTecnico(a) && a.para !== 'Jefatura', tecnicos: esTecnico, jefatura: (a) => a.para === 'Jefatura' };
    const lista = db.avisos.filter(filtros[ui.filtro] || filtros.todos).slice().reverse();
    return `
    <section>
      <p class="kicker">Bandeja simulada</p>
      <h1>Los correos que TurnoLab habría enviado.</h1>
      <div class="segmentos">${[
        ['todos', 'Todos'],
        ['estudiantes', 'Estudiantes'],
        ['tecnicos', 'Técnicos'],
        ['jefatura', 'Jefatura'],
      ]
        .map(([k, t]) => `<button class="${ui.filtro === k ? 'activa' : ''}" data-filtro="${k}" aria-pressed="${ui.filtro === k}">${t}</button>`)
        .join('')}</div>
      <ul class="bandeja">${
        lista.map((a) => `<li><span class="mono">${esc(TL.fmt(a.t))}</span><b>${esc(a.para)}</b><div><strong>${esc(a.asunto)}</strong><p>${esc(a.texto)}</p></div></li>`).join('') ||
        '<li class="vacio">Sin avisos.</li>'
      }</ul>
    </section>`;
  }

  /* -------------------------------------------------------------- render */
  function render() {
    renderCabecera();
    const vistas = { estudiante: renderEstudiante, tecnico: renderTecnico, jefatura: renderJefatura, avisos: renderAvisos };
    $('#vista').innerHTML = (vistas[ui.tab] || renderEstudiante)();
    $('#vista').dataset.tab = ui.tab;
  }

  /* ------------------------------------------------------------- eventos */
  document.addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    if (d.tab) {
      ui.tab = d.tab;
      guardar();
      render();
    } else if (d.reloj) {
      hacer(() => TL.setAhora(db, d.reloj));
    } else if (d.legajo) {
      ui.legajo = d.legajo;
      ui.envio = null;
      guardar();
      render();
    } else if (d.lab && !d.turno) {
      ui.lab = d.lab;
      ui.acuse = null;
      ui.texto = '';
      guardar();
      render();
    } else if (d.filtro) {
      ui.filtro = d.filtro;
      guardar();
      render();
    } else if (d.abrir) {
      ui.abiertos[d.abrir] = !ui.abiertos[d.abrir];
      render();
    } else if (d.rechazar) {
      ui.rechazando = d.rechazar;
      render();
      const input = document.querySelector('form[data-form=rechazo] input');
      if (input) input.focus();
    } else if (d.cierre) {
      hacer(() => {
        TL.responderCierre(db, d.id, d.cierre);
        toast(d.cierre === 'corte' ? 'Se volvió a cortar: la jefatura te va a proponer otra condición.' : 'Gracias: se lo avisamos al técnico.');
      });
    } else if (d.turno) {
      hacer(() => {
        const r = TL.responderTurno(db, d.lab, d.id, ui.legajo, d.turno);
        toast(r.nuevo ? `Corte confirmado: abrimos el pedido ${r.nuevo.id}.` : 'Gracias: se lo avisamos al técnico.');
      });
    } else if (d.condicion) {
      hacer(() => {
        TL.decidirCondicion(db, d.id, d.condicion);
        toast(`Condición elegida para ${d.id}: se avisó al técnico y al estudiante.`);
      });
    } else if (d.ejemplo) {
      const x = Ej.PLANILLAS.find((p) => p.id === d.ejemplo);
      ui.texto = x.texto;
      ui.acuse = null;
      if (x.corte > db.ahora) {
        hacer(() => TL.setAhora(db, TL.sumarMinutos(x.corte, 20)));
        toast(`Reloj adelantado al ${TL.fmt(db.ahora)}: la planilla es del ${TL.fmt(x.corte)}.`);
      } else render();
    } else if (d.accion) accion(d.accion);
  });

  function accion(a) {
    if (a === 'reiniciar') {
      if (!confirm('¿Volver al escenario de demostración del 10/12 a las 19:00? Se pierde lo que hiciste.')) return;
      db = Ej.escenario();
      Object.assign(ui, { acuse: null, envio: null, texto: '', prueba: null, abiertos: {}, rechazando: null });
      guardar();
      render();
      toast('Escenario reiniciado.');
    } else if (a === 'salir') {
      ui.legajo = null;
      ui.envio = null;
      guardar();
      render();
    } else if (a === 'reenviar') {
      hacer(() => {
        const r = TL.nuevoPedido(db, ui.envio.datos);
        ui.envio = { ...ui.envio, reenvio: r.reenvio };
      });
    } else if (a === 'cancelar') {
      ui.rechazando = null;
      render();
    } else if (a === 'fin') {
      const ta = document.querySelector('textarea[name=texto]');
      const lineas = ta.value.split(/\r?\n/).filter((l) => l.trim() && !/^"?FIN"?[,;]/i.test(l.trim()));
      if (!lineas.length) return toast('Pegá primero la exportación.', 'error');
      const sep = TL.separador(lineas[0]);
      ui.texto = [...lineas, ['FIN', TL.FORMATO, TL.corteEsperado(db.ahora), lineas.length - 1].join(sep)].join('\n');
      render();
    } else if (a === 'prueba') {
      ui.prueba = window.PruebaDeMesa.correr();
      render();
    } else if (a === 'csv') {
      descargar(`turnolab_pedidos_${db.ahora.slice(0, 10)}.csv`, '﻿' + TL.exportarPedidosCSV(db), 'text/csv;charset=utf-8');
    } else if (a === 'json') {
      descargar(`turnolab_respaldo_${db.ahora.slice(0, 10)}.json`, JSON.stringify(db, null, 2), 'application/json');
    }
  }

  document.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const f = ev.target;
    const datos = Object.fromEntries(new FormData(f));
    const tipo = f.dataset.form;
    if (tipo === 'ingreso') {
      const l = String(datos.legajo || '').trim().toUpperCase();
      if (!l) return;
      ui.legajo = l;
      guardar();
      render();
    } else if (tipo === 'pedido') {
      hacer(() => {
        const payload = { id: ui.borrador, legajo: ui.legajo, lab: datos.lab, fecha: datos.fecha, hora: datos.hora, motivo: datos.motivo };
        const r = TL.nuevoPedido(db, payload);
        ui.envio = { id: r.pedido.id, reenvio: r.reenvio, datos: payload };
        ui.abiertos[r.pedido.id] = true;
      });
    } else if (tipo === 'carga') {
      ui.texto = datos.texto;
      hacer(() => {
        ui.acuse = TL.procesarCarga(db, ui.lab, datos.texto);
        if (ui.acuse.estado === 'ACEPTADA' && !ui.acuse.reenvio) toast('Planilla procesada: los pedidos se volvieron a evaluar.');
      });
    } else if (tipo === 'rechazo') {
      hacer(() => {
        TL.rechazar(db, f.dataset.id, datos.motivo);
        ui.rechazando = null;
        toast('Pedido rechazado: el estudiante recibe el motivo.');
      });
    }
  });

  document.addEventListener('change', (ev) => {
    const op = ev.target.closest('[data-opcion]');
    if (op) {
      hacer(() => TL.setOpcion(db, op.dataset.opcion, op.checked));
      toast(op.checked ? 'P-14 activada: rige desde la carga siguiente.' : 'P-14 apagada: rige desde la carga siguiente.');
      return;
    }
    const input = ev.target.closest('[data-archivo]');
    if (!input || !input.files[0]) return;
    const r = new FileReader();
    r.onload = () => {
      ui.texto = String(r.result);
      ui.acuse = null;
      render();
    };
    r.readAsText(input.files[0], 'utf-8');
  });

  document.addEventListener('input', (ev) => {
    if (ev.target.matches('textarea[name=texto]')) ui.texto = ev.target.value;
  });

  /* #tecnico, #jefatura, #avisos o #estudiante/L-1001: abre esa vista (útil para mostrar o compartir un puesto) */
  function desdeHash() {
    let h;
    try {
      h = decodeURIComponent(location.hash.slice(1));
    } catch (e) {
      return;
    }
    const [tab, extra] = h.split('/');
    if (TABS.includes(tab)) ui.tab = tab;
    if (tab === 'estudiante' && extra) ui.legajo = extra.toUpperCase();
    if (tab === 'tecnico' && extra && TL.LABS[extra.toUpperCase()]) ui.lab = extra.toUpperCase();
  }
  window.addEventListener('hashchange', () => {
    desdeHash();
    render();
  });
  desdeHash();
  render();
})();
