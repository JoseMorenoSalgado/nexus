# Nexus: error HTTP 400 en imágenes de portada

## Evidencia
El editor de la página de inicio mostró **«No se pudo cargar la imagen. (HTTP 400)»** después de que un fallo anterior devolviera HTML en vez de JSON. Como el endpoint de Nexus emite un JSON en sus respuestas 400, un 400 genérico sin JSON puede indicar una respuesta antes del handler (reverse proxy / WAF) o una capa no cubierta por la aplicación. No se puede confirmar la causa precisa sin el registro del servidor y el cuerpo de respuesta.

## Corrección
- El navegador envía la fotografía como **binario** mediante PUT (Content-Type image/png, image/jpeg o image/webp). Evita multipart/form-data, que puede ser rechazado o alterado por intermediarios.
- Si PUT devuelve HTML 400, 405 o 501 y falta el encabezado propio del handler, se intenta una vez POST binario.
- POST multipart antiguo se mantiene por compatibilidad.
- Se conserva el control de sesión, origen y rol, y se validan tamaño, firma real mediante Sharp, límites de píxeles y almacenamiento persistente.
- El lector de imágenes binario aplica un límite de tamaño también cuando la conexión no incluye Content-Length.
- Nuevo encabezado `X-Nexus-Media-Handler: v2` para diferenciar respuestas generadas por Nexus de una intercepción anterior.
- La UI informa explícitamente cuando la respuesta 400 llegó sin ser procesada por Nexus, para que soporte investigue Enhance sin atribuirlo erróneamente a la imagen.

## Validación
- CI prueba PUT binario, POST multipart legado, 422 ante archivo ilegible y 403 ante origen ajeno.
- Chromium prueba una imagen PNG grande, respuesta 400 HTML simulada para PUT y envío exitoso POST binario comprimido.
- Verificar tras desplegar en producción, usando una imagen de prueba en inicio y consultando registro Enhance si persiste.
