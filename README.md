# Asilo Digital · Networking

Versión independiente para Cloudflare Workers de la experiencia de [NetWorking](https://github.com/josevivass/NetWorking). Usa un Durable Object con SQLite. El evento arranca vacío. Los perfiles, contactos y puntos permanecen en Cloudflare aunque cierres la terminal o apagues el Mac.

## Primera publicación desde el Mac

Necesitas Node 22.16 o posterior, npm, Git, GitHub CLI, OpenSSL y una cuenta de Cloudflare con Workers Free. Desde la carpeta del proyecto ejecuta `bash publicar.sh`. El script comprueba la cuenta de GitHub, instala dependencias, ejecuta las pruebas y valida el paquete. Crea o reutiliza el repositorio privado `jd-parra/networking-asilo`, sube main y publica el Worker `networking-asilo` en la cuenta de Cloudflare que autorices. Selecciona una cuenta donde ese nombre esté libre en la primera publicación.

La primera vez, completa el inicio de sesión en el navegador y activa el subdominio gratuito workers.dev si se solicita. Usa la URL que imprime Wrangler. Para actualizar, guarda los cambios en main y ejecuta el mismo script. Subir cambios a GitHub por sí solo no actualiza el sitio.

La clave del operador se genera en `.env.admin` y se sube como secreto a Cloudflare. Guarda una copia en tu gestor de contraseñas. No la compartas ni la subas a Git. Una copia nueva del repositorio sin ese archivo generará una clave nueva al publicar. En el Mac copia la clave con `cut -d= -f2 .env.admin | tr -d '\n' | pbcopy`.

## Día del evento

- Abre `/monitor.html` con el usuario `admin` y la clave del operador. Pulsa **Abrir TV del evento** y activa sonido y pantalla completa. La vista directa está en `/pantalla.html?vista=tv`.
- Comparte únicamente la raíz de la URL o el QR que aparece en la TV. Cualquier persona con el enlace puede registrarse. Cada persona debe seguir usando el mismo navegador y conservar sus cookies. El QR del gafete abre una solicitud. Cuando el destinatario guarda el contacto, ambos ganan un punto. En caso de empate cuenta quién llegó antes a esa puntuación y luego el orden de registro.
- WhatsApp es opcional. Solo los contactos confirmados reciben el número. Borrarlo en el gafete no retira copias que otros hayan guardado.
- **Reiniciar conexiones** elimina solicitudes y conexiones, conserva perfiles y números. Para separar otro evento cambia el nombre de la instancia en `src/router.js` y vuelve a publicar. Los datos de la instancia anterior siguen en Cloudflare.
- Comprueba el registro y el intercambio con dos navegadores independientes y al menos un móvil con el Wi-Fi desactivado. El panel debe mostrar una conexión, dos participantes y una sola corona.

## Desarrollo y límites

Ejecuta `npm install`, `npm test` y `npm run dev`. Para desarrollo agrega una variable ADMIN_PASSWORD de al menos 16 caracteres ASCII en `.dev.vars`. No uses la clave del evento. La base local de Wrangler es independiente.

Los teléfonos reciben avisos mediante WebSockets y actualizan el perfil al volver a la página. El panel y la TV consultan el marcador periódicamente. Cierra las pantallas después del evento. Superar los [límites gratuitos de Workers](https://developers.cloudflare.com/workers/platform/pricing/) o [Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/) puede interrumpir el servicio. No se configura un plan de pago.
