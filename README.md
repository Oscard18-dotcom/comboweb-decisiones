# ComboWeb App · EN COMBO — Sprints 2 a 8

Sprint 2: **base de datos PostgreSQL**, **autenticación por roles** y **catálogo**.
Sprint 3: **armado del combo, validación de insumos y horario, pago y comprobante** (HU01 a HU05 del lado del cliente).
Sprint 4: **inventario con movimientos y alertas de reorden, recetas con costeo** y las pantallas del personal (HU07 a HU10).
Sprint 5: **tablero de cocina, notificaciones por correo, seguimiento del pedido, dashboard y reportes** (HU05, HU06, HU11).
Sprint 6: **seguridad de cuentas, pantallas de usuarios y catálogo, revisión de seguridad, despliegue, manual de usuario y documentación técnica**.

## Instalación fácil en Windows (para personas sin experiencia)
Lee la **Guía de instalación y primeros pasos** (`docs/Guia_de_instalacion_y_primeros_pasos.pdf`, en letra grande). En resumen:
1. Instalar **Node.js** (versión LTS, 22 o superior) y **PostgreSQL 16** (contraseña sugerida: `AdminEnCombo2026`). No hace falta Visual Studio ni ningún programa para programar.
2. Extraer el ZIP en `C:\EnCombo`.
3. Doble clic en **`instalar.bat`**: crea la base de datos, la configuración, las tablas y las cuentas de práctica.
4. Doble clic en **`iniciar.bat`** cada día (abre el navegador en http://localhost:3000; guarda una copia de seguridad en `respaldos/`; para apagar, cerrar la ventana negra).

Cuentas de práctica (contraseña inicial `EnCombo-2026`, cámbiala en *Mi cuenta*): `admin@encombo.test`, `cocina@encombo.test`, `almacen@encombo.test` y `cliente@encombo.test`.
Modo práctica: el pago es simulado y los correos solo se muestran en la ventana negra. Para operar con clientes reales, ver *Documentación técnica*, secciones 10 y 11.

## Requisitos
- Node.js 18 o superior
- PostgreSQL 14 o superior

## Puesta en marcha
1. Crea la base de datos y un usuario propio (en `psql`):
   ```sql
   CREATE USER combo_user WITH PASSWORD 'una_clave_segura';
   CREATE DATABASE comboweb OWNER combo_user;
   ```
2. Instala dependencias: `npm install`
3. Copia `.env.example` como `.env` y llena `DATABASE_URL`, `JWT_SECRET` (mínimo 32 caracteres aleatorios) y `SEED_PASSWORD`.
4. Crea las tablas: `npm run db:init`
5. Carga datos iniciales (insumos, productos con receta, presentaciones y 3 usuarios de prueba): `npm run db:seed`
6. Arranca: `npm start` (o `npm run dev`) y abre http://localhost:3000

Usuarios de prueba (contraseña = tu `SEED_PASSWORD`): `admin@encombo.test`, `cocina@encombo.test`, `almacen@encombo.test`.
**Cámbialos o desactívalos antes de publicar el sistema.**


## Sprint 3: cómo funciona la compra
1. El cliente arma su combo (tipo de combo y productos, dedicatoria opcional, fecha y hora). Cada cambio se **cotiza y valida en el servidor** (`POST /api/pedidos/cotizar`): precios siempre de la base de datos, insumos suficientes (ext. 8.a) y horario libre (ext. 10.a, máximo 2 pedidos por horario, con horarios alternativos).
2. **Pagar** crea un *checkout* (el combo queda guardado) y lleva al cliente a la pasarela. **Todavía no existe el pedido.**
3. Cuando la pasarela confirma el cobro, el sistema, en **una sola transacción**: vuelve a validar insumos y horario, crea el pedido con estatus *Pendiente*, descuenta el inventario (con movimientos de salida), registra el pago y genera el comprobante. Si algo falla, no queda nada a medias.
4. El cliente vuelve al sitio, ve su **comprobante** (se puede imprimir) y sigue su pedido en **Mis pedidos**.

Casos que cuida el sistema: pago repetido o webhook reenviado (no duplica nada), dos clientes pagando el último insumo o el último horario al mismo tiempo (solo uno se queda), monto o moneda distintos al cobrado, y firma falsa en el webhook. Un pago que ya se cobró pero no se pudo reservar queda en estado **`revision`** (aparece en el log del servidor): hay que **reembolsarlo manualmente** desde el panel de la pasarela.

### Pago simulado (desarrollo)
Con `PAYMENT_PROVIDER=simulado` (valor por defecto) la compra lleva a una pantalla local con los botones "Pagar (simulado)" y "Rechazar". No cobra nada. **El servidor se niega a arrancar en producción con este modo.**

### Pago real con Stripe (modo de prueba)
1. Crea una cuenta en stripe.com y copia tu llave secreta **de prueba** (`sk_test_...`).
2. Instala la Stripe CLI y ejecuta: `stripe listen --forward-to localhost:3000/api/pagos/webhook/stripe`. Te mostrará un secreto `whsec_...`.
3. En `.env`: `PAYMENT_PROVIDER=stripe`, `STRIPE_SECRET_KEY=sk_test_...`, `STRIPE_WEBHOOK_SECRET=whsec_...`. Reinicia el servidor.
4. Paga con la tarjeta de prueba `4242 4242 4242 4242` (cualquier fecha futura y CVC).
5. En producción: registra en el panel de Stripe un endpoint `https://TU-DOMINIO/api/pagos/webhook/stripe` con los eventos `checkout.session.completed`, `checkout.session.async_payment_succeeded` y `checkout.session.expired`, y arranca con `NODE_ENV=production`.

## Nuevas rutas (Sprint 3)
| Método y ruta | Acceso | Descripción |
|---|---|---|
| GET `/api/pedidos/disponibilidad?fecha=AAAA-MM-DD` | Público | Horarios libres y ocupados |
| POST `/api/pedidos/cotizar` | Público | Valida el combo y calcula el total (no guarda nada) |
| POST `/api/pedidos/checkout` | Cliente | Valida, guarda el combo y devuelve el enlace de pago |
| GET `/api/pedidos/checkout/:id` | Cliente | Estado del pago |
| GET `/api/pedidos` | Cliente | Mis pedidos |
| GET `/api/pedidos/:id` | Dueño, cocina o admin | Detalle y comprobante |
| POST `/api/pagos/webhook/stripe` | Stripe (firma) | Confirmación de pago |
| POST `/api/pagos/simulado/:id/aprobar` o `/rechazar` | Cliente (solo desarrollo) | Pasarela simulada |

## Sprint 4: inventario y recetas

**Quién ve qué:** el *encargado de almacén* y el *administrador* ven el inventario; solo el *administrador* ve recetas, costos y márgenes. Cocina verá su tablero en el Sprint 5.

### Inventario (HU07, HU08, HU09)
- **El stock solo cambia con movimientos**: *entrada* (compra), *salida* (merma o consumo) y *ajuste* (conteo físico: se escribe el stock real). Todo queda en el **historial** con fecha, quién lo hizo y nota; los descuentos por pedido aparecen ligados al pedido.
- Una salida nunca deja el stock en negativo, ni siquiera con movimientos simultáneos.
- **Alertas de reorden:** hay alerta cuando el stock es **igual o menor al mínimo**. Se calcula al momento, así que desaparece sola al reponer. Se muestra el stock, el mínimo y cuánto reponer (sugerido: hasta el doble del mínimo).
- **Eliminar:** si el insumo está en una receta o presentación, el sistema **avisa en cuáles** y no lo permite; si ya tiene historial se **archiva** (no se pierde el historial); si es nuevo y sin movimientos se borra. Los archivados se ven con "Ver archivados" y se pueden reactivar.
- El descuento automático al confirmarse un pedido (HU08) ya funcionaba desde el Sprint 3.

### Recetas y costeo (HU10)
- Cada receta tiene **ingredientes con cantidades** y un **rinde** (cuántas piezas salen). **Las cantidades son para todo el lote**: al vender se descuenta *cantidad ÷ rinde* por pieza. Ejemplo: receta de 12 cupcakes con 480 g de harina → 40 g por cupcake.
- Si la división no es exacta (100 g ÷ 7 = 14.2857… g) el consumo se **redondea hacia arriba a 4 decimales**, para nunca prometer más de lo que hay.
- El costo se calcula con el **costo unitario vigente de cada insumo**: si cambia el precio de la mantequilla, el costo de las recetas cambia solo. La pantalla muestra costo del lote, costo por pieza y **margen**, en vivo mientras se edita.
- Un producto nuevo nace **inactivo** y solo se puede activar cuando tiene receta. No se puede borrar la receta de un producto activo.
- Una edición con error (por ejemplo un ingrediente inexistente) **no cambia nada**: la receta anterior queda intacta.

### Rutas nuevas (Sprint 4)
| Método y ruta | Acceso | Descripción |
|---|---|---|
| GET `/api/inventario` (`?inactivos=1`) | Almacén, admin | Lista de insumos con estado de reorden |
| GET `/api/inventario/alertas` | Almacén, admin | Insumos en nivel de reorden |
| POST `/api/inventario` | Almacén, admin | Crear insumo (la existencia inicial queda como entrada) |
| PUT `/api/inventario/:id` | Almacén, admin | Editar nombre, unidad, mínimo, costo, activo (**no** el stock) |
| POST `/api/inventario/:id/movimientos` | Almacén, admin | Entrada, salida o ajuste |
| GET `/api/inventario/:id/movimientos` | Almacén, admin | Historial (últimos 100) |
| DELETE `/api/inventario/:id` | Almacén, admin | Eliminar o archivar |
| GET `/api/recetas`, GET `/api/recetas/:id` | Admin | Recetas con ingredientes, costo y margen |
| POST `/api/recetas` | Admin | Crear receta de un producto |
| PUT `/api/recetas/:id` | Admin | Reemplazar rinde e ingredientes |
| DELETE `/api/recetas/:id` | Admin | Borrar (solo si el producto está inactivo) |

## Sprint 5: cocina, avisos al cliente y reportes

### Tablero de cocina (HU06) — operador de cocina y administrador
- Muestra los pedidos **de un día** (por defecto hoy) en cuatro columnas por estatus, en orden de hora, con dedicatoria destacada. Los pedidos de días anteriores que siguen sin entregarse salen marcados como **atrasados**.
- **Ficha técnica** de cada pedido: cliente, entrega, tipo de combo, dedicatoria e **ingredientes que consume** (según las recetas vigentes). La cocina no ve precios.
- El estatus solo avanza **hacia adelante y de uno en uno**: Pendiente → En preparación → Listo para entrega → Entregado. Un doble clic, o dos personas pulsando a la vez, **no duplican** el cambio ni el aviso. Si la pantalla estaba desactualizada, avisa con claridad y se pone al día.
- Cada cambio queda en el **historial** con fecha, hora y quién lo hizo. El tablero se actualiza solo cada 20 segundos.

### Avisos por correo al cliente (HU05)
- El cliente recibe un correo al **confirmarse** su pedido y en **cada cambio de estatus**.
- Los avisos se guardan en una **bandeja de salida** dentro de la misma transacción del cambio: nunca se pierde uno ni sale dos veces. Si el correo falla, **el pedido y el cambio de estatus no se afectan**; el aviso se reintenta a los 1, 4, 9 y 16 minutos y, tras 5 intentos, queda *fallida* (el administrador la ve en el Dashboard y puede **reintentarla**). Los envíos atascados se rescatan solos.
- El servidor (`npm start`) revisa la bandeja **cada minuto**, así que debe estar encendido. Con varios procesos a la vez cada correo sale una sola vez.
- **Configura el correo en `.env`** (hay 3 modos):
  - `MAIL_PROVIDER=consola` (por defecto): solo imprime en pantalla. **No se permite en producción.**
  - `MAIL_PROVIDER=smtp`: define `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` y `MAIL_FROM`. Sirve con Gmail (contraseña de aplicación), Brevo, Mailgun, etc.
  - `MAIL_PROVIDER=brevo`: define `BREVO_API_KEY` y `MAIL_FROM` (un remitente verificado en Brevo). Va por HTTPS, así que funciona en Render gratis; el plan gratis de Brevo tiene un tope diario de envíos.
  - `MAIL_PROVIDER=resend`: define `RESEND_API_KEY` y `MAIL_FROM`. Va por HTTPS; úsalo si tu hosting bloquea el puerto SMTP (algunos hostings gratuitos lo hacen).
- Los textos escapan lo que escribió el cliente (no se inyecta código en el correo) y el asunto solo lleva el folio.
- No incluye WhatsApp: solo correo, como indica el documento de tecnologías.

### Seguimiento del cliente
En **Mis pedidos** y en el comprobante hay una **línea de tiempo** con la fecha y hora de cada estatus. Se actualiza sola cada 15 segundos (consulta periódica, no es instantánea).

### Dashboard y reportes (administrador, HU11)
- **Dashboard:** ventas y pedidos de hoy, entregas pendientes, pedidos por estatus, alertas de reorden, próximas entregas, ventas de 7 días y dos avisos importantes: **pagos cobrados sin pedido** (hay que reembolsarlos a mano en la pasarela) y **correos que no han podido enviarse**.
- **Reportes:** *Ventas por periodo* (por día, semana o mes: ventas, costo de insumos y utilidad bruta, más productos más vendidos), *Pedidos por estatus* y *Existencias de inventario* con su valor. Se presentan en **tablas contables** (importes alineados a la derecha, totales con raya y doble raya). Cada reporte se puede **descargar en CSV para Excel** o **imprimir / guardar como PDF**.
- Los días se cuentan con la **hora de México** (un pedido de las 11:30 pm cuenta ese día aunque en UTC ya sea el siguiente).
- El *costo de insumos* usa los **costos unitarios vigentes**: si cambias el precio de un insumo, cambia el costo de pedidos pasados en el reporte. Es un dato informativo, no contabilidad histórica.

### Rutas nuevas (Sprint 5)
| Método y ruta | Acceso | Descripción |
|---|---|---|
| GET `/api/cocina/pedidos?fecha=AAAA-MM-DD` | Cocina, admin | Tablero del día con fichas técnicas |
| GET `/api/cocina/pedidos/:id` | Cocina, admin | Ficha de un pedido |
| PATCH `/api/cocina/pedidos/:id/estatus` | Cocina, admin | Avanzar el estatus (`{"estatus":"En preparación"}`) |
| GET `/api/notificaciones?estado=` | Admin | Avisos por correo y su estado |
| POST `/api/notificaciones/:id/reintentar` | Admin | Reintentar un aviso con error |
| GET `/api/reportes/dashboard` | Admin | Resumen del día |
| GET `/api/reportes/ventas?desde&hasta&agrupar=dia\|semana\|mes` | Admin | Ventas, costo y utilidad (`&formato=csv` para descargar) |
| GET `/api/reportes/estatus?desde&hasta` | Admin | Pedidos por estatus |
| GET `/api/reportes/existencias` | Admin | Existencias y su valor |

## Sprint 6: entrega

### Lo nuevo
- **Mi cuenta:** cualquier persona cambia su contraseña. Al cambiarla (o al restablecerla el administrador) **se cierran todas las demás sesiones** (columna `usuarios.token_version`).
- **Pantallas del administrador:** *Usuarios* (alta, rol, baja, restablecer contraseña; protege al último administrador) y *Catálogo y precios* (productos y combos).
- **Operación:** `GET /api/salud` (para monitoreo del hosting), apagado ordenado con SIGTERM y límite de intentos configurable (`AUTH_RATE_LIMIT`).
- **Scripts de despliegue:**
  - `npm run crear-admin` crea el primer administrador (`ADMIN_EMAIL`, `ADMIN_NAME`, `ADMIN_PASSWORD`; con `-- --reiniciar` restablece su contraseña).
  - `npm run verificar` revisa la configuración antes de publicar (✔ / ⚠ / ✖) y termina con error si hay algo que corregir.
  - `npm run db:seed` **ya no crea cuentas de prueba cuando `NODE_ENV=production`**.
  - `npm run instalar` (o `instalar.bat`) es el asistente de instalación; `npm run respaldo` guarda una copia de la base de datos en `respaldos/` (se conservan las últimas 14).
- **Seguridad:** barrido automático de permisos de **todas** las rutas con cada rol (una ruta nueva sin clasificar hace fallar la prueba), ataques a tokens, archivos internos no expuestos, cuerpos enormes (413), carga simultánea.
- **Documentación** (carpeta `docs/`): **Manual de usuario** (por rol, con capturas reales, plan de capacitación y lista de aceptación para la Product Owner) y **Documentación técnica** (arquitectura, datos, seguridad, API, pruebas, despliegue y mantenimiento). Vienen en Word y PDF.

### Para publicar el sistema
1. Crea una base PostgreSQL y define las variables de producción (`.env.example` explica cada una): `NODE_ENV=production`, `PUBLIC_URL` con https, `TRUST_PROXY=1`, `DATABASE_SSL=true` si aplica, `JWT_SECRET` largo y aleatorio, `PAYMENT_PROVIDER=stripe` con sus llaves y `MAIL_PROVIDER=smtp` o `resend`.
2. `npm install --omit=dev` → `npm run db:init` → (opcional) `npm run db:seed` → `npm run crear-admin`.
3. `npm run verificar` debe terminar en “Listo para publicar”.
4. Haz una compra real de bajo monto de punta a punta (pago, comprobante, correo, tablero y reembolso) antes de abrir al público.
5. Detalle completo, checklist de salida, respaldos y mantenimiento: **Documentación técnica, secciones 10 y 11**.

## Sprint 7: pedidos a proveedor, logotipo y paleta
Nuevo menú **Pedidos a proveedor** (solo administrador) con tres pestañas:
- **Proveedores:** agregar, editar y eliminar proveedores (nombre, correo, contacto, teléfono y qué insumos surte). Si el proveedor ya tiene pedidos, "eliminar" lo **archiva** para conservar el historial; si tiene pedidos sin recibir, no se deja eliminar.
- **Nuevo pedido:** se elige proveedor, insumos y cantidades (o el botón *Agregar lo que está en reorden*, que sugiere la cantidad para llegar al doble del mínimo), con una nota opcional. Al enviarlo se manda **un correo al proveedor** con cada insumo y su cantidad; sus respuestas llegan al correo del administrador (Reply-To).
- **Pedidos enviados:** historial con estado del correo, *Marcar recibido* y *Cancelar* (avisa al proveedor).
- **Suma al stock:** siempre **automática al enviar** el pedido (queda un movimiento de entrada con el folio PP-0001…). Nunca se suma dos veces. *Marcar recibido* solo cierra el pedido. (La API aún acepta `suma_stock_en: "recepcion"` y `fecha_requerida`, pero la pantalla ya no los ofrece.)
- El correo usa la misma bandeja con reintentos del Sprint 5: si falla el envío, el pedido queda registrado y el administrador puede reintentar.
- Variable opcional `EMPRESA_NOMBRE` (nombre en asunto y firma). Rutas nuevas: `/api/proveedores` y `/api/pedidos-proveedor` (solo admin).
- **Identidad visual:** logotipo en encabezado, inicio de sesión, favicon e ícono de celular; paleta: fondo `#917A79`, cacao `#3F210E` y oliva `#6A6141`.

## Sprint 8: publicar en internet y ajustes
- **Publicación en línea (modo demostración):** `render.yaml` crea en Render el sitio con un solo clic (*Blueprint*); la base de datos es externa en **Neon** (plan gratuito sin caducidad; se pega su `DATABASE_URL` directa, sin `-pooler`) para que dure todo el semestre, ya que la base gratuita de Render se borra a los 30 días. Con `MODO_DEMO=true` el sitio puede estar en internet con **pago y correo simulados** (no se cobra nada) y muestra un aviso en la página. Sin esa variable, el sistema sigue negándose a usar pago o correo simulados en producción. Guía paso a paso: `docs/Guia_Publicar_en_internet`.
- **`npm run start:nube`** (lo usa Render): crea las tablas, carga los datos de ejemplo solo si la base está vacía y crea el administrador con `ADMIN_EMAIL` / `ADMIN_PASSWORD` si aún no hay uno. No crea cuentas de prueba públicas. Si olvidas la contraseña: `ADMIN_REINICIAR=true` (ver `.env.example`).
- **Recetas y costeo:** el botón "Eliminar receta" se reemplazó por **"Eliminar producto"** (borra el producto y su receta; si ya tiene ventas se desactiva para conservar el historial). Se mantiene "Desactivar producto". Ruta nueva: `DELETE /api/admin/productos/:id`.
- **Color de fondo** `#917A79` (siempre claro, sin modo oscuro automático).

## Sprint 9: dirección de entrega y legibilidad
- **Dirección de entrega:** después de la fecha y hora, el cliente escribe código postal, colonia, calle, número exterior, número interior (opcional) y referencias (opcional). Al escribir el código postal se llenan las colonias y el municipio con el catálogo oficial de SEPOMEX para Veracruz (`src/data/cp-veracruz.json`, 2 349 códigos; si el código tiene una sola colonia se elige sola). Si el código no está en el catálogo se escriben colonia y municipio a mano. El servidor valida todo (la colonia debe pertenecer al código postal) y calcula el municipio; la dirección no se exige al cotizar, solo al pagar.
- **Se muestra en:** comprobante y “Mis pedidos” del cliente, tablero y ficha técnica de cocina y administración (con referencias), y en el correo de confirmación. Los pedidos anteriores (sin dirección) siguen funcionando.
- Ruta nueva pública: `GET /api/catalogo/codigo-postal/:cp`. Columnas nuevas `dir_*` en `pedidos` (se agregan solas con `db/schema.sql`).
- **Legibilidad:** el texto de apoyo, títulos y botones que quedan directamente sobre el fondo `#917A79` usan un marrón más oscuro; los mensajes de error y éxito llevan su propio fondo claro. Se revisó el contraste de todas las pantallas con un navegador real.
- **Notificaciones del cliente:** pestaña nueva con globo de “sin leer”. Llega un aviso al confirmarse el pedido y otro en cada cambio de estatus (en preparación, listo, entregado), aunque el correo no esté configurado. Se puede marcar como leída, marcar todas, o abrir el pedido. Rutas: `/api/avisos` (solo cliente). Reutiliza los avisos del correo; columna nueva `leida_en` en `notificaciones`.
- Se retiró el cartel “Sitio de demostración” (el modo de pruebas sigue funcionando igual: pago y correo simulados).

## Probar que todo funciona
**Total verificado con esta versión: 749 pruebas (33 + 70 + 92 + 96 + 84 + 125 + 58 + 72 + 119), todas correctas.** El Sprint 9 se prueba con `npm run test:sprint9` (72). El Sprint 8 se prueba con `npm run test:sprint8` (58) y la interfaz con `npm run test:ui` (112).

- **Sprint 2:** con el servidor corriendo, `SEED_PASSWORD=tu_clave BASE_URL=http://localhost:3000 npm run test:smoke` (33 pruebas: registro, login, roles, catálogo, administración y ataques básicos).
- **Sprint 3:** primero `npm run db:init` (agrega las tablas nuevas) y luego `npm run test:sprint3` (70 pruebas: validaciones, flujo de pago, webhook con firma y pagos simultáneos). No necesita el servidor encendido.

Ambas crean datos de prueba: úsalas **solo en tu base de desarrollo**. La del Sprint 3 los borra y restaura el inventario al terminar.

## Estructura
```
db/schema.sql          Modelo completo de datos (usuarios, insumos, productos, recetas, pedidos, pagos...)
scripts/               init-db.js (crea tablas) y seed.js (datos iniciales)
src/app.js, server.js  Servidor Express
src/middleware/auth.js Verifica token y rol (el rol se lee de la BD en cada petición)
src/routes/            auth.js, catalog.js, admin.js
src/services/pedidos.js Validación del combo, checkout y confirmación de pago (transacción)
src/routes/inventario.js, recetas.js  Inventario con movimientos y alertas; recetas con costeo
src/routes/cocina.js, reportes.js, notificaciones.js  Tablero y estatus; dashboard y reportes; avisos por correo
src/services/notificaciones.js  Bandeja de salida con reintentos
src/mail/             Correo: consola.js, smtp.js, resend.js y brevo.js
src/payments/         Pasarelas: simulado.js y stripe.js
render.yaml, scripts/preparar-nube.js  Publicación en Render (Sprint 8)
src/routes/proveedores.js, pedidosProveedor.js  Proveedores y pedidos de insumos; src/services/compras.js (transacción: pedido + correo + stock)
public/compras.js      Pantalla "Pedidos a proveedor"; logo*.png, favicon.png, apple-touch-icon.png
public/                Pantalla del cliente (app.js) y del personal: personal.js (inventario y recetas), cocina.js (tablero), reportes.js (dashboard y reportes)
```

## API (Sprint 2)
| Método y ruta | Acceso | Descripción |
|---|---|---|
| POST `/api/auth/register` | Público | Crea una cuenta de **cliente** |
| POST `/api/auth/login` | Público | Devuelve token (8 h) y datos del usuario |
| GET `/api/auth/me` | Sesión | Usuario actual |
| GET `/api/catalogo` | Público | Productos y combos activos |
| GET/POST `/api/admin/productos` | Admin | Listar / crear producto (nace inactivo) |
| PUT `/api/admin/productos/:id` | Admin | Editar nombre, descripción y precio |
| PATCH `/api/admin/productos/:id/activo` | Admin | Activar/desactivar (solo si tiene receta) |
| GET/PUT `/api/admin/presentaciones` | Admin | Listar / cambiar precio o estado |
| GET/POST `/api/admin/usuarios` | Admin | Listar / dar de alta personal (cocina, almacen, admin) |
| PATCH `/api/admin/usuarios/:id` | Admin | Cambiar rol o dar de baja (nunca deja al sistema sin admin) |

Las peticiones protegidas llevan el encabezado `Authorization: Bearer <token>`.

## Seguridad aplicada
Contraseñas con bcrypt, consultas parametrizadas (sin inyección SQL), límite de intentos en login/registro, cabeceras de `helmet`, validación de datos en el servidor, secretos solo en `.env`, y el registro público nunca puede crear personal.

## Trabajo futuro
Recuperación de contraseña por correo, reembolsos desde el sistema, costos históricos por pedido y más: ver la **Documentación técnica, sección 13**.


---

## Novedades (versión 1.1.0)

- **Olvidé mi contraseña:** en la pantalla de entrada, "¿Olvidaste tu contraseña?" envía un enlace al correo (vence en 1 hora y sirve una sola vez; solo se guarda su hash; máximo 3 por hora y por cuenta). Al usarlo se cierran las sesiones abiertas. Si el correo no puede enviarse (modo demostración), el administrador sigue pudiendo restablecerla desde la pestaña Usuarios. Límite por IP ajustable con `AUTH_RATE_LIMIT_OLVIDE` (por defecto 5 cada 15 minutos).
- **Dependencias actualizadas:** sin vulnerabilidades conocidas (`npm audit` reporta 0).
- **Sesión más segura:** una consulta lenta hecha con la sesión anterior ya no cierra la sesión nueva justo después de cambiar la contraseña.
- **Servidor lento:** si al abrir el sistema el servidor tarda en responder, se reintenta unas veces y se avisa en pantalla.
- **Pruebas automáticas en GitHub:** `.github/workflows/pruebas.yml` corre todas las pruebas en cada subida y muestra ✓ o ✗ en el repositorio. Usa una base de datos temporal, no la de Neon.
- Pruebas nuevas: `npm run test:sprint10`.
- **Correo por Brevo:** nuevo `MAIL_PROVIDER=brevo` (API por HTTPS), que funciona en Render gratis. Variables: `BREVO_API_KEY` y `MAIL_FROM`.

---

## Novedades (combos, sin cajas y ventas por periodo)

- **Combos en lugar de cajas:** el cliente elige primero el tipo de combo: **Combo Mini** (1 galleta + 1 café americano), **Combo Clásico** (1 cupcake + 1 brownie + 1 café latte), **Combo Grande** (2 cupcakes + 2 brownies + 2 galletas + 2 cafés latte), **Combo Pareja** (1 café latte + 1 té chai + 1 cupcake + 1 brownie) o **Combo personalizado** (cualquier producto y cantidad). Los combos prearmados se piden por cantidad de combos y su precio es la suma de sus productos. Ya no están fijos en el código: el administrador los administra desde **Catálogo y precios → Combos** (ver abajo); los cuatro de ejemplo se cargan una sola vez.
- **El servidor valida el combo:** si se pide un combo prearmado con productos o cantidades que no le corresponden, el pedido se rechaza (`combo_invalido`). Sin indicar combo se toma como personalizado.
- **Sin tamaño de caja:** ya no se pide ni se cobra presentación y no se descuentan cajas del inventario. Los pedidos anteriores conservan su dato.
- **Combo guardado en el pedido:** aparece en el comprobante, en Mis pedidos, en la ficha de cocina y en Reportes (tabla "Ventas por combo").
- **Dashboard con ventas por periodo:** menú con Día (hoy), Semana, Mes, Año, Histórico total, Últimos 30 días y Elegir fechas (dos calendarios desde / hasta). Muestra ventas, pedidos, ticket promedio, utilidad, margen y detalle. API: `GET /api/reportes/ventas-periodo?periodo=hoy|semana|mes|anio|total|ultimos30|rango` (con `desde` y `hasta` para `rango`; solo administrador).
- Pruebas nuevas: `npm run test:combos`.

## Administrar combos (crear, editar, deshabilitar y eliminar)

En **Catálogo y precios → Combos** (solo administrador):

- **+ Nuevo combo:** nombre (3 a 40 caracteres, único), descripción opcional y de 1 a 10 productos con su cantidad (1 a 50). El precio es la suma de sus productos.
- **Editar:** cambia nombre, descripción, productos y cantidades. Los pedidos ya hechos conservan el nombre y la receta con la que se compraron.
- **Deshabilitar / Habilitar:** un combo deshabilitado (o con algún producto inactivo) no se ofrece al cliente y el servidor rechaza pedirlo.
- **Eliminar:** pide confirmación. El historial no se pierde: Reportes lo muestra como “(eliminado)”.
- El **Combo personalizado** es fijo (no se edita ni se elimina). Un producto que está dentro de un combo no puede eliminarse hasta quitarlo del combo.
- Los combos de ejemplo se cargan **una sola vez** (marca en la tabla `ajustes`): si el administrador borra uno, no reaparece al reiniciar.

| Ruta | Quién | Para qué |
|---|---|---|
| GET `/api/admin/combos` | Administrador | Lista todos (también deshabilitados) con contenido, precio y estado |
| POST `/api/admin/combos` | Administrador | Crea un combo |
| PUT `/api/admin/combos/:id` | Administrador | Edita nombre, descripción y productos |
| PATCH `/api/admin/combos/:id/activo` | Administrador | Habilita o deshabilita |
| DELETE `/api/admin/combos/:id` | Administrador | Elimina |

Pruebas: `npm run test:combos-admin`.

## Pasarela de pago simulada con tarjeta

La pantalla de pago (`/pago-simulado.html`) pide **nombre del titular, número de tarjeta, vencimiento y CVV**, valida los datos como una pasarela real (número con 13 a 19 dígitos y verificación Luhn, fecha MM/AA no vencida, CVV de 3 dígitos o 4 en American Express) y avisa claramente que es una simulación: **no se cobra nada**.

| Tarjeta de prueba | Resultado |
|---|---|
| 4242 4242 4242 4242 | Pago aprobado (Visa) |
| 5555 5555 5555 4444 | Pago aprobado (Mastercard) |
| 4000 0000 0000 0002 | Rechazada por el banco (se puede reintentar) |
| 4000 0000 0000 9995 | Fondos insuficientes (se puede reintentar) |

Usa cualquier nombre, un vencimiento futuro (p. ej. 12/30) y un CVV de 3 dígitos. **El número completo y el CVV nunca se guardan**: del pago solo queda la marca y los últimos 4 dígitos (p. ej. “Visa •••• 4242”). En producción real esta pantalla se sustituye por Stripe (`PAYMENT_PROVIDER=stripe`).

## Pedidos para el mismo día

Ya se puede pedir para hoy. Para evitar horarios imposibles, en los pedidos de hoy solo se ofrecen las horas que falten **al menos 1 hora** (tiempo de preparación; los horarios anteriores aparecen deshabilitados). Se ajusta en `.env` / Render con `MIN_HOURS_AHEAD` (horas) y `MIN_DAYS_AHEAD` (0 = permitir hoy, 1 = exigir mínimo un día). Pruebas: `npm run test:mismo-dia`.

## Ficha de cocina por producto

Al tocar un pedido en el tablero, la ficha muestra **Ingredientes por producto** (p. ej. “2 × Galleta” con su receta, “1 × Brownie” con la suya), y un desplegable con el **total de ingredientes del pedido**.


## Cambios de la versión 2.0 (observaciones del maestro)

**Periodo único en reportes y dashboard.** Todos los reportes (Ventas, Pedidos por estatus) y el Dashboard usan el mismo menú: *Día (hoy), Semana, Mes, Año, Últimos 30 días, Histórico total y Elegir fechas*. El calendario (Desde/Hasta) solo aparece al elegir «Elegir fechas…» y se aplica con el botón *Aplicar*. Existencias es una foto del inventario y no usa periodo. En la API: `?periodo=hoy|semana|mes|anio|ultimos30|total|rango` (con `desde` y `hasta` si es `rango`).

**Anticipación de 1 hora.** Para pedidos del mismo día se exige 1 hora (`MIN_HOURS_AHEAD=1`).

**Caja de un solo tamaño.** Ya no hay caja chica/mediana/grande: existe un único insumo **Caja** (en inventario y proveedores). Al actualizar, las existencias de las tres cajas se suman automáticamente en «Caja» y las anteriores quedan archivadas (el historial se conserva).

**Cotización y gastos.** Al pedir a un proveedor cada renglón lleva su precio unitario (se sugiere el último costo del insumo y se puede cambiar) y el total se calcula en pantalla. El pedido enviado cuenta como **gasto del día** (Dashboard y Reportes de ventas, que ahora muestran utilidad bruta − gastos de compras). Un pedido cancelado deja de contar.

**Almacén solicita, el administrador aprueba.** Almacén puede hacer *solicitudes de reabastecimiento*; quedan «Por aprobar», no mandan correo, no suman stock y no son gasto. Solo el administrador puede **aprobar** (se envía el correo, suma stock y cuenta como gasto), **rechazar** (con motivo), marcar como recibido o cancelar. El administrador sigue pudiendo comprar directo.

**Ticket de compra.** En el tablero de pedidos (cocina y administración), la ficha de cada pedido tiene el botón «Imprimir ticket de compra» (folio, cliente, partidas, total y pago con solo los últimos 4 dígitos de la tarjeta).

**Aviso de privacidad.** Página `public/privacidad.html`. Al crear cuenta hay que marcar «Acepto el Aviso de privacidad» (el servidor lo exige); los clientes que ya tenían cuenta ven una ventana para aceptarlo antes de comprar. Se guarda la versión aceptada y la fecha (`usuarios.privacidad_version`, `privacidad_aceptada_en`). Si cambias el texto, sube `VERSION` en `src/services/privacidad.js` y todos lo aceptarán de nuevo. Pruebas: `npm run test:sprint11`.

### Revisión de cifrado y protección de datos

| Dato | Cómo se protege |
|---|---|
| Contraseñas | Hash **bcrypt** (costo 12), irreversible; nunca se guardan ni se devuelven en texto |
| Enlaces para recuperar contraseña | Solo se guarda su hash SHA-256; caducan y son de un solo uso |
| Sesiones | JWT firmado con `JWT_SECRET`, caduca a las 8 h y se invalida al cambiar contraseña |
| Tarjeta de pago | El número y el CVV **no se guardan**: solo marca y últimos 4 dígitos |
| Datos personales (nombre, correo, teléfono, dirección) | Se guardan como texto en PostgreSQL; protegidos por el cifrado en reposo del proveedor de base de datos (Neon) y por el acceso por rol |
| Conexión | HTTPS hacia el navegador; SSL hacia la base de datos |

Mejoras posibles (no incluidas): cifrar a nivel de campo nombre/teléfono/dirección con una llave propia, y activar la verificación del certificado SSL de la base de datos.


## Cambios de la versión 2.1

- **Reportes de ventas:** se quitó el selector «Agrupar por»; la tabla se agrupa sola (por día, semana o mes) según qué tan largo sea el periodo.
- **Costo unitario por proveedor:** al agregar o editar un proveedor, cada insumo que surte lleva su costo unitario (se sugiere el del inventario y es obligatorio). La cotización de pedidos y solicitudes toma ese costo; si el proveedor no surte ese insumo usa el costo del inventario, y en cada renglón se puede ajustar.
- **Mi cuenta (derechos ARCO, punto 6 del aviso):** *Acceso* (ver tus datos y la versión del aviso aceptada), *Rectificación* (cambiar nombre, correo —pide contraseña— y contraseña), *Cancelación/Oposición* (eliminar la cuenta: se anonimiza a la persona, se borran tarjetas, avisos, direcciones y dedicatorias, y se conserva solo el registro de ventas; no se puede con pedidos sin entregar) y **Mis tarjetas** (guardar o eliminar; se guarda solo marca, últimos 4, titular y vencimiento, nunca el número completo ni el CVV). Al pagar se puede usar una tarjeta guardada (solo se pide el CVV) o guardar la nueva.
- **Aviso de privacidad** versión 2026-11.2: ya no menciona el teléfono del cliente (el registro tampoco lo guarda) y el punto 6 explica cómo ejercer cada derecho en «Mi cuenta». Como cambió, quienes ya aceptaron la versión anterior lo aceptan de nuevo.

---

## ComboWeb Decisiones (proyecto de comboweb-decisiones)

Es ComboWeb App más la pestaña **Toma de decisiones** del administrador, con dos partes:

### 1. Pantalla en Vue.js (solo la parte gráfica)
- El código fuente está en `vue-decisiones/` (Vue 3 + Vite, sin otras librerías de interfaz ni de gráficas). Es una capa **delgada**: solo dibuja la pantalla y pide todo al servidor.
- **Todo lo importante vive en el servidor Node:** los seis criterios de decisión (`src/services/decisiones.js`), las cifras de "Situación actual" por periodo (`GET /api/decisiones/situacion`), el almacén de datos, la generación de los ARFF y el análisis con Weka. Quien lea el código del navegador solo ve la interfaz, no los algoritmos ni los datos.
- Ya viene **compilado** en `public/decisiones-vue/`; el servidor lo entrega tal cual (plantillas precompiladas, sin `eval`, compatible con la política de seguridad CSP de helmet).
- La pestaña del sistema (`public/decisiones.js`) la muestra dentro de un marco de la misma página y reutiliza la sesión del administrador.
- Si cambias algo del código de Vue, vuelve a compilar:  `npm run vue:compilar`  (requiere internet la primera vez; deja el resultado en `public/decisiones-vue/`).
- Nota: un framework no oculta el código (el navegador siempre recibe la pantalla). Lo que protege el sistema es lo que está en el servidor: sesiones, permisos por rol, validaciones y cálculos.
- **Periodo de análisis (un solo menú para toda la pantalla):** últimos 30 días, trimestral (90), semestral (180) y anual (365). El servidor acepta solo esos cuatro valores (`src/services/periodo.js`). El periodo elegido se aplica a la **Situación actual**, a las **matrices de decisión**, al **Almacén de datos** y a **Weka** (archivos ARFF y análisis), así que cada periodo produce análisis distintos.
- **Dashboard:** es el de ComboWeb App (ventas del día, ganancias, gastos de compras, periodo común, etc.); la pantalla de decisiones lo enlaza desde «Situación actual».

### Weka con Java (integrado)
- El servidor Node genera el ARFF y lanza un programa Java (`java/src/AnalisisWeka.java`) que usa la **librería de Weka**: ZeroR (línea base), J48 y Naive Bayes para clases nominales; ZeroR, Regresión lineal y REPTree para la clase numérica, con validación cruzada de 10 particiones. Los resultados aparecen en la pestaña **Weka** con el botón «Analizar con Weka»: hallazgos en palabras, gráficas (por combo, por día, por proveedor y comparación de algoritmos) y una explicación de qué hace Weka, qué significa cada número (aciertos, kappa, error típico, correlación) y cómo ayuda a decidir. Los archivos descargados llevan el periodo en el nombre (`combo_temporada_trimestral.arff`).
- En `proveedor` se excluye `dias_entrega` del análisis (define directamente la clase `puntual`; incluirla daría 100 % engañoso).
- Si el servidor no tiene Java o la librería, el botón no aparece y la descarga de ARFF sigue funcionando.
- **En la nube (Render)** hace falta la imagen Docker del `Dockerfile` (Node 22 + Java 17 + Weka 3.8.6). Una sola JVM a la vez, con `-Xmx192m` (`WEKA_XMX`). API (solo administrador): `GET /api/warehouse/weka-java/estado` y `POST /api/warehouse/weka-java/:id`.
- **En tu computadora:** instala Java 17 o superior y coloca `weka.jar` (y `mtj.jar`, `core.jar`, `arpack_combined.jar`) en `java/lib/`; compila con `javac -cp "java/lib/*" -d java/clases java/src/AnalisisWeka.java`. (Weka se distribuye con licencia GPL.)

### 2. Toma de decisiones
- 3 casos (combo de temporada, producción diaria, proveedor) con matriz de pagos editable. Los números **se calculan con las ventas y compras reales del periodo elegido** (`src/services/decisiones-datos.js`); si no hay datos suficientes se muestran los de ejemplo y la pantalla lo avisa.
- Los combos son los de ComboWeb App: Combo Mini, Combo Clásico, Combo Grande, Combo Pareja y Combo personalizado (se editan en Catálogo y precios → Combos).
- 6 criterios: Maximin, Maximax, Laplace, Hurwicz (α), Savage y VME, más el consenso entre ellos.
- "Guardar como mis datos" guarda la matriz editada; "Volver a los datos de ejemplo" la restaura.
- Las decisiones se registran con la matriz, lo que decía cada criterio y el periodo analizado.
- API (solo administrador): `/api/decisiones/*` (`/casos?periodo=` y `/situacion?periodo=`).

### 3. Data warehouse (esquema de estrella en PostgreSQL, schema `dw`)
- Hechos: `dw.fact_ventas` (una fila por pedido entregado). Dimensiones: `dw.dim_fecha` y `dw.dim_combo` (los combos de la app, leídos de la base de datos).
- ETL: extrae de `pedidos`, `pedido_items` y `movimientos_inventario`, clasifica cada pedido por su combo y carga. Se puede repetir sin duplicar y se vuelve a sincronizar solo si deja de coincidir con el sistema.
- Las ventas de demostración (12 meses, con temporadas) se registran como **pedidos reales entregados** de un cliente inactivo (`ventas.demo@encombo.test`), por eso Dashboard, Reportes y Toma de decisiones muestran los mismos números. Se cargan solas al preparar la nube; `VENTAS_DEMO=false` las desactiva. Comandos: `npm run ventas-demo` y `npm run ventas-demo:quitar`.
- Panel con indicadores del periodo, ventas por combo, conciliación con Reportes y "Exportar para Power BI" (3 CSV).
- API (solo administrador): `/api/warehouse/*` (`/resumen?periodo=`, `/weka?periodo=`, `/weka-java/:id?periodo=`).

### 4. Protección del código en el navegador
- El servidor entrega los `.js` y `.css` de `public/` minificados (esbuild), sin comentarios ni mapas de código (`src/middleware/minificar.js`). `npm run test:proteccion` lo comprueba.
- Aun así, lo que llega al navegador siempre se puede ver con F12: la protección real está en el servidor (sesiones, permisos por rol, validaciones, cálculos) y en mantener el repositorio privado.

### Pruebas
`npm run test:decisiones`, `npm run test:warehouse`, `npm run test:weka`, `npm run test:proteccion`, `npm run test:ui` y las anteriores. La prueba de la pantalla Vue en un navegador real es `npm run test:vue` (necesita `npm i --no-save playwright && npx playwright install chromium`).


---

