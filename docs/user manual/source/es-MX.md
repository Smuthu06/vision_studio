---
title: Vision Studio
subtitle: Manual de Usuario
edition: Edición 1.0 · Diciembre de 2026
lang: es-MX
figure: Figura
contents: Contenido
file: Vision_Studio_Manual_de_Usuario_ES-MX.pdf
description: Creación de configuraciones de proyecto y de tester para la plataforma de prueba de cámaras, y su ejecución en el banco de pruebas.
---

# Acerca de este manual

Vision Studio es el editor de configuraciones de la plataforma de prueba de cámaras. Con él
creas dos tipos de archivo:

* una **configuración de proyecto** (project configuration), que describe un proyecto de
  cámara: sus modos, modelos de cámara, hardware, información de frames, inyección de fallas y
  monitoreo I2C;
* una **configuración de tester** (tester configuration), que describe el banco de pruebas de
  un proyecto: los modos, modelos de cámara, canales y canales virtuales que usa el banco, en el
  formato de la Camera Test Platform (CTP).

Cuando una configuración de tester está completa, Vision Studio la envía al backend de visión y
cambia al **modo Run**, en el que controlas y observas el banco en ejecución.

Este manual está dirigido a los ingenieros de pruebas que crean y ejecutan estas
configuraciones. Los nombres de botones, menús y campos aparecen en **negritas**, tal como los
muestra el software. El software está en inglés, por lo que estos nombres son iguales en todas
las ediciones de este manual.

# Instalación e inicio

## Modo de escritorio y modo web

Vision Studio es un solo programa que funciona de dos formas:

* **Modo de escritorio (desktop):** el editor se abre en su propia ventana.
* **Modo web:** el programa ofrece el editor a un navegador
  (de forma predeterminada en `http://127.0.0.1:8080/`) y abre el navegador. Un ícono en la
  bandeja del sistema ofrece **Open Vision Studio in browser** y **Quit**.

El modo, las carpetas y la configuración de red provienen del archivo INI que está junto al
programa (`VisionStudio.ini` en Windows, `vision-studio.ini` en Linux). Las opciones de línea de
comandos tienen prioridad: `--mode web|desktop`, `--port N`, `--host H`, `--no-browser` y
`--config <path>`.

## El archivo INI

| Sección y clave | Significado |
| --- | --- |
| `[app] mode` | `desktop` o `web` |
| `[app] ui_config` | Archivo con las listas desplegables de **Settings** (puede estar en una carpeta compartida de red) |
| `[app] project_dir` | Carpeta donde se guardan las configuraciones de proyecto |
| `[app] tester_dir` | Carpeta donde se guardan las configuraciones de tester |
| `[app] bitfile_dir` | Archivos de bits de la FPGA (`*.lvbitx`) que se ofrecen como **Bit File** |
| `[app] datalogger_dir` | Archivos del datalogger (`*.json`) que se ofrecen como **Datalogger Configuration** |
| `[app] i2c_dir` | Archivos de comandos I2C (`*.txt`) que se ofrecen como **I2C Commands File** |
| `[app] manual_dir` | Los manuales en PDF de **Help › User manual** (predeterminado `manual`) |
| `[desktop] width`, `height`, `maximized` | Tamaño de la ventana en modo de escritorio |
| `[web] host`, `port`, `open_browser` | Dirección del modo web. `host = 0.0.0.0` permite que se conecten otras PC |
| `[nats] url` | Servidor NATS del backend de visión, por ejemplo `nats://127.0.0.1:4222` |
| `[nats] timeout_ms` | Cuánto tiempo espera **Start** la respuesta del backend |
| `[nats] monitor_url` | Página de monitoreo del servidor NATS que se consulta al abrir el programa. Sin respuesta, el programa se queda en la pantalla de carga y se abre solo en cuanto el servidor funciona. El servidor necesita el monitoreo activo (`nats-server -m 8222`). Predeterminado `http://<servidor>:8222/varz`; vacío = sin comprobación, para una PC que solo edita configuraciones |
| `[Topic Name] topic` | Primera palabra de cada tema NATS (predeterminada `vision`): con `topic = xyz` los comandos van a `xyz.channel.connect`, `xyz.loadTesterConfig`, … |
| `[image] shared_memory` | Memoria compartida de la imagen en vivo (predeterminada `Local\SharedImageMemory`) |

De forma predeterminada, todas las carpetas están dentro de la carpeta del programa, así que la
carpeta portátil puede ir en cualquier lugar: para `C:\AutomationTools\VisionStudio-portable\VisionStudio.exe`
las configuraciones están en `C:\AutomationTools\VisionStudio-portable\configurations\project_configuration`,
`…\tester_configuration` y `…\i2c_configuration`, los archivos de bits en
`C:\AutomationTools\VisionStudio-portable\configurations\fpga_bitfile` y los archivos de datalogger en
`…\datalogger_configuration`.

Las rutas son relativas a la carpeta del archivo INI. Si un valor no es válido, Vision Studio
indica las líneas ignoradas en un cuadro de diálogo y usa el valor predeterminado para ellas.

> **Nota:** Solo la PC que ejecuta Vision Studio puede guardar archivos. Los compañeros que
> abren el editor por la red en modo web pueden ver las configuraciones, y su **Save** descarga
> el archivo.

# La pantalla de inicio

Vision Studio inicia sin ningún archivo abierto. La pantalla de inicio ofrece:

* **New Project** y **Open Project…** para configuraciones de proyecto;
* **New Tester** y **Open Tester…** para configuraciones de tester;
* los archivos más recientes de las carpetas de proyectos y de testers (haz clic en uno para
  abrirlo).

![La pantalla de inicio](images/01_start_screen.png)

**File › Close** regresa a la pantalla de inicio. **Save**, **Validate** y **Undo** permanecen
desactivados hasta que se abre una configuración.

# La ventana principal

![La ventana principal con una configuración de proyecto](images/02_main_window.png)

La ventana tiene seis áreas:

1. **Barra de herramientas** en la parte superior: el menú **File**, **Save**, **Undo** /
   **Redo** y **Start**. A la derecha están el nombre del archivo de la
   configuración abierta, el cambio de tema, el botón **Details** y el botón **Help**
   (**User manual**: este manual en cinco idiomas, abierto en el navegador; **Info**: la versión de la
   aplicación, las compilaciones del front-end y del backend y las plataformas compatibles;
   **Support**: el formulario de soporte de su equipo).
2. **Árbol de configuración** a la izquierda. Cada parte de la configuración es un nodo. La
   **Build guide** debajo del árbol muestra lo que todavía falta.
3. **Editor** en el centro. Muestra los campos del nodo seleccionado. La ruta de navegación de
   arriba muestra dónde está el nodo.
4. **Panel de detalles** a la derecha (**F1**). Explica el nodo seleccionado y el campo en el
   que estás: significado, tipo, valores permitidos, ejemplo y la clave en el archivo JSON
   guardado.
5. **Panel inferior** con las pestañas **Problems**, **JSON Preview** y, para testers,
   **Backend**.
6. **Barra de estado** en la parte inferior: la carpeta de guardado, el número de errores y
   advertencias, y el estado de la ejecución.

## Convertir hoja en proyecto

**Archivo › Convert Sheet to Project…** convierte la **Camera Config Sheet** de los arquitectos en un proyecto nuevo.

- **Excel file (.xlsx)**: suelte el archivo o elíjalo (Google Sheets: Archivo › Descargar › Microsoft Excel).
- **Google Sheets link**: pegue el enlace y presione **Convert**. La hoja se lee con la cuenta de servicio
  del Config Manager (compártala con su correo como Lector); una hoja compartida como "Cualquier persona con
  el enlace puede ver" funciona sin eso. Requiere el programa (escritorio o modo web en su PC).

El informe muestra los modelos de cámara y filas leídos, **errores** (por pestaña y celda, p. ej. un
modelo de cámara que falta en la pestaña Camera, un valor hex inválido, una fila de Embedded Lines sin
salida en Frame Outputs) y **advertencias**. Sin errores, **Open as new project** lo abre en el editor,
sin guardar, como `<proyecto>_v<versión>.json`; se valida como cualquier proyecto.

Diferencias con la especificación (schema 1.0.0), para que abra sin cambios aquí: las reglas de Reaction
Analysis van a Fault Injection › Reaction Analysis de la cámara, el Frame Analysis Worker se guarda como
`FM Worker` y una tarjeta PassthroughMode bajo `passthroughMode`.

## Config Manager (repositorio compartido de configuraciones)

**Archivo › Config Manager…** guarda configuraciones versionadas en un repositorio compartido en
Google Drive, para que todos los sitios usen la misma configuración controlada. El repositorio es una
carpeta en una unidad compartida:
`<Project Code> / <Project Name> / <Host Name> / <Version> / <Description>` contiene los archivos de
proyecto, tester, I2C y (opcional) bit file de la FPGA, un `Readme.txt` y un `manifest.json`.

| Rol | Contraseña abajo | Puede |
| --- | --- | --- |
| User | ninguna | explorar, leer el Readme, importar |
| Super user | contraseña de Super user | + subir |
| Admin | contraseña de Admin | + eliminar, cambiar contraseñas |

- **Import**: abra el árbol hasta una versión, lea su Readme y presione **Import**. Los archivos se
  copian a las carpetas definidas en el INI (`[app] project_dir`, `tester_dir`, `i2c_dir`, `bitfile_dir`) – la tabla de archivos muestra antes el tipo y la carpeta de destino de cada uno; los archivos que ya
  existen se listan y solo se reemplazan tras confirmar.
- **Upload**: complete Project Code, Project Name, Host Name, Description y Version (`1.0.0`; **Next**
  propone la siguiente libre), elija al menos un archivo de proyecto, tester e I2C (**Add file** para
  más; el bit file es opcional), escriba el Readme y presione **Upload**. Una versión existente no se
  puede sobrescribir. Si algo falla a la mitad, no se conserva nada.
- **Delete** (Admin) mueve el elemento a la papelera de Drive (recuperable durante 30 días).
- **Passwords**: la primera vez cualquiera define las contraseñas de Admin y Super user; después solo un
  Admin puede cambiarlas. Se guardan como hashes con sal en la carpeta `Users`, iguales para todos los sitios.
- Cada subida agrega una fila a la hoja de Google **Configuration Index** (para Looker Studio);
  eliminar la quita.

Configuración (una vez por PC de banco): una cuenta de servicio de Google Cloud con la Drive API
habilitada, agregada a la unidad compartida como Content manager; su clave JSON junto al programa; en el INI:

```ini
[config_manager]
credentials    = service-account.json
root_folder_id = <ID del enlace de la carpeta …/folders/<ID>>
```

La contraseña protege los botones; quién llega al repositorio lo decide quién tiene el archivo de clave.
El Config Manager funciona en la PC que ejecuta el programa (también en modo web).

## Marca: nombre e ícono

`branding.ini` junto al programa (o `--branding <ruta>`) define el nombre de la aplicación, la
segunda línea del encabezado y el logotipo. Reinicie el programa después de cambiarlo.

```ini
[branding]
name     = ACME Camera Lab
subtitle = Bench Setup
icon     = branding/logo.png
```

| Clave | Significado |
| --- | --- |
| `name` | Título de la ventana, encabezado, pantalla de inicio, pestaña del navegador, ícono de la bandeja y mensajes (predeterminado *Vision Studio*) |
| `subtitle` | Segunda línea del encabezado; vacío para ninguna (predeterminado *Camera Configuration Editor*) |
| `icon` | Archivo del logotipo: `.png`, `.ico`, `.svg`, `.jpg`, `.gif` o `.webp`, máximo 2 MB, relativo a `branding.ini`. El ícono de la ventana, la barra de tareas y la bandeja necesita `.png` o `.ico`; los demás formatos se muestran solo en la aplicación. Vacío: el ícono integrado |

El ícono del propio `VisionStudio.exe` (en el Explorador) es parte del programa y no cambia.

## Trabajar con el árbol

Los nodos se agregan, duplican y eliminan únicamente desde el menú del nodo. Ábrelo con un
**clic derecho** sobre un nodo o, cuando el árbol tiene el foco del teclado, con **Shift+F10**,
la tecla de menú o **Insert**. El menú solo ofrece lo que está permitido en ese punto.

![El menú del nodo de un modelo de cámara](images/03_context_menu.png)

* Usa las flechas para moverte por el árbol; **→** y **←** expanden y contraen los nodos.
* Un nodo vacío muestra una sugerencia de una línea con lo que su menú puede agregar.
* Los elementos que ya existen aparecen como *already present* y no se pueden agregar dos
  veces.

## Deshacer, temas y vista previa JSON

* **Undo** (**Ctrl+Z**) y **Redo** (**Ctrl+Y**) aplican a todos los cambios. Escribir en un
  mismo campo cuenta como un solo paso.
* Los botones de sol y luna cambian entre el tema claro y el oscuro.
* **JSON Preview** en el panel inferior muestra el JSON del nodo seleccionado o del archivo
  completo, exactamente como lo escribirá **Save**.

# Crear una configuración de proyecto

Elige **New Project** en la pantalla de inicio o **File › New › Project**. Un proyecto nuevo
contiene solo la información del proyecto.

1. **Información del proyecto.** Llena **Project Name**, **Version** (con el formato
   `V.x.y.z`, por ejemplo `V.1.0.0`), **Author**, **Email Address** y **Date**.
2. **Modos del proyecto.** Haz clic derecho en el proyecto y elige **Add Project Modes**.
   Luego haz clic derecho en **Project Modes** y agrega **CaptureMode** y/o **PassthroughMode**.
   Cada modo tiene una lista de **Features**, por ejemplo *DataLogger*, *FaultInjection* o
   *EMCfeature*.
3. **Modelos de cámara.** Haz clic derecho en el proyecto y elige **Add Camera Models**, luego
   **Add Camera Model**. Llena sus parámetros: modelo, sensor de imagen, formato de paquete, CI
   serializador y voltaje de operación.
4. **Hardware e información de frames.** Cada modelo de cámara nuevo ya contiene los nodos
   **Hardware** y **Frame Information**.
5. **Opcional:** agrega **Fault Injection** e **I2C Monitoring** al modelo de cámara.
6. Presiona **F5** para validar y **Ctrl+S** para guardar.

![Un modo y sus features](images/04_mode_features.png)

## Parámetros EMC

Los cinco parámetros EMC de un modelo de cámara (**Imager I2C Address**, **EEPROM Length**,
**EEPROM Address(es)**, **Hash Register Address** y **Hash Length (bytes)**) solo se usan cuando
un modo del proyecto activa **EMCfeature**. Sin ella, la sección aparece en gris y sus valores se
conservan en el archivo, pero no se verifican.

## Hardware

Haz clic derecho en **Hardware** para agregar una tarjeta para cada modo:

* **Capture Hardware** (CaptureMode) tiene un fabricante, un modelo de tarjeta y un CI
  **deserializador** (deserializer).
* **Passthrough Hardware** (PassthroughMode) necesita un CI **deserializador** y uno
  **serializador** (serializer). Su tabla **GPIO Routing** conecta las líneas GPIO entre ellos;
  **Auto 1:1** la llena por ti.

![Hardware de passthrough con enrutamiento GPIO](images/05_passthrough_hardware.png)

El fabricante limita la lista de modelos y el modelo limita la lista de CI.

## Información de frames

**Frame Information** contiene los canales virtuales de la cámara. Haz clic derecho en ella y
elige **Add Virtual Channel**. Para cada canal virtual escribe el número de canal, un nombre y
los límites de la tasa de cuadros, y llena sus tablas:

* **Frame Outputs:** una fila por salida, con **Data ID**, **Format**, **Width** y **Height**.
* **Embedded Lines:** líneas de metadatos opcionales, por ejemplo un encabezado.
* **Line 0 Fields:** los campos dentro de la línea 0, con desplazamiento y longitud.

![Un canal virtual con salidas de frame y líneas embebidas](images/06_virtual_channel.png)

## Inyección de fallas

**Fault Injection** tiene un subnodo por cada modo del proyecto.

**Reaction Analysis** (CaptureMode) contiene reglas. Haz clic derecho en él para agregar una
regla. Cada regla tiene un nombre, una descripción, un **Trigger** (disparador) y una
**Expectation** (resultado esperado):

* **Trigger:** el worker de origen (**I2C Worker**, **FM Worker** o **GPIO Worker**), el nombre
  del parámetro, un operador (**Equal to**, **Less than**, **Greater than**), un valor de
  comparación y los datos del disparador, una transacción I2C por línea.
* **Expectation:** el worker de origen, el nombre del parámetro, el operador, el valor de
  comparación y un tiempo límite en milisegundos.

![Una regla de análisis de reacción](images/07_reaction_rule.png)

Los valores I2C se escriben como dirección del esclavo, dirección del registro y datos, por
ejemplo `0x90,0x2E,0x0E` para un registro de 8 bits o `0x6C,0x4D,0x25,0x0A` para un registro de
16 bits. Otros formatos generan una advertencia.

**Passthrough Faults** (PassthroughMode) contiene las fallas **Embedded Line Injection** e
**I2C Injection**. Selecciona una fila para editar el resto de su configuración en el panel
lateral junto a la tabla.

![Fallas de passthrough](images/08_passthrough_faults.png)

Un modelo de cámara sin fallas se guarda con un `"faultInjection": {}` vacío.

## Monitoreo I2C

**I2C Monitoring** describe qué registros lee y verifica el banco durante una prueba. Sus tablas
son **Register Monitor**, **Error Counters** y **Temperature Monitor**. Cada monitor de registro
tiene dirección del esclavo, registro(s), máscara, valor esperado, **Link** (**Link A**,
**Link B** o **None**) y modo de bits.

![Monitoreo I2C](images/09_i2c_monitoring.png)

## Duplicar

**Duplicate** (**Ctrl+D**) copia un modelo de cámara o un canal virtual con todos sus nodos
hijos.

# Validación y el panel Problems

Cada cambio se verifica de inmediato, pero Vision Studio solo muestra un mensaje cuando es
útil:

* Un campo muestra su error después de que lo editaste o saliste de él.
* **Validate** (**F5**), **Save** y abrir un archivo muestran todos los problemas restantes.
* La barra de estado siempre muestra el número real de errores y advertencias.

![Un error en el campo y en el panel Problems](images/10_validation_problems.png)

Los problemas aparecen junto al campo, en rojo en el árbol y en el panel **Problems**. Haz clic
en un problema para ir directamente al campo o a la celda de la tabla. El panel **Details**
explica el formato esperado y sugiere una corrección.

Los **errores** (rojo) deben corregirse. Las **advertencias** (ámbar) señalan valores
permitidos pero poco comunes, por ejemplo un valor que no está en la lista de Settings.

# Guardar y abrir

**Save** (**Ctrl+S**) nunca pide un nombre de archivo. Escribe
`<Project Name>_v<version>.json` en la carpeta de proyectos. Un proyecto `sample` con versión
`V.1.0.0` se guarda como `sample_v1.0.0.json`.

* Guardar de nuevo reemplaza el archivo abierto sin preguntar.
* Si cambias el nombre o la versión, el siguiente Save escribe un archivo **nuevo** y conserva
  el anterior. Mientras tanto, el nombre del archivo en la barra de herramientas muestra
  `anterior → nuevo`.
* Si la carpeta ya contiene otro archivo con el mismo nombre, Vision Studio pregunta antes de
  reemplazarlo.
* **File › Open** muestra las configuraciones de la carpeta, de la más reciente a la más
  antigua, con un filtro. **Browse…** abre un archivo de cualquier otra ubicación.
* También puedes arrastrar un archivo `.json` a la ventana para abrirlo.
* El trabajo sin guardar se conserva como borrador de recuperación. La próxima vez que inicies,
  Vision Studio ofrecerá restaurarlo.

# Configuración

**File › Settings…** (**Ctrl+,**) administra las listas que alimentan las listas desplegables
del editor:

| Sección | La usa |
| --- | --- |
| Mode features | Project Modes › Features |
| Imagers | Camera Model › Imager |
| Camera serializers | Camera Model › Serializer IC |
| Hardware | Capture y Passthrough Hardware: fabricante, modelo, CI serializador y deserializador |
| Image formats | Camera Model › Packet Format y Frame Outputs › Format |
| Data types | Frame Outputs › Data ID |
| Device modes | Modelo de cámara del tester › Device Mode |
| FPGA board defaults | Modelo de cámara del tester › FPGA Board Defaults |
| Debayer configurations | Canal virtual del tester › Debayer Configuration |

Los cambios se aplican al presionar **Apply**. Cada lista desplegable termina con
**Edit list in Settings…**, que abre la sección correspondiente. Si cambias el nombre de un
valor que usa la configuración abierta, Vision Studio ofrece actualizar todos sus usos en un
solo paso.

## Valores predeterminados de la tarjeta FPGA

Una entrada por tarjeta: **Board Name**, frecuencia del reloj de referencia SI y SO (Hz), número
de frames en DMA, ventana de sincronización de frames, tolerancia de sincronización (µs),
profundidad de la FIFO LLP y las **Routing Signals** (origen → destino, por ejemplo
`PXI_Trig1 → Start_Trig`).

![Configuración: valores predeterminados de la tarjeta FPGA](images/11_settings_fpga.png)

## Configuraciones de debayer

Cada configuración tiene un nombre, el ancho y el alto de la imagen, un **Input Format** y un
**Output Format** (formato de imagen, parámetro del formato, tamaño de datos, profundidad de
bits por canal, big endian), un parámetro de conversión, el dispositivo preferido y el
alternativo (GPU o CPU) y el tipo de imagen.

![Configuración: configuraciones de debayer](images/12_settings_debayer.png)

Las listas se guardan en `ui_config.json`. **Export** e **Import** las copian entre
instalaciones, y **Reset to defaults** restaura las listas originales. En modo web, solo la PC
que ejecuta Vision Studio puede modificarlas; las demás PC las ven en modo de solo lectura.

# Crear una configuración de tester

1. Elige **New Tester** en la pantalla de inicio o **File › New › Tester**. Primero,
   Vision Studio pide la **configuración de proyecto** a la que corresponde el tester.
   Selecciónala en la lista y presiona **Create tester**.

   ![Elegir el proyecto de un tester nuevo](images/13_new_tester_pick_project.png)

2. Llena el nodo del tester: **Application Name**, **Version**, **Author**, **Email Address** y
   **Date**.
3. Haz clic derecho en el tester y elige **Add Mode**. La lista ofrece los modos del proyecto.
   Cada modo se puede agregar una vez. **Multiple Display** aparece solo cuando el proyecto habilita
   la función EMC, y solo en CaptureMode; se guarda como `multiple_display` (false si no se activa).
   Si está activado, el backend muestra las imágenes en sus propias ventanas: en modo Run, elegir un
   canal virtual no envía Show Image ni Refresh Image, e Image Display no muestra imagen en vivo.
4. Haz clic derecho en el modo y elige **Add Camera Model**. Selecciona el modelo de cámara del
   proyecto y llena los datos del banco: **Device Manufacturer**, **Device Model**,
   **Device Resource** (por ejemplo `PXI1Slot2`), **Bit File**, **Datalogger Configuration** y
   **FPGA Board Defaults**. El **Device Mode** se obtiene del nombre del archivo de bits.

   ![Un modelo de cámara del tester](images/14_tester_camera.png)

5. Haz clic derecho en el modelo de cámara y elige **Add Channel**. En PassthroughMode la opción
   es **Add Channel Pair**: un canal de entrada (SI) y el canal de salida (SO) al que se
   transfiere. Cada canal incluye un **I2C Worker**.

   ![Un par de canales en PassthroughMode](images/15_tester_channel_pair.png)

6. Haz clic derecho en el canal y elige **Add Virtual Channel**. Cada canal virtual incluye un
   **Frame Analysis Worker**.
7. Presiona **F5** para validar y **Ctrl+S** para guardar. El archivo se llama
   `<Application Name>_v<version>.json` y se escribe en la carpeta de testers.

## Duplicar canales

**Duplicate** (**Ctrl+D**) sobre un canal crea una copia con los mismos valores, el mismo I2C
worker y los mismos canales virtuales. La copia recibe el siguiente canal libre
(SI0 → SI1 → SI2 …) y un nombre numerado (CH0 → CH0 (1) → CH0 (2) …). En PassthroughMode, la
salida también recibe el siguiente canal SO libre. Cuando todos los canales están ocupados,
Vision Studio lo rechaza con un mensaje.

![Duplicar un canal](images/16_channel_menu_duplicate.png)

## El I2C worker

El **I2C Worker Mode** es **Monitoring** o **Monitoring & Checking**. Con
**Monitoring & Checking**, el editor muestra la **I2C Checking Config**: los **Register Monitor**,
**Error Counters** y **Temperature Monitor** que el worker verifica. Empiezan como una copia del
I2C Monitoring del modelo de cámara del proyecto y puedes editarlos aquí para este tester: la
primera edición crea la copia propia del tester, que se guarda en el archivo del tester. El
proyecto nunca cambia. **Reset to project** vuelve al I2C Monitoring del proyecto.

![El I2C worker con Monitoring & Checking](images/17_i2c_worker_checking.png)

## Canales virtuales

Un canal virtual del tester selecciona un canal virtual del modelo de cámara del proyecto y una
**Debayer Configuration** de la configuración.

![Un canal virtual del tester](images/18_tester_vc.png)

## Lo que agrega Save

Un archivo de tester es autónomo. Al guardar, Vision Studio también escribe los valores que ya
existen en otros lugares: el hardware, el sensor de imagen y la información de frames del
proyecto; los valores predeterminados de la tarjeta FPGA y las configuraciones de debayer de la
configuración; y las rutas completas del archivo de bits, del datalogger y de los archivos I2C.
Las claves de un archivo abierto que Vision Studio no edita se escriben de vuelta sin cambios.

# Iniciar una ejecución de prueba

**Start** está en la barra de herramientas y solo está activo mientras hay una configuración de tester abierta.
**Validate** (**F5**) y **Camera Flashing…** están en el menú **File**.

Cuando presionas **Start**, Vision Studio:

1. espera a que se carguen el proyecto y las carpetas del banco del tester;
2. se niega a iniciar si no puede leer el proyecto o si la configuración tiene errores (en ese
   caso no se envía nada);
3. envía la configuración completa del tester al backend como una solicitud NATS en el asunto
   (subject) `vision.loadTesterConfig`. El contenido es exactamente el JSON que escribe Save.

La respuesta aparece en la pestaña **Backend** del panel inferior, con la hora, el asunto y el
tiempo de ida y vuelta, y también como una notificación breve.

![La respuesta del backend después de Start](images/19_started_backend_tab.png)

* Una respuesta JSON con `"status": "error"`, `"failed"` o `"nok"`, o con `"ok": false` o
  `"success": false`, significa que el backend la rechazó. Se muestra su `message` y el editor
  permanece en modo de edición.
* Cualquier otra respuesta significa que la ejecución inició. **Start** cambia a **Stop** y la
  barra de estado muestra **Running**.
* Si ningún backend responde (sin receptor, tiempo agotado o servidor inaccesible),
  Vision Studio lo indica y **Start** sigue disponible.

**Stop** envía `vision.stop` con contenido vacío `{}` al backend (respuesta
`{"status":200,"data":{"status":"stopped"}}`) y termina la ejecución. Si el backend no lo
confirma, la ejecución termina de todos modos en Vision Studio y la pestaña Backend lo indica.
Abrir otra configuración también termina la ejecución (sin mensaje al backend).

**Al cerrar Vision Studio** (la ventana, o **Quit** en la bandeja en modo web) se envía
`vision.close` `{}`, que también cierra el backend. Vision Studio espera la respuesta como
máximo 3 segundos.

**Estado del backend.** La barra de estado muestra el estado del backend. Vision Studio pregunta
en `vision.healthCheck` (contenido `{}`) al iniciar, 20 segundos después de enviar **Start** y cada 5 minutos; haga clic en el elemento
para preguntar ahora. La respuesta `{"application_active":…,"timestamp":…,"healthy":…}` se
muestra así:

| Barra de estado | Significado |
| --- | --- |
| Backend healthy (verde) | `application_active` y `healthy` son true: el backend está en ejecución y sus workers están activos (tarjeta FPGA inicializada) |
| Backend running · workers not active (ámbar) | el backend está en ejecución, `healthy` es false |
| Backend: not running (rojo) | `application_active` es false |
| Backend: no reply (rojo) | no hay respuesta del servidor NATS ni del backend |

La información emergente muestra ambos valores y la marca de tiempo del backend. La pestaña
Backend lista las consultas manuales y cada cambio de estado, no cada consulta de 5 minutos.

# Modo Run

Mientras hay una ejecución activa, la configuración está bloqueada:

* El tester, el modo y todos los demás nodos aparecen en gris. No se puede agregar, duplicar,
  eliminar, deshacer ni editar nada. El menú del nodo muestra *Locked while running*.

![El nodo del tester bloqueado en modo Run](images/20_run_locked_root.png)

Los modelos de cámara y los canales tienen páginas adicionales. Sus comandos van al backend de
visión como solicitudes NATS. La pestaña **Backend** muestra cada comando con su solicitud y la
respuesta del backend. Si el backend rechaza un comando o no responde, una notificación explica
el motivo y el estado no cambia.

> **Nota:** El **Camera Model Name** y el **Channel Name** se envían como `cameraModel` y
> `channel` y forman parte de los asuntos NATS. El Camera Model Name no puede contener espacios,
> puntos, `*` ni `>`.

## Modelo de cámara: Status

* **Connect All** conecta todos los canales del modelo de cámara (`vision.channel.connect`). La
  respuesta también incluye el tiempo del primer frame de cada canal.
* **Start Logging** / **Stop Logging** (`vision.logging.startStop`) y, mientras se registra,
  **Pause Logging** / **Resume Logging** (`vision.logging.pauseResume`).
* **Start Continuous Monitoring** / **Stop Continuous Monitoring** activan o desactivan la
  verificación I2C de cada canal (`vision.channel.i2cCheck`, una solicitud por canal).
* Los indicadores muestran el estado de conexión, registro y monitoreo.
* **Streaming status** muestra un mosaico por canal, bajo su tarjeta. Cada canal virtual es una fila
  con la tasa de cuadros (grande, con la tendencia del último minuto), frames, tamaño, tasa de bits
  y frames perdidos. Un resumen arriba cuenta los canales por estado; el color y la etiqueta del
  mosaico indican su estado:
  * **Streaming** (verde): llegó información de frames en los últimos dos segundos.
  * **Dropping frames** (ámbar, ▲): el contador de frames perdidos subió en los últimos 10
    segundos. **Frame errors** en el mosaico abre la página Frame Analysis Worker del modelo de
    cámara.
  * **No data** (gris): sin información de frames por más de dos segundos; los últimos valores se
    quedan, en gris. **Connect** en el mosaico vuelve a conectar el canal.
  * **Not connected**: ninguna información de frames desde Start.

  Los canales del árbol muestran el mismo estado con un punto pequeño. **Show image** abre el
  primer canal virtual del canal, **Channel status** su página Status. **Table** cambia a la vista
  de árbol anterior (tarjeta › canal › VC › valores); la elección se guarda. Vision Studio escucha
  `vision.frameInfo.<Camera Model Name>.*` y actualiza los valores hasta diez veces por segundo;
  **Live** junto al título indica que está escuchando.

![La página Status de un modelo de cámara con información de frames en vivo](images/21_run_camera_status.png)

## Modelo de cámara: Pulse

La página **Pulse** (solo modelos de cámara en CaptureMode) configura la generación de pulsos de un canal del modelo de cámara:

* **Channel**, **Pulse Mode**, **T High** y **T Low** en unidades de 0.1 µs (10000 = 1 ms; el
  valor en µs aparece junto al campo), **SerDes ID**, **GPIO** y las doce casillas
  **Output Enable** de 0 a 11.
* **Update** envía la configuración (`vision.set.pulse.configuration`). El indicador muestra si
  el backend la aceptó como válida.
* **Start** y **Stop** inician y detienen el pulso (`vision.start.pulse`, `vision.stop.pulse`).

![La página Pulse de un modelo de cámara](images/23_run_camera_pulse.png)

## Modelo de cámara: Reaction FuSa

Cuando el modelo de cámara del proyecto tiene reglas de análisis de reacción (**Fault Injection ›
Reaction Analysis**, CaptureMode), el modelo de cámara del tester obtiene un nodo **Reaction FuSa** y
las reglas se guardan en el archivo del tester como `reactionAnalysis`. En el tester las reglas son de
solo lectura: edítalas en el proyecto. Sin el archivo del proyecto se usan las reglas guardadas en el
tester.

En modo Run, la página **Reaction FuSa** del nodo permite elegir una regla (**Reaction Rules
(FuSa)**) y un **Channel**, muestra la regla (nombre, descripción, trigger y expectativa) y la
verifica con **Check FuSa**: `vision.channel.fusaCheck`
`{"reaction_analyzer_config":<regla>,"channelName":"CH0","cameraModel":"Renault"}`. La respuesta
`{"fusa_time":22,"status":"passed","data":"DEBA","code":200}` llena **Time taken for Reaction
(FuSa Time ms)**, **Status** (con los datos como bytes, p. ej. `0xDE, 0xBA`) y la luz **Pass_Fail** (verde aprobado, rojo reprobado). Cada
verificación aparece en la pestaña Backend.

## Modelo de cámara: Fault Injection (PassthroughMode)

Cuando el modelo de cámara del proyecto tiene fallas de PassthroughMode (**Fault Injection ›
Passthrough Faults**), un modelo de cámara del tester en PassthroughMode obtiene un nodo **Fault
Injection** con **Embedded Line Injection** e **I2C Injection**. Las fallas son de solo lectura en el
tester (edítelas en el proyecto) y no se guardan en el archivo del tester. Los números se muestran
como en el banco: direcciones, data identifier, posición y posición del CRC en hexadecimal; el canal
virtual `0xFF` significa todos los canales virtuales.

En modo Run:

- **Embedded Line Injection**: elija una falla y presione **Enable Fault**:
  `vision.faultInjection.setEmbeddedLineFault`
  `{"cameraModel":"SVS","fault":{<falla>},"enableFault":true}`. La respuesta `{}` la marca como activa.
- **I2C Injection**: marque una o más fallas (**Select all** marca todas); las fallas marcadas se
  muestran abajo y **Enable** las envía como una lista: `vision.faultInjection.setI2CFault`
  `{"cameraModel":"SVS","fault":[<falla>, …],"enableFault":true}`.
- **Disable** envía de nuevo las fallas activas con `"enableFault":false`.

Cada solicitud y su respuesta aparecen en la pestaña Backend; una solicitud rechazada deja el estado
como estaba y muestra el mensaje del backend.

## Modelo de cámara: Frame Analysis Worker

La pestaña **Frame Analysis Worker** muestra los errores de frame que encontró el worker de análisis
de frames del backend. **Fetch** consulta cada canal del modelo de cámara
(`vision.errorInfo.frameErrorMonitoring` `{"cameraModel":"sample","channel":"front","option":"500"}`,
una solicitud por canal). **Enable Auto Fetch?** repite la consulta cada **Interval (Sec)** segundos
(20 por omisión) mientras se muestra la pestaña; **Clear** vacía la página. Las consultas manuales
aparecen en la pestaña Backend.

Los errores se muestran como **mosaicos**, uno por canal:

* La etiqueta de arriba: **No errors** (verde), **N errors** (rojo, ▲), **Failed** (falló la
  consulta de ese canal; se muestra el mensaje del backend) o **Not fetched**. Sobre los mosaicos, un
  resumen cuenta los canales con y sin errores.
* **Errores por tipo** (el texto antes de los dos puntos, p. ej. *CRC Error*), los más frecuentes
  primero, con cuántas veces ocurrieron y cuándo fue la última (hora de esta PC).
* **Latest**: las cinco entradas más recientes (hora y *Error: Message*); **Show all N** las muestra
  todas.

**Table** (arriba a la derecha) cambia a la lista de todos los canales juntos, los más recientes
primero: **Timestamp** (hora de esta PC), **Error** (error y mensaje, p. ej. *CRC Error: 26
ocurrencies in the last second*) y **Channel**. **Tiles** regresa; la elección se recuerda.

El nodo **Frame Analysis Worker** de un canal virtual tiene la misma página (junto a su
Configuration), solo para su propio canal: un mosaico.

## Canal: Status

* **Streaming status** (arriba): el mosaico de este canal, como en la página Status del modelo de
  cámara. **Connect** conecta este canal.
* **First valid frame:** el **First Frame time (ms)** del canal, que llenan **Connect** y
  **Connect All**.
* **Camera power:** **State** (Enable o Disable), **Execute** y la **Response** del backend.
* **Send file:** elige un archivo de texto I2C de la carpeta I2C (se muestra la ruta completa) y
  presiona **Execute**. **Completed?** se enciende cuando el archivo se envió; **Response**
  muestra los bytes de respuesta del backend en hexadecimal y decimal, p. ej. `0x2C (44)`.
* **Power measurements:** **Get Voltage** y **Get Current**.

![La página Status de un canal](images/22_run_channel_status.png)

## Canal: I2C Transaction

Una lectura o escritura I2C en el canal: **Slave Address** (hex), **Mode** (dirección de
registro de 8 Bit o 16 Bit), **Operation** (Read o Write), **Number of Bytes to Read**,
**Input Data** (bytes en hex) y **Execute**. La respuesta del backend aparece en **Response**.

![La página I2C Transaction de un canal](images/24_run_channel_i2c.png)

> **Nota:** Los comandos del canal usan estos asuntos NATS: `vision.channel.getFirstFrame`,
> `vision.channel.powerEnable` / `vision.channel.powerDisable` (según el **State**),
> `vision.channel.sendI2CFile` (con la ruta completa del archivo), `vision.channel.getVoltage`,
> `vision.channel.getCurrent` y `vision.channel.sendI2C`. La respuesta I2C se muestra en
> hexadecimal y decimal, por ejemplo `0x37 (55)`.

## I2C worker: registro de mediciones

En modo Run, el **I2C Worker** de un canal tiene las páginas **Configuration**,
**I2C Transactions**, **Register Monitoring**, **Error Count** y **Temperature**. Muestran lo que
el backend registra para este canal en su base de datos de mediciones:

* **Fetch Options** (**Latest 500**, **Latest 5000**, **Latest 10000** o **All**), **Enable Auto Fetch?** con
  **Interval (Sec)** y **Fetch**. Cada página envía una consulta en
  `vision.measurements.query_measurements` por las filas de este canal (el **Channel Name**) y las
  muestra de la más reciente a la más antigua. La obtención automática funciona mientras la página
  está abierta.
* **I2C Transactions:** fecha y hora, comando (dirección del esclavo y registros), operación y
  salida del esclavo.
* **Register Monitoring:** fecha y hora, comando, salida del esclavo, texto del error y estado.
  Las filas con falla aparecen en rojo y la línea sobre la tabla las cuenta.
* **Error Count:** las mismas columnas más el valor del contador.
* **Temperature:** una gráfica de cada sensor en el tiempo, con los límites mínimo y máximo como
  líneas punteadas (pasa el cursor para ver los valores), y una tabla con la temperatura real,
  mínima y máxima, error y estado. Los límites vienen de la fila registrada o, si no, de la fila
  del **Temperature Monitor** cuya **Description** coincide con el sensor.

![La página Temperature de un I2C worker](images/25_run_worker_temperature.png)

## Canal virtual: Image Display

En el modo Run, un **canal virtual** tiene las páginas **Configuration**, **Image Display**,
**Embedded Line Info** y **Frame Analysis**.

* **Save Image** guarda el cuadro actual como mapa de bits, **Save Raw** como datos sin procesar
  (big endian, `.bin`). El backend guarda ambos en la carpeta de **Save to**, una carpeta en la PC
  del backend (predeterminada `C:\log`; Vision Studio recuerda la última).
* Al seleccionar un canal virtual en el modo Run, Vision Studio cambia la visualización de imagen
  del backend a ese canal. **Show Image** lo hace de nuevo manualmente. Cuando el **Streaming Mode**
  del canal es **Single**, se envía enseguida un **Refresh Image** para mostrar el cuadro del nuevo canal.
* Con **Live** activado, el visor muestra la imagen en vivo del backend, redibujada cada 33 ms
  desde su memoria compartida en esta PC. El ancho y el alto vienen del canal virtual en la
  configuración del probador. Desactive **Live** para ver la última imagen guardada.
* **Refresh Image** muestra el cuadro más reciente sin guardarlo. Solo está disponible cuando el
  **Streaming Mode** del canal es **Single**; en **Continuous** está desactivado.
* **Save Multiple** guarda **# of Images** cuadros uno tras otro, en el **Format** BMP, RAW o
  BMP + RAW. Se detiene en el primer error.
* Los archivos guardados aparecen debajo de los botones. La última imagen se muestra en el visor
  cuando Vision Studio puede leer el archivo (en la misma PC o mediante una carpeta compartida).
* Herramientas a la izquierda: **Zoom** (clic o rueda del mouse; Mayús-clic aleja), **Puntero**
  (posición del píxel y valor RGB en la línea bajo la imagen), **Desplazar**, **Retícula**,
  **Ajustar** y **1:1**.

![La página Image Display de un canal virtual](images/26_run_vc_image.png)

**Separar la imagen.** En modo Run, haz clic derecho en un canal virtual y elige **Pop out image**
para ver su imagen en vivo en una ventana propia (con las mismas herramientas de zoom, puntero,
desplazamiento y retícula). En el modo de streaming Single la ventana tiene **Refresh Image**; en
Continuous no. La solicitud pasa por la ventana principal y aparece en la pestaña Backend. Elegir
otro canal o canal virtual en la ventana principal cierra la ventana; elegir su modelo de cámara o
su propio canal la deja abierta. Stop también la cierra.

## Canal virtual: Embedded Line Info

* **Get EL Info** lee la embedded line del cuadro actual. **Response** muestra cuántos elementos
  llegaron. La tabla tiene dos páginas: **EL Information** (nombre, datos en hex, valor calculado)
  y **Bitwise Monitoring** (nombre, hex, binario, errores). Las filas con errores aparecen en rojo.
  Los valores sin procesar están en **EL Raw**, debajo de la tabla.
* **Save to CSV** guarda la página mostrada como archivo CSV.
* **Save Lines** hace que el backend guarde **# of Lines** embedded lines a partir de
  **Position** y muestra su respuesta en la tabla.

![La tabla Bitwise Monitoring de un canal virtual](images/27_run_vc_el.png)

## Canal virtual: Frame Analysis

**Frame Analysis** muestra **FPS**, **Frame Counter**, **Width** y **Height** de este canal virtual
a partir del registro de mediciones del backend: los últimos 500 valores de cada uno, obtenidos
cada 30 segundos mientras la página está abierta (**Every 30 s**) y con **Refresh**. Cada señal
tiene su propia gráfica sobre un eje de tiempo común. Pase el mouse sobre una gráfica para leer los
cuatro valores en ese instante. Desmarque la casilla de una señal para ocultar su gráfica.

![La página Frame Analysis de un canal virtual](images/28_run_vc_frames.png)

> **Nota:** Los comandos del canal virtual usan estos temas NATS: `vision.channel.frameGrab`
> (Save Image, Save Raw, Save Multiple), `vision.show.imageDisplay`, `vision.image.refresh`, `vision.image.getELInfo` y
> `vision.image.saveEL`. Frame Analysis consulta `vision.measurements.query_measurements` por el
> record `Frame_Measurement`.

# Open bench

Después de **Start**, la barra de herramientas cambia entre tres vistas del banco en ejecución:

* **Cockpit**: una pared de cámaras con los canales elegidos y un panel lateral para el canal seleccionado.
* **Classic**: el árbol y las páginas de ejecución descritas en *Run mode*.
* **Sequence**: el ejecutor de secuencias de prueba (vea *Secuencias de prueba*).

**Start** siempre abre **Classic**.

## Elegir los canales

La primera vez que elige **Cockpit** después de **Start** se abre *Which cameras do you want to watch?*. Elija hasta 4 canales, de
cualquier modelo de cámara. La vista previa muestra la distribución: 1 canal llena la pantalla, 2
quedan lado a lado y 3 o 4 usan una cuadrícula de 2 × 2. **Show channels** envía
`vision.channel.selection` `{"cameraModel":"…","channels":[…]}` por cada modelo de cámara; las
solicitudes aparecen en la ventana antes de enviarse. **Cancel** deja la vista como estaba y no
avisa nada al backend. **Remember for this tester** preselecciona los mismos canales la próxima vez.
**Show channels** en el Cockpit abre la ventana otra vez en cualquier momento.

![Elegir los canales para el Cockpit](images/29_open_bench_picker.png)

> **Nota:** Por ahora el backend escribe una sola imagen en vivo. El primer canal se muestra en
> vivo; los otros mosaicos muestran su información de frames y el botón **Show live here**, que
> cambia la imagen en vivo a ese canal (`vision.show.imageDisplay`).

## Cockpit: la pared de cámaras

Cada mosaico muestra la imagen del canal y, debajo, su información de frames (estado, tamaño, tasa
de bits, frames perdidos), con los fps arriba. Haga clic en un mosaico para seleccionarlo: el panel
lateral controla entonces ese canal:

* **Connect**, **Open viewer** y **All controls** (cambia a Classic, en la página Status del canal);
* **Camera power** encendido/apagado, con voltaje y corriente, medidos otra vez cada 10 segundos si está marcado;
* **First valid frame** con **Measure**;
* **I2C**: Read o Write con dirección del esclavo, modo de registro, número de bytes y datos
  (`vision.channel.sendI2C`), con la respuesta debajo.

![La pared de cámaras con el panel lateral](images/30_open_bench_cockpit.png)

## El visor de imagen

Haga doble clic en un mosaico (o **Open viewer**) para ver el canal en tamaño completo. Las
herramientas de la izquierda hacen zoom, desplazan, ajustan y muestran el píxel bajo el cursor;
**Thirds grid**, **Clipping** y **Focus peaking** ponen guías sobre la imagen. A la derecha: el
histograma, *Live quality* (exposición, contraste, píxeles saturados y empastados, nitidez, revisión
de imagen congelada) y **Save image** / **Save RAW** (`vision.channel.frameGrab`, en la carpeta
definida en la página Image Display del canal). **Camera wall** regresa a la pared.

![El visor de imagen](images/31_open_bench_viewer.png)

# Secuencias de prueba

Una secuencia de prueba es una lista de pasos que Vision Studio ejecuta solo en el tester en
ejecución: energía, conexión, medición, stream, I2C, embedded line, inyección de fallas, revisiones
FuSa, programación de la cámara, captura de imágenes y revisiones del operador. Cada resultado se
revisa contra límites, y la ejecución termina con un veredicto y un archivo de resultados. Las
secuencias son archivos `<sequenceId>_v<version>.sequence.json` en la carpeta de secuencias
(`[app] sequence_dir`); el Config Manager las comparte como proyectos y testers.

## Escribir una secuencia

**New Sequence** en la pantalla de inicio (o **File › New › Sequence**) pregunta para qué tester es
la secuencia y empieza con una prueba rápida del primer canal: encender, esperar, voltaje y
corriente, conectar, stream de 5 s, leer el ID del sensor, una revisión de imagen, capturar una
imagen y, como limpieza, apagar. **Open Sequence…** y los archivos de la pantalla de inicio abren
una existente.

![El editor de secuencias](images/32_sequence_editor.png)

* **Steps** a la izquierda corren en orden; los pasos de **Cleanup – always runs** corren al final,
  también después de una falla o **Abort**. Arrastre un paso para moverlo, o use las flechas
  (**Alt+↑/↓**). Los botones sobre el paso lo duplican, eliminan o desactivan (**On**).
* **Add** agrega un paso después del seleccionado. Elija su tipo:

![Agregar un paso](images/33_sequence_add_step.png)

| Tipo de paso | Qué hace |
| --- | --- |
| Hardware control | enciende/apaga, conecta, mide voltaje y corriente, primer frame válido |
| Frame analysis | escucha la información de frames un tiempo: fps, tamaño, tasa de bits, frames perdidos |
| I2C transaction | una lectura o escritura I2C; revisa los bytes leídos |
| Continuous monitoring | inicia o detiene el monitoreo I2C de uno o todos los canales, o revisa lo que registró: durante el paso, o todo desde que se inició |
| Logging | inicia, detiene, pausa o reanuda el registro de un modelo de cámara |
| Embedded line | lee un elemento de la embedded line, o guarda líneas |
| Fault injection | enciende o apaga una falla de Passthrough |
| FuSa check | ejecuta una regla de análisis de reacción del proyecto |
| Camera flashing | SerDes, boot loader, borrado y firmware, en este orden |
| Snap image / Show image | guarda BMP / RAW, o muestra un canal virtual en vivo |
| Operator check | una pregunta que el operador responde con Pass o Fail |
| Wait | espera algunos milisegundos |

El registro y el monitoreo que inició una secuencia se detienen cuando esta termina, también después
de una falla o **Abort**. Para dejarlos encendidos, ponga **When the sequence ends** del paso de
inicio en **Leave it on**.

* **What it does** contiene los parámetros del paso. Los modelos de cámara, canales, fallas y
  reglas se eligen del tester (**Check against tester** arriba).
* **Expected results**: para cada resultado una condición (**between**, **at least**, **at most**,
  **equals**) y sus valores. Un resultado sin condición se mide, se muestra y se guarda de todos modos.
* **If it fails, and details**: **On failure** (continuar o detener la secuencia), **Retries**,
  **Timeout (ms)**, **Requirement ID** y **Step ID**.
* **Settings**: ID, título y versión de la secuencia (también forman el nombre del archivo), el
  tester y qué hace por omisión un paso que falla. **Variables**: nombres como `cam` y `ch`, usados
  como `${cam}` en los pasos.

La etiqueta de arriba muestra **Ready to run** o el número de problemas; los problemas aparecen
debajo de los pasos y llevan a su paso. **Ctrl+Z** / **Ctrl+Y** deshacen y rehacen, **Ctrl+S** guarda en
la carpeta de secuencias.

## Ejecutar una secuencia

Abra el tester, presione **Start** y elija **Sequence**. **Open…** muestra la carpeta de
secuencias (**Browse…** para otro archivo). Primero el archivo se revisa contra el tester en
ejecución: un archivo con problemas los lista y no puede correr. **Edit** abre la secuencia en el
editor, revisada contra el tester en ejecución; al guardar se carga la nueva versión.
**New sequence for this tester** empieza con la prueba rápida.

**Run** la inicia. Cada paso muestra su tiempo y se pone verde (pasó), rojo (falló) o gris
(omitido). Mientras corre una secuencia, el cambio de vista y **Stop** la esperan: **Pause** se
detiene antes del siguiente paso, **Abort** detiene el actual (los pasos de limpieza sí corren).
Una revisión del operador muestra su pregunta con la imagen en vivo del canal; responda con **Pass**
o **Fail**, o con las teclas **P** y **F**. Sin respuesta a tiempo, el paso se omite.

![Una revisión del operador durante una ejecución](images/34_sequence_prompt.png)

## Resultados

Al final la barra muestra el veredicto (**Passed**, **Failed**, **Error** cuando un paso no pudo
correr, o **Aborted**) y los conteos. Haga clic en un paso para ver su mensaje y cada medición con
su límite y **OK** / **NOK**. **Save result** guarda `<sequenceId>_<yyyymmdd_hhmmss>_result.json` con
cada paso, sus mediciones, límites y tiempos. **Run again** la repite.

![Una ejecución terminada: el paso que falló se explica](images/35_sequence_result.png)

> **Nota:** Una falla que la secuencia encendió y no volvió a apagar se apaga después de los pasos
> de limpieza, como un paso extra *Switch off fault …*. Un firmware que se está escribiendo nunca se
> interrumpe: Abort espera a que termine. El formato completo del archivo está en `docs/sequences.md`.

# Camera Flashing

**File › Camera Flashing…** abre la ventana de programación (flashing). Solo está disponible durante una
ejecución (después de **Start**) y sin una secuencia corriendo; una secuencia también puede programar (tipo de paso *Camera flashing*). La
ventana es modal: el editor de atrás no se puede usar hasta cerrarla (**×** o **Esc**).

1. **SERDES Initialization.** *Select Camera Model (Board Name)* lista los modelos de cámara del
   tester abierto; *Select Input Channel* lista después los canales de ese modelo. **Initialize
   SERDES** envía `vision.channel.connect` `{"cameraModels":"<modelo>","channelNames":["<canal>"]}`.
2. **Boot Loader Configurations.** Elija el script del boot loader (**…**, solo `.txt`) y
   presione **Flash Boot Loader**: `vision.channel.sendI2CFile`
   `{"cameraModel","channelName","filepath":"<ruta completa>"}`, respuesta `{"completed":true,"Response":[44]}`.
3. **Erase Flash memory.** Lo mismo con el script de borrado (`.txt`) y **Erase Flash**.
4. **Flash Firmware.** Elija el firmware (`.bin`) y presione **Flash Firmware**:
   `vision.channel.flashFW` `{"cameraModel","channelName","filepath"}`. Cuando el backend
   responde *flashing started*, la barra **Progress** sigue `number_of_bytes_written` /
   `total_byte` de `vision.cameraflash.progress`; `vision.cameraflash.complete`
   (`"completed?":true`) la termina. Un `error_status` con `"status":true` marca la programación
   como fallida.

La luz redonda junto a cada botón muestra el resultado: negro = no ejecutado, ámbar = en curso,
verde = listo, rojo = falló o sin respuesta. El área de mensajes de abajo lista cada paso y respuesta;
la pestaña Backend tiene las solicitudes y respuestas completas.

> **Nota:** Las rutas se envían al backend, que abre los archivos, así que deben ser rutas en la
> PC del backend. En modo web un navegador no puede dar la ruta de un archivo: escriba la ruta
> completa. Las rutas se recuerdan para la próxima vez. Cerrar la ventana durante la programación
> del firmware pide confirmación; el backend sigue programando.

# Atajos de teclado

En macOS usa **Cmd** en lugar de **Ctrl**.

| Teclas | Acción |
| --- | --- |
| Ctrl+N (en el navegador: Alt+Ctrl+N) | Nuevo proyecto |
| Ctrl+O | Abrir un proyecto o tester |
| Ctrl+S | Guardar |
| Ctrl+Z / Ctrl+Y | Deshacer / Rehacer |
| F5 o Ctrl+Enter | Validar |
| Clic derecho, Shift+F10 o Insert | Menú del nodo: agregar, duplicar, eliminar |
| Ctrl+D | Duplicar modelo de cámara, canal virtual o canal |
| Del (con el foco en el árbol) | Eliminar nodo |
| ↑ ↓ ← → | Moverse por el árbol |
| F1 | Mostrar u ocultar el panel de detalles |
| Ctrl+, | Configuración |

# Solución de problemas

| Síntoma | Qué hacer |
| --- | --- |
| **Save** descarga el archivo en lugar de escribirlo | Estás usando el modo web desde otra PC. Guarda en la PC que ejecuta Vision Studio. |
| La barra de estado muestra *No folder access* | La página no tiene un programa Vision Studio detrás. Inicia el programa y abre su dirección. |
| **Start** está desactivado | Abre una configuración de tester. Start no está disponible para proyectos. |
| Advertencia *… the values saved in this file are used* (proyecto, valores predeterminados de la tarjeta FPGA, configuración de debayer) | Un archivo de probador contiene los valores del proyecto, los valores predeterminados de la tarjeta FPGA y las configuraciones de debayer. Si en esta PC falta el archivo del proyecto o la entrada de Settings indicada, Vision Studio advierte y usa los valores guardados; **Start** sigue funcionando. Agrega el proyecto o la entrada de Settings para volver a editar esos valores. |
| *Nothing is listening* o tiempo agotado después de **Start** | El backend de visión no está en ejecución o `[nats] url` apunta al servidor equivocado. Revisa el archivo INI. |
| Un archivo de bits genera una advertencia | El archivo de bits se generó para otra tarjeta de captura u otra densidad de IO. Elige el archivo que corresponda. |
| Un valor de una lista desplegable aparece como advertencia | El valor no está en la lista de Settings. Agrégalo en **Settings** o elige otro valor. |
| El puerto web está ocupado al iniciar | Cambia `[web] port` en el archivo INI o cierra el programa que usa el puerto. |
| **Streaming status** sigue vacío | Presiona primero **Connect All**. Si no aparece **Live**, revisa `[nats] url` y que el Camera Model Name no tenga espacios ni puntos. |
