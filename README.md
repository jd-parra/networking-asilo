# Asilo Digital · Networking

Versión independiente para Vercel de la experiencia de [NetWorking](https://github.com/josevivass/NetWorking). Usa Vercel Functions y PostgreSQL de Neon. El evento arranca vacío. Los perfiles, contactos y puntos permanecen en Neon aunque cierres la terminal o apagues el Mac.

## Primera publicación desde el Mac

Necesitas Node 24, npm, Git, GitHub CLI, OpenSSL, Vercel CLI y una cuenta de Vercel. Revisa que el ámbito activo de Vercel sea el correcto y que el nombre networking-asilo esté disponible para un proyecto nuevo. [Vercel Hobby](https://vercel.com/docs/plans/hobby) está limitado a uso personal no comercial.

Desde la carpeta del proyecto ejecuta `bash publicar.sh`. El script instala las dependencias, prepara el lector de QR y prueba las rutas con PostgreSQL embebido en memoria. Crea o reutiliza el repositorio privado `jd-parra/networking-asilo`, sube main y publica en Vercel. Solicita el plan gratuito de Neon si aún no existe DATABASE_URL. Puede aparecer una solicitud para iniciar sesión o aceptar las condiciones de la integración. El script no contrata planes de pago. Para actualizar, guarda los cambios en main y ejecuta el mismo script.

Usa siempre el dominio de producción de Vercel en la TV y los gafetes. Las URL temporales de cada despliegue tienen cookies distintas. La contraseña del operador se genera en `.env.admin` y se sube a Vercel como secreto de producción. Guarda una copia en tu gestor de contraseñas. No la subas a Git. En el Mac copia la clave con `cut -d= -f2 .env.admin | tr -d '\n' | pbcopy`.

## Enlaces del evento

| Ruta | Uso |
| --- | --- |
| `/registro` | Crear o recuperar el gafete en el mismo navegador |
| `/control` | Administrar la ronda |
| `/tv` | Ver las instrucciones, el Top 4 y los patrocinadores |
| `/qr` | Proyectar el QR vertical |
| `/ranking` | Mostrar el ranking horizontal |
| `/ranking-vertical` | Mostrar el ranking vertical |

Los enlaces anteriores con extensión HTML siguen disponibles. Los QR personales antiguos y nuevos se pueden escanear desde el gafete.

## Día del evento

- Abre `/control` con el usuario `admin` y la clave del operador. Pulsa **Abrir TV del evento** y activa sonido y pantalla completa. La vista directa está en `/tv`.
- Comparte únicamente la raíz de la URL o el QR que aparece en la TV. Cualquier persona con el enlace puede registrarse. Cada persona debe seguir usando el mismo navegador y conservar sus cookies. Pulsa **Escanear QR** para leer el gafete con la cámara o desde una foto. Confirma con **Enviar solicitud**. El lector procesa la imagen en el dispositivo. Cuando el destinatario guarda el contacto, ambos ganan un punto. En caso de empate cuenta quién llegó antes a esa puntuación y luego el orden de registro.
- WhatsApp es opcional. Solo los contactos confirmados reciben el número. Borrarlo en el gafete no retira copias que otros hayan guardado.
- **Reiniciar conexiones** elimina solicitudes y conexiones, conserva perfiles y números. Usa una base vacía y exclusiva de este proyecto para cada evento independiente.
- Comprueba el registro y el intercambio con dos navegadores independientes y al menos un móvil con el Wi-Fi desactivado. El panel debe mostrar una conexión, dos participantes y una sola corona.

## Desarrollo y límites

Ejecuta `npm install`, `npm test` y `npm run build`. Para `npm run dev` configura DATABASE_URL de una base PostgreSQL de desarrollo y ADMIN_PASSWORD con al menos 16 caracteres ASCII. No reutilices los datos de producción. La primera petición de datos inicializa las tablas. Las consultas de los teléfonos se pausan al ocultar la pestaña.

Revisa el consumo de Vercel y Neon antes de una ronda grande. Cierra las pantallas al terminar. La cámara requiere HTTPS o localhost y permiso del usuario.
