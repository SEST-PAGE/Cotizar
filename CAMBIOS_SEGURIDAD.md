# Cambios de seguridad — Cotizar

## ⚠️ Antes de desplegar (obligatorio)

1. **Configura en Cloudflare Pages → Settings → Environment variables** (ver `.dev.vars.example`):
   `JWT_SECRET` (≥ 32 car.), `ADMIN_SECRET` (≥ 16 car.), `DATABASE_URL`.
   Sin ellas la API **falla cerrado** (ya no existen valores por defecto).
2. **Rota ambos secretos** aunque ya estuvieran definidos: los valores por defecto antiguos
   (`secreto-dev-cambiame`, `reset-secreto-123`) estuvieron en el código y deben considerarse públicos.
   Cambiar `JWT_SECRET` cierra todas las sesiones activas.
3. **Audita los administradores** (el registro permitía autoasignarse `rol: admin`):
   ```sql
   SELECT id, nombre, email, rol, permisos, creado_en
   FROM usuarios WHERE rol='admin' OR permisos='admin' ORDER BY creado_en;
   ```
   Degrada o desactiva (`UPDATE usuarios SET rol='vendedor', permisos='vendedor' WHERE id=…`) los que no reconozcas.
4. Revisa también: cotizaciones/clientes/notas de cuentas sospechosas y precios de `materiales`
   (cualquier usuario podía editarlos).
5. Cuentas con hash antiguo `$2…` (bcrypt) no pueden iniciar sesión (era así antes también):
   restablécelas con `POST /api/auth/reset-password`.
6. Si usas la app nativa, publica la nueva versión: el frontend cambió (librerías locales, escape de HTML).

## Vulnerabilidades corregidas

| # | Problema | Corrección |
|---|----------|-----------|
| 1 | Registro permitía `rol:"admin"` | El rol nunca se lee de la petición. El primer usuario del sistema es admin; el resto, vendedor. Opcional: `CODIGO_INVITACION` / `REGISTRO_ABIERTO=false`. Límite de 10 registros/hora por IP |
| 2 | `JWT_SECRET` por defecto | Obligatoria, ≥ 32 car.; si falta, falla cerrado |
| 3 | `ADMIN_SECRET` por defecto → reset de cualquier contraseña | Obligatoria, ≥ 16 car., comparación en tiempo constante, límite de intentos, invalida sesiones del usuario |
| 4 | `/api/diagnostico` público | Solo administradores; ya no muestra hashes ni formatos |
| 5 | XSS almacenado (≈100 puntos de `innerHTML`) | `esc()` ahora escapa `& < > " '`; ~100 interpolaciones de datos de usuario escapadas; `onclick` de etiquetas usa literal JS seguro (`jsq`); `resaltar()` escapa antes de marcar |
| 6 | Cualquier usuario creaba/editaba materiales y precios | `POST`/`PUT`/`DELETE` solo admin (UI oculta los botones a vendedores) |
| 7 | `precio_costo` y margen visibles a vendedores vía API | Solo se devuelven a administradores |
| 8 | Cotización compartida era editable por terceros | Compartir = solo lectura. Editar/borrar solo el dueño |
| 9 | IDOR: `cliente_id` de otro usuario en una cotización exponía sus datos | Se valida que el cliente sea propio o esté compartido con ese usuario |
| 10 | Totales/IVA/descuento/estado sin validar | Validación y rangos en servidor; totales calculados siempre en servidor; `estado` limitado al enum |
| 11 | Números de cotización con `Math.random()` (colisiones) | Secuencia de PostgreSQL (`cotizacion_seq`) |
| 12 | Cotización + ítems en consultas separadas (datos huérfanos) | Una sola sentencia atómica (CTE) para crear/editar/borrar |
| 13 | Tokens de 1 año, sin revocación, rol confiado del token | 30 días; en cada petición se valida contra la BD (cuenta activa, rol vigente, `token_version`); cambiar contraseña invalida sesiones; algoritmo HS256 fijado |
| 14 | Fuerza bruta en login / enumeración de usuarios | 5 fallos/15 min por email y 30 por IP → 429; mismo error y mismo coste para usuario inexistente; se eliminó el mensaje "formato antiguo" |
| 15 | Contraseña mínima de 6 | Mínimo 8 (servidor y formulario) |
| 16 | `GET /api/users?todos=1` filtraba cédula, email y ajustes de todos | No-admin solo ve id/nombre de los demás |
| 17 | `compartir_con` y `modulos_config` sin validar | Se sanean (enteros únicos / booleanos conocidos) |
| 18 | `err.message` devuelto al cliente | Errores genéricos; detalle solo en logs |
| 19 | CORS `*` | Lista blanca (`_middleware.js`): sitio, app Capacitor y `ALLOWED_ORIGINS` |
| 20 | Service Worker cacheaba `/api/*` sin distinguir usuario | Las llamadas a la API solo van por red; caché `v1.3` |
| 21 | Scripts de CDN sin integridad (unpkg/cdnjs) | Alojados en `public/vendor/` (mismas versiones) |
| 22 | Sin cabeceras de seguridad | `_headers`: CSP, anti-clickjacking, HSTS, nosniff, Referrer/Permissions-Policy |
| 23 | IDs no numéricos → 500; `LIKE` con comodines; `limit` sin tope | Validación estricta de IDs, escape de comodines, `limit` ≤ 500 |
| 24 | Migraciones `ALTER TABLE` en cada petición | Se ejecutan una vez por instancia (`ensureSchema`) |
| 25 | `schema.sql` con 17 sentencias inválidas (`);` antes de `ON CONFLICT`) y comentario de "admin por defecto" falso | Corregido |
| 26 | Faltaba `src/api` (solo había código compilado) | Reconstruido; `npm run build` regenera `functions/api/` |

## Limitaciones conocidas (decisiones de diseño, no corregidas)

- **Token en `localStorage`**: si en el futuro aparece otro XSS, es robable. Lo ideal es una cookie `HttpOnly`
  (requiere rediseñar el flujo de sesión). Mitigado con escape + CSP (`connect-src`/`img-src` limitan la exfiltración).
- **CSP con `'unsafe-inline'`**: el frontend usa ~cientos de `onclick="…"`. Migrarlos a `addEventListener` permitiría una CSP estricta.
- **PBKDF2 a 100 000 iteraciones**: es el máximo que permite Cloudflare Workers (OWASP recomienda más; el límite es de la plataforma).
- **Bloqueo por email**: un atacante puede bloquear 15 min a una víctima enviando intentos fallidos (compromiso aceptado frente a fuerza bruta).
- Con `compartir_con` vacío, "compartir" significa *con todos los usuarios registrados*. Si el registro es abierto,
  usa `CODIGO_INVITACION` o `REGISTRO_ABIERTO=false`.

## Recuperar contraseña

- **Por correo**: `POST /api/auth/forgot-password` envía un código (vence en 15 min). Necesita `BREVO_API_KEY` y `CORREO_REMITENTE`.
  En Brevo hay que desactivar el bloqueo de IP para las claves API: las peticiones salen de IP cambiantes de Cloudflare
  y Brevo lo activa solo después de un tiempo.
- **Por el administrador principal**: botón "Dar código" en Usuarios (vence en 24 h). Funciona sin servicio de correo.
- `POST /api/auth/recover-password` cambia la contraseña. Código de 8 dígitos, un solo uso, 5 intentos, guardado como hash;
  al usarlo se cierran las sesiones abiertas de ese usuario.

## Desarrollo

```bash
npm install
npm run build   # src/api/** → functions/api/**  (commitea ambos)
```
El código fuente del backend está en `src/api/`; **no edites `functions/api/` a mano**.
