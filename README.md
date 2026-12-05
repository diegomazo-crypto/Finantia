# Finantia 2.0

Plataforma financiera de la Institución Universitaria CEIPA. Repositorio privado y confidencial.

Contiene:

1. El **motor de cálculo del módulo Presupuesto**: el mismo cálculo de Finantia Admon 1.0, verificado contra el Excel `CEIPA_Modelo_Presupuesto2027_v21_202611.xlsx` en los tres escenarios.
2. La **base de datos** (PostgreSQL) y la lógica del servidor: el **módulo de Administración** (usuarios, accesos por módulo y rol, aprobaciones configurables, bitácora) y el **ciclo de una versión del presupuesto** (Borrador → En revisión → Aprobada → Reemplazada).

3. El **servidor web y las pantallas** de Presupuesto y Administración, con ingreso por Microsoft 365.

## Probarlo en un computador

```bash
npm install
npm run demo        # http://localhost:3000
```

Levanta una base en memoria (se borra al cerrar) con cuatro usuarios de ejemplo, uno por rol, y la versión 1 del presupuesto 2027. En modo de desarrollo no se usa Microsoft 365: la pantalla de ingreso deja elegir el usuario.

### Servidor de pruebas en internet

Para seguir desarrollando sobre un servidor web mientras no se conecta Microsoft 365:

```bash
docker build -t finantia .
docker run -p 3000:3000 -e FINANTIA_CLAVE_PRUEBAS='una clave larga' -v finantia-datos:/datos finantia
```

o, sin contenedor, `FINANTIA_MODO_PRUEBAS=1 FINANTIA_CLAVE_PRUEBAS=... npm run iniciar`.

- Todo el sitio, pantallas incluidas, pide la clave (autenticación básica HTTP; el usuario puede ser cualquiera). La clave debe tener 12 caracteres o más y va solo en las variables del servidor, nunca en el repositorio.
- Dentro, la pantalla de ingreso deja elegir uno de los usuarios de ejemplo, como en `npm run demo`.
- La base es PostgreSQL si hay `DATABASE_URL`; si no, PGlite guardada en `FINANTIA_DIR_DATOS` (en el contenedor, el volumen `/datos`). Los cambios se conservan entre reinicios. La primera vez se siembran los usuarios de ejemplo y la versión 1 del presupuesto 2027.
- La nómina usa la llave `FINANTIA_LLAVE_NOMINA` (en Render, la genera el Blueprint) o, si falta, una llave propia que el sitio de pruebas crea la primera vez en `FINANTIA_DIR_DATOS/llave_nomina`. No viene cargada: se sube en Excel o CSV desde la pantalla, con el usuario Equipo financiero, y queda cifrada. El auxiliar contable por centro de costos y cuenta y la evaluación del equipo no se cargan salvo con `FINANTIA_PRUEBAS_DETALLE=1`.
- Use siempre HTTPS (lo da el servicio de alojamiento): con HTTP la clave viaja sin cifrar.
- En Render: `render.yaml` describe el servicio (contenedor, disco de 1 GB en `/datos`, clave generada por Render). En Render: New › Blueprint › este repositorio. La clave queda en Environment del servicio.
- Para producción se quita `FINANTIA_MODO_PRUEBAS` y se configuran `ENTRA_TENANT_ID` y `ENTRA_CLIENT_ID`.

### Demostración sin servidor

`node herramientas/demo_enlace.mjs CARPETA` arma una copia de las pantallas que funciona sola en el navegador: `demo-enlace/api.js` responde las llamadas de la API en memoria con el mismo motor, las mismas reglas de permisos y las mismas validaciones. Sirve para mostrar Finantia sin instalar nada. Los cambios se pierden al recargar, y no hay Microsoft 365, cifrado ni asistente.

## Pantallas

| Sección | Qué muestra |
|---|---|
| Presupuesto › Ejercicios | Ejercicios abiertos, sus versiones y su estado; crear una versión desde cero o como copia de otra |
| Presupuesto › Archivos | Soportes del ejercicio (Excel, CSV, PDF…, hasta 15 MB): subir, descargar y retirar; quedan en la bitácora |
| Versión › Estado de resultados | Tres escenarios frente a 2026E, margen EBITDA, puente del excedente 2026E al 2027 (con CINTANA aparte) y nómina dentro de cada rubro. Ver Total CEIPA o una unidad. Drill down de tres niveles como en Finantia Admon 1.0: rubro → línea → centro de costos → cuenta (reparto del auxiliar contable 2026, `DD`/`CCN`/`CTN` en datos/base2026.json, que el servidor solo entrega a quien tiene el detalle sensible; sin él se ven las líneas con la nómina agrupada). Los subtotales se abren por unidad |
| Versión › Ingresos | Ingreso de Planeación académica (matrícula de pregrado, especializaciones y maestrías), desglose de los otros ingresos por componente, puente del ingreso por unidad (volumen sobre el neto, el mismo de los costos) y por escenario. Las metas se ven aquí y se editan en Supuestos. Sin la foto de Planeación académica (versiones antiguas): intake, maestrías por cohortes y Barranquilla |
| Versión › Costo de prestación | Costo por unidad, Vértice frente a tradicional, topes por grupo (editables) y programación académica optimizada: cada palanca (Vértice, comunes al tope, específicos al mínimo) se aplica o se quita por separado, con su ahorro sola y su efecto con las demás como están; o las tres juntas |
| Versión › Sensibilidad | Tornado, punto de equilibrio y metas inversas, tablas volumen × descuento y volumen × SMMLV |
| Versión › Nómina por cargo | Solo con el detalle sensible. Nómina por rubro, proceso y cargo cargada en Excel (.xlsx) o CSV, cifrada en la base; la plantilla se descarga en Excel; comparada con la nómina del modelo por rubro |
| Versión › Evaluación del equipo | Solo ejercicio 2027 y con el detalle sensible. Presupuesto del equipo frente a la versión (rubros y unidades), partidas por proceso, observaciones y conclusiones |
| Versión › Preguntas | Preguntas a Claude sobre la versión; se guardan para el equipo. Se activa con `ANTHROPIC_API_KEY` en el servidor |
| Versión › Costos y gastos | Todos los rubros de costo y gasto, por unidad y por rubro |
| Versión › Por unidad | Estado de resultados de las siete unidades (cada rubro se abre en sus líneas del presupuesto), EBITDA por unidad e ingreso neto frente a 2026E |
| Planeación financiera › Flujo de caja | Como en Finantia Admon 1.0: gráfico y detalle del resultado mensual con la estructura CEIPA (año y % del ingreso neto), y flujo de caja por método directo con gráfico (flujo neto, saldo final y saldo mínimo deseado) y detalle de entradas y salidas (recaudo, otros ingresos, nómina, prima, cesantías, intereses, proveedores, bancarios, capex). Toma la versión aprobada del ejercicio (o la última) y no muestra supuestos ni nómina; el acceso es el del módulo Planeación financiera. Después: saldos de bancos semanales y proyección del mes por semana |
| Planeación financiera › Proyección y valor | 2026E–2031, FCF, VPN, TIR y payback simple y descontado (TIR y payback piden la inversión o el valor de partida), con la tasa, el capex y la caja de Planeación financiera |
| Supuestos (módulo propio) | Un dueño por variable, en grupos: Generales (macro y precios, TRM y pago a CINTANA, archivos, base académica), Ingresos (metas comerciales, otros ingresos por componente, participación ESIC, valor de matrícula), Estudiantes y programación (calendario, tasas, reglas) y Costos y gastos (docencia y costo de prestación, planta docente, ajustes por rubro). Los del presupuesto se editan solo en borrador y por el rol Administración |
| Versión › Aprobación | Enviar, aprobar o devolver con observaciones, decisiones, líneas presupuestales aprobadas e historial |
| Administración | Usuarios y su rol en cada módulo, número y orden de aprobaciones, bitácora con filtros |

Las pantallas usan la misma paleta y tipografía de Finantia 1.0, funcionan en teléfono y tienen modo oscuro. Ingresos, costo de prestación y sensibilidad corren en el navegador el mismo motor del servidor (`/motor/index.js`) con los datos base y los supuestos de la versión; si el resultado no coincide con el guardado, la pantalla lo advierte.

### Nómina por cargo y evaluación del equipo (información sensible)

Las ven y las cargan solo quienes tienen en Presupuesto el **detalle sensible** (casilla en Administración › Usuarios; el Superusuario siempre). Sus datos no están en el repositorio: se cargan desde la pantalla.

- **Plan de nómina por persona (como el Excel v21 y Finantia Admon 1.0).** Lo normal es subir los dos archivos del equipo, en cualquier orden: el plan (Cedula, Nombre colaborador, Centro de costos, Salario 2027, Costo anual, Area, Item informe, Nodo) y la base de nómina (Documento, Nombre, Cargo, Salario). Se cruzan por cédula como en la 1.0: de la base salen el cargo y el salario 2026 (quien no está queda como nuevo); factor prestacional = costo anual ÷ (12 × salario 2027); sin salario 2027, con costo es bolsa y sin costo vacante; quien está en dos filas pesa 0,5 en cada una; la fila del modelo y la unidad salen de `datos/nomina_mapa.json` (asignación por ítem informe, nodo y centro de costos tomada del Excel v21, sin datos personales). Con datos equivalentes al v21 da $28.182 M frente a $28.177 M (la diferencia son las 6 personas cuyo salario 2026 salió del auxiliar contable). También sirve el Excel del modelo (se lee la hoja Nomina2027) o un libro con sus columnas: cédula, nombre, centro de costos, área, proceso, nodo, salario mensual 2026 y 2027, factor prestacional, fila modelo, unidad modelo, bolsa, cargo y peso persona. `motor/nomina.js` clasifica a cada persona con la regla de la columna I (sin salario 2027: bolsa si tiene bolsa, si no vacante; sin salario 2026: nuevo; con ambos: continúa), calcula el costo anual de la columna M (incremento desde abril, piso del SMMLV 2027 y del salario integral desde enero, factor prestacional), agrupa por proceso y aplica "Cargos a costear" (solo nuevos, sin vacantes ni nuevos, solo vacantes, vacantes y nuevos) y el total de personas editable por proceso. Con el botón *Aplicar a la versión* la nómina por línea y unidad (fila modelo − 5; REPARTO con la participación 2026 de `datos/base2026.json` → `REP`, la de Nomina_Asignacion) queda en los supuestos de la versión (`LP` y `nominaPlan`, sin datos de personas) y la versión se recalcula. Con el plan del Excel v21 da los mismos $28.177 M y la misma nómina por línea y unidad. *Volver a la nómina de los datos base* lo quita.
- **Nómina por cargo (alternativa).** Excel (.xlsx; se lee la primera hoja, con el valor calculado de las fórmulas) o CSV UTF-8, con una fila por cargo: `rubro` (4.1…6.4 o su código), `proceso`, `cargo`, `continuan`, `nuevos`, `vacantes`, `salario_2026`, `salario_2027` (salario mensual sumado de las personas del cargo) y `costo_anual`, en pesos. El costo anual se calcula con la regla del modelo: el incremento rige desde el 1 de abril (enero a marzo con el salario 2026), salvo el salario mínimo y el integral, que se ajustan desde el 1 de enero. Puede traer `cedula` y `nombre` (o `nombres` y `apellidos`) de cada persona, que se necesitan para la auditoría contable (decisión de Diego, 2026-11-27): van solo en el contenido cifrado, los ve solo quien tiene el detalle sensible y no aparecen en la bitácora; correos y teléfonos se ignoran. Son datos personales (Ley 1581 de 2012). Se guarda cifrado con AES-256-GCM; la llave de 32 bytes va en la variable `FINANTIA_LLAVE_NOMINA` (base64) y no se guarda en la base. Para crearla: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`. Guárdela también en un lugar seguro fuera del servidor: si se pierde, hay que volver a cargar la nómina. Cada consulta queda en la bitácora; una carga nueva retira la anterior y borra su contenido, igual que el botón Retirar. No va a las versiones ni al asistente.
- **Evaluación del equipo.** Solo existe para el ejercicio 2027 y viene cargada desde la instalación (`datos/evaluacion2027.json`: el modelo frente al Excel que planeó el equipo financiero; `herramientas/inicializar.js`, `npm run demo` y la demostración la cargan). Se puede reemplazar con un JSON con las cifras del equipo en pesos (`rubros`: clave del estado de resultados, `equipo`, `lectura`; `unidades`: PRE…BAQ), `partidas` por proceso, `observaciones` y `conclusiones`. La columna Modelo la calcula la pantalla con la versión y el escenario que se están viendo.

### Asistente (pestaña Preguntas)

Envía a la API de Anthropic los supuestos y los resultados agregados de la versión (estado de resultados total y por unidad, proyección, mensual y caja de los tres escenarios). No envía nómina por persona ni por cargo. Variables: `ANTHROPIC_API_KEY` (sin ella la pestaña queda inactiva) y `FINANTIA_MODELO` (por defecto `claude-opus-5-5`).

## Qué calcula

| Archivo | Contenido | Hoja del Excel v21 |
|---|---|---|
| `motor/parametros.js` | Supuestos fijos y de cada escenario | Supuestos, Metas2027, Docencia2027 |
| `motor/presupuesto.js` | Presupuesto 2027 por unidad y estado de resultados CEIPA | Escenarios (B), EERR2027, PyG_Unidad |
| `motor/proyeccion.js` | Proyección 2028–2031, FCF, NPV, valor terminal, TIR y payback | Proyeccion_2027_2031 |
| `motor/mensual.js` | Presupuesto mensual y flujo de caja 2027 | Ppto2027_Mensual, FlujoCaja2027 |
| `motor/sensibilidad.js` | Tablas de sensibilidad, tornado y punto de equilibrio | Sensibilidad, Tornado_Equilibrio |
| `motor/programacion.js` | Programación académica optimizada (3 palancas) | Solo en el simulador |
| `motor/index.js` | `crearModelo()`: punto de entrada | |
| `datos/base2026.json` | Base 2026E por código, línea y unidad, estacionalidad y plan de nómina por línea | Base2026, Estacionalidad, Nomina_Rubros |
| `datos/nomina_mapa.json` | Ítem informe → fila del modelo y área; nodo, centro de costos e ítem → unidad | Nomina2027 (columnas C, D, E, F, N, O) |

Las fórmulas se copiaron de Finantia Admon 1.0 sin cambios; solo se reorganizaron en módulos.

## Uso

Requiere Node.js 20 o superior.

```bash
npm install
npm test          # motor (cuadre con el Excel v21 y el simulador 1.0) y servidor (sobre PostgreSQL en memoria)
npm run resumen   # cifras clave de los tres escenarios
```

```js
import { crearModelo } from './motor/index.js';
const modelo = crearModelo(datos, { params: { Moderado: { price: 0.07 } } });
const m = modelo.escenario('Moderado');
m.presupuesto.tot.RN;   // resultado neto 2027
m.metricas.npv;         // NPV 2027–2031 al 12 %
m.caja.saldoFinal;      // saldo de caja a diciembre 2027
```

## Base de datos y servidor

| Archivo | Contenido |
|---|---|
| `servidor/db/migraciones/001_administracion.sql` | Módulos, usuarios, accesos, configuración de aprobaciones y bitácora (inmutable) |
| `servidor/db/migraciones/002_presupuesto.sql` | Unidades, plan de cuentas, centros de costo, programas, datos base, ejercicios, versiones, decisiones, resultados y líneas presupuestales |
| `servidor/db/conexion.js` | Conexión a PostgreSQL (`DATABASE_URL`) y migraciones |
| `servidor/admin/permisos.js` | Quién puede ver, editar o aprobar en cada módulo |
| `servidor/admin/admin.js` | Módulo de Administración (solo Superusuario) |
| `servidor/admin/identidad.js` | Ingreso con Microsoft 365: solo entra quien esté registrado |
| `servidor/presupuesto/servicio.js` | Ejercicios, versiones, supuestos, aprobación y líneas presupuestales |
| `servidor/web/` | Servidor HTTP (sin framework), API, ingreso con Microsoft 365 y datos de la demo |
| `web/` | Pantallas: `index.html`, `app.js`, `estilos.css` |

### Reglas de permisos

| Rol (por módulo) | Ver | Editar supuestos y enviar | Aprobar o devolver |
|---|:-:|:-:|:-:|
| Visualización | Sí | No | No |
| Administración | Sí | Sí | No |
| Aprobación | Sí | No | Sí |
| Superusuario | Sí | Sí | Solo si además tiene el rol Aprobación |

- Microsoft 365 solo verifica la identidad. Los permisos se asignan en el módulo de Administración, que es solo del Superusuario.
- Cada usuario tiene un rol por módulo. El permiso de detalle sensible (nómina por cargo) se marca aparte.
- Auditoría contable está en pausa: no admite accesos.
- Debe quedar siempre al menos un Superusuario activo.

### Ciclo de una versión

1. **Borrador.** Administración crea la versión desde los datos base o copiando otra versión y edita los supuestos. Cada cambio recalcula los tres escenarios y queda en la bitácora con el valor anterior.
2. **En revisión.** Administración la envía. Ya no se puede editar.
3. **Aprobada.** Se necesitan las aprobaciones que fije el Superusuario (una por defecto), en orden fijo si así se configura. Quien envió la versión no puede aprobarla. Al completarse, el aprobador elige el escenario oficial (Moderado por defecto) y se generan las líneas presupuestales: renglón × unidad × mes, la base que usará Ejecución presupuestal.
4. **Reemplazada.** Cuando se aprueba otra versión del mismo ejercicio. Solo hay una aprobada por ejercicio.

Si un aprobador la **devuelve** (con observaciones obligatorias), vuelve a Borrador y la ronda de aprobaciones empieza de nuevo.

### Instalar en un servidor

```bash
DATABASE_URL=postgres://usuario:clave@servidor/finantia FINANTIA_DOMINIOS=ceipa.edu.co \
  npm run inicializar -- correo.superusuario@ceipa.edu.co "Nombre Apellido"
```

Aplica las migraciones, crea el primer Superusuario, carga la base 2026E y abre el ejercicio 2027. El correo del Superusuario se pasa al ejecutar y no queda en el repositorio.

Luego, para arrancar:

```bash
DATABASE_URL=... ENTRA_TENANT_ID=<id del inquilino de CEIPA> ENTRA_CLIENT_ID=<id de la aplicación> PORT=3000 npm run iniciar
```

La aplicación se registra en Microsoft Entra ID como aplicación de una sola página (SPA) con la dirección del servidor como URI de redirección. El navegador inicia sesión con MSAL y envía el token de identidad; el servidor verifica la firma, el emisor y la audiencia con las llaves públicas de Microsoft. Toda llamada a la API exige además la cabecera `X-Finantia`, que un sitio ajeno no puede enviar. `FINANTIA_MODO_DESARROLLO=1` se niega a arrancar con `NODE_ENV=production`.

## Cifras de referencia (millones de COP)

| Escenario | Ingreso neto 2027 | EBITDA 2027 | Resultado 2027 | NPV 2027–2031 | NPV con valor terminal |
|---|---:|---:|---:|---:|---:|
| Pesimista | 50.764 | (2.286) | (4.713) | (25.133) | (84.850) |
| Moderado | 57.974 | 2.706 | 279 | 3.547 | 17.698 |
| Optimista | 62.683 | 6.228 | 3.801 | 28.044 | 112.684 |

## Pruebas

- `pruebas/cuadre_excel.test.js`: compara 2.727 cifras con el Excel v21 recalculado en cada escenario (presupuesto por rubro, estado de resultados por unidad, proyección y FCF 2026E–2031, métricas, mensual, flujo de caja y sensibilidad). Tolerancia ±1 millón por cifra; la diferencia máxima observada es menor a 1 peso.
- `pruebas/servidor.test.js`: permisos, ingreso, Administración, ciclo completo de una versión con una y dos aprobaciones, y bitácora. Corre sobre PGlite (PostgreSQL en memoria); en GitHub también corre contra PostgreSQL 16.
- `pruebas/api.test.js`: el servidor por HTTP: motor servido al navegador (mismo resultado que el servidor), metas, archivos (tipos, tamaño, permisos, retiro), asistente con un cliente de prueba, cabeceras de seguridad, archivos fuera de `web/`, sesión, permisos de cada rol, ciclo completo de una versión, Administración e ingreso con Microsoft 365 (con un verificador de prueba).
- `pruebas/nomina.test.js`: nómina por cargo (lectura del CSV y del Excel, nombre y cédula solo en el contenido cifrado, permisos de detalle sensible, cifrado en la base, otra llave no la lee, reemplazo y retiro borran el contenido, bitácora sin cargos ni salarios) y evaluación del equipo (solo 2027, validación, permisos).
- `pruebas/equivalencia_simulador.test.js`: 25 combinaciones aleatorias de supuestos contra el motor original de Finantia Admon 1.0, más el tornado, el punto de equilibrio y la programación optimizada tal como los muestran sus pantallas.

Las referencias se regeneran con:

```bash
python3 herramientas/extraer_referencias_excel.py RUTA/CEIPA_Modelo_Presupuesto2027_v21_202611.xlsx   # requiere LibreOffice
node herramientas/extraer_referencias_simulador.cjs RUTA/Finantia_Admon_v1.0.html                      # requiere Playwright
```

El Excel no se modifica: se abre una copia, se cambia el escenario activo (`Supuestos!B4`) y se recalcula.

## Diferencias encontradas en el Excel v21

Las pruebas revelaron tres hojas del Excel que no siguen al resto del libro. El motor sigue la hoja principal (`Proyeccion_2027_2031`) y el simulador 1.0.

1. **Escenarios, secciones C y D (proyección por escenario y resumen comparativo).** No incluyen la política de fundadores de la versión v20 (Supuestos 5B); el descuento de 2028–2031 queda plano. Por eso su NPV del Moderado es 7.748 M, mientras que `Proyeccion_2027_2031` y el simulador dan 3.547 M. Lo mismo pasa en Pesimista (−21.486 frente a −25.133) y Optimista (32.687 frente a 28.044). Las cifras de 2027 sí coinciden.
2. **Tornado_Equilibrio.** Son valores fijos generados el 25/11/2026 con una versión anterior (excedente base del Moderado 2.993 M, frente a 279 M hoy). El motor los recalcula.
3. **Sensibilidad, tabla 1.** El choque de descuento también se aplica a Extensión, que no tiene descuentos; el motor y el simulador solo mueven las unidades con descuento. La diferencia va de 1,6 a 6 millones en los bordes de la tabla. La prueba la descuenta explícitamente.

## Qué no está en el repositorio

Por confidencialidad no se subieron la nómina por cargo ni los datos de profesores del simulador interno (`CEIPA_INT`). La nómina por cargo se carga desde la pantalla (ver arriba). La evaluación del equipo 2027 sí está en `datos/evaluacion2027.json` (cifras agregadas por rubro, unidad y partida, sin nombres; por pedido de Diego, para no tener que volver a subirla) y solo la ve quien tiene el detalle sensible; los datos de profesores no se usan. La nómina entra al motor como el plan del equipo agregado por línea presupuestal y unidad (`datos/base2026.json` → `LP`).

Tampoco están el Excel ni los simuladores 1.0; su respaldo está en la carpeta del proyecto `finantia_1.0/`.
