# Publicar la versión con Vue + Weka (Java) en Render

Esta versión necesita **Docker** porque el servidor debe tener Java instalado. El servicio actual (Node) no puede
ejecutar Java, así que se crea un servicio nuevo y, cuando funcione, se borra el viejo.

## 1. Subir el código a GitHub (en una rama aparte)
1. En tu copia local del repositorio **borra** estas carpetas: `public/decisiones-ng` y `angular-decisiones`.
2. Descomprime encima el zip de esta actualización.
3. Crea una rama nueva, por ejemplo `vue-java`, y sube los cambios a esa rama (así `main` sigue funcionando).

## 2. Crear el servicio nuevo en Render (cuenta de decisiones)
1. **New → Web Service** → elige el repositorio → rama `vue-java`.
2. **Language / Runtime: Docker** (Render detecta el `Dockerfile`). Plan: **Free**. Región: la misma de siempre.
3. **Health Check Path:** `/`
4. **Environment variables** (las mismas del servicio anterior):
   - `DATABASE_URL` (la de Neon), `ADMIN_EMAIL`, `ADMIN_PASSWORD`
   - `JWT_SECRET` (cualquier texto largo y aleatorio, mínimo 32 caracteres)
   - `NODE_ENV=production`, `MODO_DEMO=true`, `PAYMENT_PROVIDER=simulado`, `MAIL_PROVIDER=consola`
   - `TRUST_PROXY=1`, `DATABASE_SSL=true`
   - `WEKA_XMX=192m` (memoria máxima de Java; si el análisis falla por memoria, prueba `160m`)
5. **Create Web Service.** La primera construcción tarda varios minutos (descarga Weka y Java).

## 3. Comprobar
- Entra como administrador → Toma de decisiones:
  - El menú **Periodo** (30 días, trimestral, semestral, anual) cambia las cifras.
  - En la pestaña **Weka** aparece el botón **Analizar con Weka** junto a «Descargar ARFF».
  - Si no aparece, la pestaña muestra el motivo (por ejemplo, que Java no está instalado).
- En los *Logs* de Render no debe haber errores de memoria (`OOM`) al pulsar «Analizar con Weka».

## 4. Cambiar UptimeRobot y borrar el servicio viejo
1. En UptimeRobot, cambia la URL del monitor a la del servicio nuevo (la raíz, sin `/api/salud`).
2. Cuando todo funcione, borra el servicio anterior para no gastar horas gratuitas (en una misma cuenta se
   comparten 750 horas al mes entre todos los servicios).

## Si algo sale mal
- La construcción falla al descargar Weka (Maven): vuelve a intentar con *Manual Deploy → Clear build cache & deploy*.
- Se queda sin memoria al analizar: baja `WEKA_XMX` o usa el plan de pago más barato.
- Para volver a la versión anterior basta con no borrar el servicio viejo hasta terminar la comprobación.
