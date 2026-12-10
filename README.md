# TurnoLab · MVP funcional

Las reglas del dossier funcionando, con los tres puestos que las usan: el **estudiante** pide y ve el porqué de su estado, el **técnico** carga la planilla del día y revisa, y la **jefatura** ve los indicadores y corre la prueba de mesa.

**Cómo abrirlo:** doble clic en `index.html`. No necesita servidor, instalación ni internet. Arranca en el escenario de demostración del **10/12 a las 19:00**; el botón «Reiniciar demo» vuelve a él.

**Qué es:** una demostración local de las reglas. Los datos quedan en el navegador (`localStorage`) y los correos se simulan en la pestaña «Avisos». **No es** el piloto: el piloto que recomienda D-016 es **Esencial**, las mismas reglas con fórmulas sobre la planilla de la institución. Este MVP sirve para mostrarlas, probarlas y discutirlas antes de armar esas fórmulas.

## Qué implementa, y de dónde sale

| Pieza | Decisión del dossier | Archivo |
|---|---|---|
| Pedido con código único (`R-0000`); enviarlo dos veces no lo duplica | D-002 (C2 y la falla de la sección D) | `motor.js` · `nuevoPedido` |
| Carga diaria de la planilla: fila `FIN` (formato, corte y cantidad de filas), huella, reenvío, archivo rechazado entero, cuarentena por fila, filas repetidas | D-007 (B y F) | `motor.js` · `procesarCarga` |
| Cinco reglas en orden; cada estado guarda la regla que lo produjo; `RECHAZADA` nunca es automática | D-010 | `motor.js` · `evaluar` |
| Cola del técnico: conflictos primero, hasta 2 por día; lo demás, por orden de llegada | D-009 | `motor.js` · `colaTecnico` |
| Turnos «sin cierre»: se le pregunta al estudiante; un corte confirmado abre un pedido nuevo | D-007-G y H08-E | `motor.js` · `sinCierre`, `responderCierre` |
| Aviso al técnico si falta la planilla (19:00) y a la jefatura (07:30) | D-007-F | `motor.js` · `reevaluar` |
| Equipo, fecha y hora obligatorios; cada carga compara lo confirmado y avisa los cambios | **P-14: propuesta, pendiente de aprobación del equipo** | `motor.js` · `comprobar` |
| Exportación estándar, sin nombres ni documentos | Diapositiva 16 del mazo | `motor.js` · `exportarPedidosCSV` |

Las reglas, en palabras:

| Regla | Pregunta | Si no se cumple |
|---|---|---|
| R1 | ¿Llegó la planilla del día, aceptada? | Sigue `RECIBIDA` y dice de cuándo es la planilla |
| R2 | ¿El código figura en la planilla (y su fila no está en cuarentena)? | Sigue `RECIBIDA`: «el técnico todavía no asignó» |
| R3 | ¿Coincide el legajo, y no falta? | `EN_REVISIÓN` |
| R4 | ¿Otro legajo ocupa el mismo equipo y horario? | `EN_REVISIÓN`, primero en la cola |
| R5 | Todo coincide | `CONFIRMADA`, diciendo de qué planilla sale el dato |

## Prueba de mesa

```
node pruebas/prueba_de_mesa.js
```

- **12 casos:** los 7 que fija D-010-G como criterio de aceptación (uno por regla, un legajo vacío y una fila repetida), 2 de la carga (D-007) y 3 de P-14.
- **Resultado:** 7 de 7 y 12 de 12.
- Los mismos casos corren desde la pestaña «Jefatura» con el botón «Correr la prueba»: el código es uno solo, `pruebas/casos.js`.

## Recorrido sugerido para mostrarlo (unos 5 minutos)

1. **Jefatura.** El Laboratorio 2 no cargó la planilla: sus pedidos siguen en `RECIBIDA`. Hay un conflicto en cola, un turno sin cierre y un 28,6 % en revisión, por encima del umbral, porque el escenario concentra los casos difíciles.
2. **Estudiante `L-1072`.** Su pedido está en revisión y el mensaje dice por qué, sin códigos internos.
3. **Técnico · Laboratorio 3 → «Usar» la planilla del día 2 → Procesar.** El reloj pasa al 11/12. Los dos casos en revisión se confirman solos, porque el técnico corrigió la planilla; no marcó nada en TurnoLab.
4. **Técnico · Laboratorio 1 → planilla del día 2.** El técnico movió `R-0512` a las 11:00: el estudiante `L-1001` recibe el aviso del cambio (P-14).
5. **Estudiante `L-0977`.** Su turno del 09/12 no figura como realizado: le preguntamos. «No, se cortó» abre un pedido nuevo.
6. **Técnico · Laboratorio 2.** Primero el archivo cortado, que se rechaza entero; después el completo. Enviarlo dos veces devuelve el acuse original.
7. **Jefatura → Correr la prueba:** 7 de 7.

Para abrir un puesto directo: `index.html#tecnico/LAB-3`, `#estudiante/L-1001`, `#jefatura` o `#avisos`.

## Formato de la planilla (C1 v2)

```
codigo,id_turno,fecha,hora,equipo,legajo,estado
R-0512,T-0512,2026-12-12,10:00,OSC-2,L-1001,ASIGNADO
,T-0533,2026-12-12,16:00,OSC-1,L-0950,ASIGNADO
FIN,C1v2,2026-12-10 18:00,2
```

- `codigo` va solo en los turnos que son reposiciones: el técnico copia el código del pedido.
- `estado` es `ASIGNADO` o `REALIZADO`.
- La fila `FIN` la calcula una fórmula de la planilla [S-22]. El botón «Agregar fila FIN» la arma para hacer pruebas.
- También acepta `;` como separador.
- El laboratorio sale de la sesión del técnico, no del archivo.
- En `datos/` están las planillas de ejemplo como archivos, para probar «Elegir archivo».

## Qué no incluye (a propósito)

- **Autenticación real.** El producto entra con un enlace de un solo uso al correo institucional [S-07]; acá se elige el legajo.
- **Correo real.** Los avisos se muestran en la bandeja simulada [S-06].
- **Servidor, base de datos, historial inalterable y respaldo.** Son de la fase 2 (plataforma), que D-016 condiciona a una segunda institución.
- **Lectura de correos con IA (D-011) y guía 2D (D-015).** Son posteriores al piloto.
- **Firma criptográfica de los archivos.** La huella es FNV-1a de 32 bits: alcanza para detectar reenvíos, no para probar integridad ante un tercero.

## Datos

Todos los pedidos, legajos y planillas son **ficticios**. No hay nombres ni documentos, como en el producto [S-10].

## Archivos

| Archivo | Qué es |
|---|---|
| `index.html`, `estilos.css`, `app.js` | La interfaz |
| `motor.js` | Las reglas, sin dependencias; corre en el navegador y en Node |
| `ejemplos.js` | El escenario de demostración y las planillas de ejemplo |
| `pruebas/casos.js`, `pruebas/prueba_de_mesa.js` | La prueba de mesa |
| `datos/*.csv` | Las planillas de ejemplo como archivos |
