# Asilo Digital · Networking

Versión independiente para Vercel de la experiencia de [NetWorking](https://github.com/josevivass/NetWorking). Usa Vercel Functions y PostgreSQL de Supabase. La app maneja varios eventos: cada uno tiene su URL, su marca, sus asistentes, sus conexiones, sus misiones y sus estadísticas. Quien se registra con Google conserva su perfil y solo confirma su gafete en el siguiente evento.

## Primera publicación desde el Mac

Necesitas Node 24, npm, Git, GitHub CLI, OpenSSL, Vercel CLI y una cuenta de Vercel. Revisa que el ámbito activo de Vercel sea el correcto y que el nombre networking-asilo esté disponible para un proyecto nuevo. [Vercel Hobby](https://vercel.com/docs/plans/hobby) está limitado a uso personal no comercial.

Antes de publicar crea un proyecto en [Supabase](https://supabase.com) y copia la cadena de conexión del **Session pooler** (Project Settings → Database → Connection string, puerto 5432). Para el acceso con Google crea un **Client ID** de tipo "Aplicación web" en [Google Cloud](https://console.cloud.google.com/apis/credentials) y agrega el dominio de producción a los orígenes autorizados.

Desde la carpeta del proyecto ejecuta `bash publicar.sh`. El script instala las dependencias, prepara el lector de QR y prueba las rutas con PostgreSQL embebido en memoria. Crea o reutiliza el repositorio privado `jd-parra/networking-asilo`, sube main y publica en Vercel. Solicita `DATABASE_URL` si no existe y avisa si falta `GOOGLE_CLIENT_ID`; súbelas con `vercel env add <nombre> production --sensitive`. El script no contrata planes de pago. Para actualizar, guarda los cambios en main y ejecuta el mismo script.

Usa siempre el dominio de producción de Vercel en la TV y los gafetes. Las URL temporales de cada despliegue tienen cookies distintas. La contraseña del operador se genera en `.env.admin` y se sube a Vercel como secreto de producción. Guarda una copia en tu gestor de contraseñas. No la subas a Git. En el Mac copia la clave con `cut -d= -f2 .env.admin | tr -d '\n' | pbcopy`.

## Eventos y enlaces

Cada evento vive bajo `/e/<slug>`:

| Ruta | Uso |
| --- | --- |
| `/` | Lista pública de eventos en vivo |
| `/control` | Panel del organizador: crear eventos, editar marca y ver totales |
| `/e/<slug>/registro` | Crear o recuperar el gafete en el mismo navegador |
| `/e/<slug>/control` | Administrar la ronda del evento |
| `/e/<slug>/tv` | Ver las instrucciones, el Top 4 y los patrocinadores |
| `/e/<slug>/qr` | Proyectar el QR vertical |
| `/e/<slug>/ranking` | Mostrar el ranking horizontal |
| `/e/<slug>/ranking-vertical` | Mostrar el ranking vertical |

Las rutas antiguas sin `/e/<slug>` redirigen al evento en vivo más reciente, así los QR impresos de eventos anteriores siguen funcionando.

## Día del evento

- Abre `/control` con el usuario `admin` y la clave del operador. Crea el evento (nombre, slug y fecha), ajusta su marca (color, lema, logo, patrocinadores y aliados) y ponlo **En vivo**. Entra a **Control** y pulsa **Abrir TV del evento**; activa sonido y pantalla completa. La vista directa está en `/e/<slug>/tv`.
- Comparte únicamente el enlace del evento o el QR que aparece en la TV. Cada persona se registra desde `/e/<slug>/registro`: puede entrar con Google (su perfil se reutiliza en eventos futuros) o seguir como invitada con la cookie del navegador. Pulsa **Escanear QR** para leer el gafete con la cámara o desde una foto. Confirma con **Enviar solicitud**. Cuando el destinatario guarda el contacto, ambos ganan un punto. En caso de empate cuenta quién llegó antes a esa puntuación y luego el orden de registro.
- WhatsApp es opcional y se puede desactivar por evento. Solo los contactos confirmados reciben el número. Borrarlo en el gafete no retira copias que otros hayan guardado.
- El panel de control muestra estadísticas: asistentes, conexiones confirmadas y pendientes, cuántos entraron con Google, conexiones por hora, profesiones frecuentes y cuántos completaron la misión. **Descargar asistentes** exporta un CSV sin teléfonos.
- **Reiniciar conexiones** elimina solicitudes y conexiones del evento, conserva gafetes y números. **Cerrar** el evento bloquea registros y conexiones nuevas sin borrar la data; el evento queda disponible para consulta.

## Desarrollo y límites

Ejecuta `npm install`, `npm test` y `npm run build`. Para `npm run dev` configura DATABASE_URL de una base PostgreSQL de desarrollo y ADMIN_PASSWORD con al menos 16 caracteres ASCII; GOOGLE_CLIENT_ID es opcional (sin él el botón de Google no aparece). No reutilices los datos de producción. La primera petición de datos inicializa las tablas. Las consultas de los teléfonos se pausan al ocultar la pestaña.

Para migrar el evento histórico de Neon ejecuta `SOURCE_URL=<neon> TARGET_URL=<supabase> node scripts/migrar-neon.mjs <slug> <nombre> <fecha>`. Las personas del evento viejo conservan su cookie de sesión, así su gafete sigue abriendo desde la ruta nueva.

Revisa el consumo de Vercel y Supabase antes de una ronda grande. Cierra las pantallas al terminar. La cámara requiere HTTPS o localhost y permiso del usuario.

## Luma

Cada evento puede tener su propia llave de Luma. Se pega en `/control`, se guarda cifrada con `SECRETS_KEY` (variable de Vercel; si cambia, hay que volver a pegar las llaves) y permite vincularlo a un evento de ese calendario. El gafete pide entonces el correo y registra a la persona en Luma, sin enviarle correo y sin modificar a quien ya estaba inscrito. Si Luma falla, el gafete se crea igual y el envío queda pendiente en el control del evento. La API de Luma no permite marcar el check-in.
