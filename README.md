# WA Sender Local

Aplicación local y móvil para enviar mensajes personalizados de WhatsApp desde tu celular Android (usando **Termux** + **Node.js**) o desde tu computadora, sin servidores externos y manteniendo el control total de tu sesión y tus tiempos de envío.

## Qué incluye

- **Vinculación con código de 8 dígitos** (sin necesidad de escanear QR desde otro teléfono).
- **Importación directa desde Google Sheets**: copiás y pegás las filas con sus encabezados; detecta la columna de teléfono y normaliza números con código de país.
- **Editor de mensajes con variables en negrita**: tocás una columna y se inserta como `*{{Columna}}*` con espacios automáticos, más división opcional por párrafos o saltos de línea y vista previa real por contacto.
- **Pausas configurables y monitor en vivo**: tiempos aleatorios entre partes y entre contactos, simulación de "escribiendo...", pausa de lote, pausar/reanudar/cancelar y reintentar fallidos.

---

## 1. Instalar Termux en Android

1. Descargá e instalá **F-Droid** desde [f-droid.org](https://f-droid.org).
2. Buscá e instalá **Termux** desde F-Droid.

> **Importante:** **NO** instales Termux desde Google Play Store. La versión de Play Store está desactualizada y suele fallar al instalar paquetes de Node.js.

---

## 2. Copiar o clonar el proyecto e instalar dependencias

Abrí Termux y colocá el proyecto en tu carpeta personal (por ejemplo clonando con `git` o copiando la carpeta `wa-sender` desde el almacenamiento compartido):

```bash
# Si lo clonás con git:
pkg install -y git
git clone <URL-DEL-REPOSITORIO> wa-sender
cd wa-sender
```

Luego ejecutá el instalador automático:

```bash
bash scripts/setup-termux.sh
```

Este script verifica si tenés Node.js instalado (en Termux instala `nodejs-lts` automáticamente si falta) y corre `npm install`.

---

## 3. Iniciar la aplicación y abrir en Chrome

Cada vez que quieras usar WA Sender Local, ejecutá en Termux:

```bash
bash scripts/start.sh
```

El script activa `termux-wake-lock` (para que Android no corte el envío cuando bloqueás la pantalla) y libera el bloqueo automáticamente al cerrar con `Ctrl+C`.

1. Abrí **Google Chrome** en tu celular.
2. Entrá a: `http://localhost:3000`
3. **Tip:** Tocá el menú de Chrome (`⋮`) → **Agregar a la pantalla principal** para abrirlo como una app a pantalla completa.

---

## 4. Cómo usar WA Sender Local paso a paso

### Paso 1: Vincular WhatsApp (pestaña **1. Conexión**)
1. Escribí tu número de WhatsApp con código de país (sin `+` ni espacios, por ejemplo `595981123456`).
2. Tocá **Obtener código de 8 dígitos**.
3. Tocá **Copiar código**.
4. Abrí **WhatsApp** → **Dispositivos vinculados** → **Vincular un dispositivo** → **Vincular con número de teléfono** y pegá el código.

La sesión queda guardada localmente en `data/auth/` para no tener que vincular cada vez.

### Paso 2: Pegar contactos desde Google Sheets (pestaña **2. Contactos**)
1. En Google Sheets, seleccioná tus filas **incluyendo la primera fila con los títulos** (por ejemplo: `Nombre`, `Teléfono`, `Monto`) y copiá.
2. Pegá el contenido en el recuadro de la pestaña **Contactos**.
3. Verificá la **Columna de teléfono** detectada y el **Código de país** por defecto (ej. `595`).
4. Revisá los contactos válidos/inválidos y marcá o desmarcá a quiénes querés enviar.

### Paso 3: Redactar el mensaje y variables en negrita (pestaña **3. Mensaje**)
1. Escribí tu texto en el editor.
2. Tocá cualquier chip de variable arriba del cuadro (por ejemplo `+ Nombre`, `+ Monto`) para insertarlo en la posición del cursor como `*{{Nombre}}*` (en **negrita** y con espacios automáticos).
3. Elegí si querés **Dividir mensaje por párrafos** (enviando cada bloque por separado) y revisá la **Vista previa en vivo** navegando contacto por contacto.

### Paso 4: Configurar pausas y enviar (pestaña **4. Enviar**)
1. Ajustá los tiempos entre partes, la simulación de `'escribiendo...'`, el intervalo entre contactos y la **Pausa de lote** (todos los cambios se guardan automáticamente).
2. Tocá **Iniciar envío** y seguí el progreso en el **Monitor en vivo**.
3. Si WhatsApp se desconecta en medio de un envío, la campaña se pausa automáticamente para que puedas reconectar y **Reanudar** sin perder el progreso.

---

## 5. Cómo actualizar Baileys cuando WhatsApp cambie algo

WhatsApp actualiza su protocolo periódicamente. Si en algún momento la conexión deja de funcionar o falla la vinculación, actualizá `@whiskeysockets/baileys` desde la carpeta del proyecto:

```bash
npm update @whiskeysockets/baileys
```

Luego reiniciá la app con `bash scripts/start.sh`.

---

## Tests y desarrollo local

```bash
npm test
npm start
```
