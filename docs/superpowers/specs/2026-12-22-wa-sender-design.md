# Diseño: Enviador Personalizado de WhatsApp Local (Termux + Node.js)

**Fecha:** 2026-12-22  
**Tamaño del proyecto:** Proyecto completo (servidor Node.js local + interfaz web móvil)

---

## 1. Intención y Propósito

Crear una herramienta personal, liviana y 100% local que corra directamente en el celular Android del usuario (usando el propio celular como servidor) para:

1. Vincular su cuenta de WhatsApp mediante **código de emparejamiento de 8 dígitos** (sin necesitar escanear un código QR desde otro dispositivo).
2. Pegar directamente datos con encabezados copiados desde **Google Sheets**.
3. Redactar mensajes personalizados insertando variables con **un toque** (formateadas automáticamente en **negrita** y con espaciado correcto antes y después).
4. Enviar mensajes largos **divididos en partes según saltos de párrafo**, con control total de demoras entre partes, demoras entre contactos y pausas por lotes.

El usuario la encenderá en local cuando necesite realizar envíos y la usará desde el navegador de su propio celular.

---

## 2. Objetivos, No-Objetivos y Anti-Objetivos

### Objetivos
- **Vinculación sin QR:** Conectar WhatsApp Multi-Device vía código de emparejamiento de 8 caracteres y persistir la sesión localmente en el celular.
- **Flujo rápido desde Google Sheets:** Pegar directo desde el portapapeles (TSV con encabezados en fila 1), detectar columnas automáticamente y limpiar números de teléfono.
- **Editor de variables sin fricción en móvil:** Botones/chips tocables por cada columna que inserten la variable en **negrita** (`*{{Columna}}*`) cuidando espacios antes y después para que nunca se pegue al texto vecino ni rompa el formato de WhatsApp.
- **Envío por partes (saltos de párrafo):** Dividir un mensaje largo en múltiples envíos secuenciales por contacto según configuración, con pausa corta entre partes.
- **Control granular de tiempos y pausas:** Demora aleatoria entre partes, demora aleatoria entre contactos, pausas largas cada N contactos, y controles en vivo de Pausar / Reanudar / Cancelar.
- **Interfaz simple y móvil:** Diseñada para pantalla de celular, sin imitar WhatsApp Web.

### No-Objetivos
- No es un cliente de chat ni bandeja de entrada para leer/responder mensajes (el usuario descartó explícitamente imitar WhatsApp Web).
- No requiere nube, base de datos externa, cuentas de usuario ni despliegue remoto.
- No incluye envío de archivos adjuntos/multimedia en esta primera versión (solo mensajes de texto personalizados).
- No es una APK nativa de Android (se eligió servidor local en Termux).

### Anti-Objetivos (lo que haría fallar el proyecto aunque técnicamente funcione)
- **Romper el formato de negrita de WhatsApp:** Si quedan espacios dentro de `*...*` (ej. `* Juan *`) o caracteres pegados que invalidan el asterisco, WhatsApp muestra los asteriscos literales en lugar de negrita.
- **Dependencia de Chromium/Puppeteer:** En Termux/Android, Puppeteer/whatsapp-web.js es pesado, lento y suele fallar; debe usarse conexión directa al protocolo (Baileys).
- **Perder el control durante un envío:** Si el usuario necesita frenar o pausar una campaña en curso, el botón de pausa/cancelación debe responder de inmediato y mostrar qué contactos ya fueron enviados para no duplicar envíos.

---

## 3. Restricciones y Entorno

- **Dispositivo:** Celular Android corriendo **Termux** (instalado desde F-Droid) con Node.js LTS.
- **Red:** 100% local en `http://localhost:3000` (puerto configurable vía `PORT`).
- **Segundo plano en Android:** El proyecto debe incluir una guía corta y comando de inicio usando `termux-wake-lock` para evitar que Android suspenda el proceso durante envíos largos.
- **Persistencia local:** Sesión de WhatsApp guardada en carpeta local (`data/auth/`) y configuración del usuario (tiempos, pausas, código de país por defecto, último borrador) guardada en `data/config.json`.
- **Resiliencia ante desconexiones:** Si la conexión de WhatsApp cae brevemente durante una campaña, la campaña debe pausarse automáticamente en lugar de marcar todos los contactos restantes como fallidos.

---

## 4. Enfoques Evaluados

### Opción 1: Servidor local en Termux + Node.js + Baileys (`localhost`) — **ELEGIDA**
- **Cómo funciona:** Un servidor Node.js ligero con `@whiskeysockets/baileys` y Express (o HTTP nativo) sirviendo una interfaz web móvil (PWA) en `http://localhost:3000`.
- **Ventajas:** Sin navegador oculto, muy bajo consumo de RAM en Android, soporte nativo de `requestPairingCode`, actualización trivial ante cambios de protocolo de WhatsApp (`npm update`).
- **Contrapartida:** Requiere instalar Termux una vez y ejecutar el comando de inicio al usar la herramienta.

### Opción 2: APK nativa de Android (Go `whatsmeow` o Node embebido) — *Descartada*
- **Contrapartida:** Mucho más compleja de compilar y mantener; cada cambio en el protocolo de WhatsApp exigiría recompilar y reinstalar la APK.

---

## 5. Diseño Funcional (Decisiones Acordadas y Propuestas)

### 5.1 Conexión a WhatsApp (Código de 8 dígitos)
- Pantalla/panel de estado de conexión siempre visible arriba (indicador: Desconectado / Conectando / Conectado + número vinculado).
- Cuando está desconectado:
  - Campo para ingresar el número de WhatsApp del usuario en formato internacional (solo dígitos, ej. `595981123456`).
  - Botón **"Obtener código"** → solicita el código a Baileys y lo muestra grande y formateado (ej. `ABCD-1234`) con botón **"Copiar código"** y pasos breves (*WhatsApp → Dispositivos vinculados → Vincular con número de teléfono*).
- Botón **"Desvincular / Cerrar sesión"** para limpiar `data/auth/` y conectar otro número si hace falta.

### 5.2 Carga de Contactos desde Google Sheets
- Área de texto para **pegar directamente** lo copiado de Google Sheets (formato TSV separado por tabulaciones, primera fila = encabezados; debe soportar celdas entrecomilladas con saltos de línea internos que genera Sheets).
- Al pegar:
  - Detecta automáticamente las columnas y genera la lista de variables disponibles.
  - Detecta automáticamente la columna de teléfono (por nombre de encabezado como `telefono`, `celular`, `whatsapp`, `numero`, `phone`, o por contenido numérico), con un selector desplegable para cambiarla manualmente.
  - **Normalización de teléfonos *(criterio propuesto)*:**
    1. Primero verifica si el número empieza con `+` (si sí, lo trata como internacional tal cual, eliminando `+`, espacios, guiones y paréntesis).
    2. Si no tiene `+`, limpia espacios, guiones y paréntesis:
       - Si empieza con `0` (ej. `0981 123 456`), quita los ceros iniciales y antepone el **código de país por defecto** (ej. `595`, configurable y persistido) → `595981123456`.
       - Si ya empieza con el código de país por defecto y tiene largo válido, lo deja tal cual.
       - Si tiene 10 o menos dígitos y no empieza con `0` (ej. `981123456`), antepone el código de país por defecto.
       - Si tiene 11 o más dígitos y no empieza con `0` ni con el código por defecto (ej. un número extranjero pegado desde Sheets al que le borró el `+`, como `5491112345678`), lo conserva como número internacional sin anteponer el código por defecto.
  - Muestra resumen: total de filas, válidos, inválidos (con motivo) y una lista compacta donde el usuario puede destildar contactos puntuales antes de enviar.

### 5.3 Editor de Mensaje y Variables en Negrita con Espaciado Automático
- Sobre el cuadro de texto aparecen **chips tocables** (uno por cada encabezado de columna de Sheets).
- **Regla de inserción al tocar un chip (`Columna`):**
  - Inserta `*{{Columna}}*` en la posición actual del cursor (reemplazando selección si hay texto seleccionado).
  - **Espacio antes:** si hay un carácter inmediatamente antes del cursor y NO es espacio/salto de línea ni signo de apertura (`(`, `[`, `{`, `"`, `'`, `¿`, `¡`), antepone un espacio automáticamente.
  - **Espacio después:**
    - Si el cursor está al final del texto o antes de un salto de línea, agrega un espacio al final para que el usuario pueda seguir escribiendo de inmediato sin tocar la barra espaciadora.
    - Si hay un carácter inmediatamente después del cursor y NO es espacio/salto de línea ni puntuación de cierre (`.`, `,`, `;`, `:`, `!`, `?`, `)`, `]`, `}`, `"`, `'`), agrega un espacio después automáticamente.
  - Mueve el cursor justo después de lo insertado para continuar escribiendo con fluidez.
- **Regla de renderizado por contacto:**
  - Reemplaza `{{Columna}}` con `valor.trim()`.
  - Si `valor.trim()` está vacío, elimina `*{{Columna}}*` completo (para no enviar `**`) y colapsa espacios dobles resultantes en esa línea sin romper saltos de línea.
  - Si el valor de una celda contiene saltos de línea internos y está envuelto en `*{{Columna}}*`, envuelve cada línea no vacía en `*...*` individualmente (porque WhatsApp corta la negrita ante un salto de línea).
  - Normaliza espacios sobrantes antes de puntuación común (ej. si quedó `*Juan* ,` → `*Juan*,`).
- **Vista previa en vivo:**
  - Selector para recorrer contactos reales (`< 1 / 25 >`) y ver exactamente cómo le llegará el mensaje a esa persona, renderizando visualmente la **negrita** y mostrando cada **parte/burbuja separada** si la división por párrafos está activa.

### 5.4 División por Saltos de Párrafo (Envío en Partes)
- Opción activable (encendida por defecto): **"Dividir mensaje por párrafos"**.
- **Orden de división *(criterio propuesto)*:** la plantilla se divide en partes **antes** de sustituir las variables, de modo que una celda multilínea de Sheets permanece unida dentro de la misma burbuja en lugar de fragmentarse en múltiples mensajes.
- Modo de división configurable:
  - **Por párrafo (línea en blanco):** divide donde haya uno o más renglones vacíos (`\n\n+`), permitiendo saltos simples dentro de una misma burbuja.
  - **Por cada salto de línea:** divide en cada `\n`.
- Se descartan partes vacías luego de renderizar variables.
- Cada parte se envía como un mensaje individual en orden, esperando la **demora entre partes** configurada antes de enviar la siguiente (y opcionalmente enviando el estado `composing` / "escribiendo..." durante esa breve espera).

### 5.5 Configuración de Tiempos, Pausas y Control de Campaña
Todos los parámetros son configurables desde la interfaz y se guardan automáticamente:
- **Demora entre partes de un mismo mensaje:** mínimo y máximo en segundos (default sugerido: `2` a `4` seg).
- **Simular "escribiendo..."** antes de cada mensaje/parte: activable (default: activado).
- **Demora entre contactos:** mínimo y máximo en segundos (default sugerido: `15` a `35` seg).
- **Pausa por lote:** activable (default: activado) — pausar `X` segundos (default: `120` seg) cada `N` contactos enviados (default: `15` contactos).
- **Verificación de número en WhatsApp (`onWhatsApp`):** antes de enviar a un contacto, consultar si el número existe en WhatsApp; si no existe, marcarlo como `Sin WhatsApp` y continuar sin frenar la campaña.

**Panel de ejecución en vivo:**
- Comunicación en tiempo real servidor → navegador (SSE / Server-Sent Events) para que si el usuario bloquea la pantalla o recarga el navegador, recupere el estado exacto de la campaña en curso.
- Controles: **Iniciar**, **Pausar**, **Reanudar**, **Cancelar**.
- Indicador de estado actual (ej. *"Enviando parte 2/3 a María..."*, *"Esperando 22s antes del próximo contacto..."*, *"Pausa de lote: faltan 1m 45s..."*).
- Lista por contacto con estado (`Pendiente`, `Enviando`, `Enviado`, `Error / Sin WhatsApp`) y botón **"Reintentar fallidos"** al finalizar si hubo errores.

---

## 6. Qué Queda a Criterio del Constructor

- Estructura exacta de carpetas y módulos del proyecto Node.js (manteniendo separación clara entre: conexión Baileys, parser de Sheets/teléfonos, motor de plantillas/espaciado, motor de cola/campaña con pausas, y servidor HTTP/SSE).
- Elección de librerías mínimas para el backend (ej. `express` o `http` nativo, `@whiskeysockets/baileys`, `pino`) y frontend (HTML/CSS/JS vanilla limpio y sin paso de build pesado para que en Termux instale y arranque en segundos).
- Diseño visual exacto de la interfaz móvil (paleta, tipografía, navegación por pestañas o pasos), siempre priorizando usabilidad táctil con una mano, contraste claro y simplicidad.
- Scripts auxiliares para Termux (`setup-termux.sh`, `start.sh`) y `README.md` claro en español con instrucciones paso a paso para instalar y arrancar en Android.
