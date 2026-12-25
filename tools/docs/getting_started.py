"""Records the getting-started video against a running program (web mode) with the fake backend.

    python tools/docs/getting_started.py <url> <out dir> <application name> [langs...]

Out: getting_started.mp4 (H.264, one subtitle track per language, switchable in any player),
getting_started.<lang>.vtt, getting_started.html (player page with a subtitle language menu).
The story: create a project, create a tester for it, Start, connect, watch the live data and the
image, Stop. A drawn cursor shows every click. Subtitles: CAPTIONS below (5 languages).
Run by tools/docs/make_docs.py; needs playwright (Chromium) and imageio-ffmpeg.
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from video_kit import Recorder, record  # noqa: E402

URL, OUT, APP = sys.argv[1], Path(sys.argv[2]), sys.argv[3]
LANGS = sys.argv[4:] or ["en", "zh-CN", "de", "pt-BR", "es-MX"]
PROJECT, TESTER = "Front_Camera_Demo", "Demo_Bench"

# One subtitle per scene. {app} = the application name (branding.ini). The interface stays in
# English in every language, so names of buttons and fields are kept in English.
CAPTIONS: dict[str, dict[str, str]] = {
    "intro": {
        "en": "{app}: in a few minutes we create a project, a tester for the bench, and run a test.",
        "zh-CN": "{app}：几分钟内创建一个项目、一个测试台配置，并运行一次测试。",
        "de": "{app}: In wenigen Minuten legen wir ein Projekt und einen Tester an und starten einen Test.",
        "pt-BR": "{app}: em poucos minutos criamos um projeto, um tester para a bancada e executamos um teste.",
        "es-MX": "{app}: en pocos minutos creamos un proyecto, un tester para el banco y ejecutamos una prueba.",
    },
    "new_project": {
        "en": "Start with New Project. The project describes the camera: modes, camera models, frames.",
        "zh-CN": "点击 New Project。项目描述相机：模式、相机型号和帧。",
        "de": "Zuerst New Project. Das Projekt beschreibt die Kamera: Modi, Kameramodelle, Frames.",
        "pt-BR": "Comece com New Project. O projeto descreve a câmera: modos, modelos de câmera, frames.",
        "es-MX": "Empiece con New Project. El proyecto describe la cámara: modos, modelos de cámara, frames.",
    },
    "project_info": {
        "en": "Fill in the project's details. Invalid entries are marked as you type.",
        "zh-CN": "填写项目信息。输入错误会立即标出。",
        "de": "Die Projektdaten eintragen. Ungültige Eingaben werden sofort markiert.",
        "pt-BR": "Preencha os dados do projeto. Entradas inválidas são marcadas enquanto você digita.",
        "es-MX": "Llene los datos del proyecto. Las entradas no válidas se marcan al escribir.",
    },
    "modes": {
        "en": "Right-click a node to add what belongs under it. Here: Project Modes › CaptureMode.",
        "zh-CN": "右键单击节点即可添加其下的内容。这里：Project Modes › CaptureMode。",
        "de": "Rechtsklick auf einen Knoten fügt hinzu, was darunter gehört. Hier: Project Modes › CaptureMode.",
        "pt-BR": "Clique com o botão direito num nó para adicionar o que vem abaixo dele. Aqui: Project Modes › CaptureMode.",
        "es-MX": "Haga clic derecho en un nodo para agregar lo que va debajo. Aquí: Project Modes › CaptureMode.",
    },
    "camera": {
        "en": "Add a camera model: its name, imager and serializer come from lists you keep in Settings.",
        "zh-CN": "添加相机型号：名称、图像传感器和串行器来自设置中的列表。",
        "de": "Ein Kameramodell hinzufügen: Imager und Serializer stammen aus den Listen in den Settings.",
        "pt-BR": "Adicione um modelo de câmera: imager e serializador vêm das listas mantidas em Settings.",
        "es-MX": "Agregue un modelo de cámara: el imager y el serializador vienen de las listas de Settings.",
    },
    "hardware": {
        "en": "The capture hardware: the board that grabs the camera's frames on the bench.",
        "zh-CN": "采集硬件：测试台上采集相机帧的板卡。",
        "de": "Die Capture-Hardware: die Karte, die am Prüfstand die Bilder der Kamera aufnimmt.",
        "pt-BR": "O hardware de captura: a placa que captura os frames da câmera na bancada.",
        "es-MX": "El hardware de captura: la tarjeta que captura los frames de la cámara en el banco.",
    },
    "vc": {
        "en": "A virtual channel with its frame outputs: what the camera sends, and in which size.",
        "zh-CN": "一个虚拟通道及其帧输出：相机发送的内容和尺寸。",
        "de": "Ein virtueller Kanal mit seinen Frame-Ausgängen: was die Kamera sendet und in welcher Größe.",
        "pt-BR": "Um canal virtual com suas saídas de frame: o que a câmera envia e em que tamanho.",
        "es-MX": "Un canal virtual con sus salidas de frame: qué envía la cámara y en qué tamaño.",
    },
    "save_project": {
        "en": "Save (Ctrl+S): the project is checked and stored in the project folder as Front_Camera_Demo_v1.0.0.json.",
        "zh-CN": "保存（Ctrl+S）：项目经过校验后以 Front_Camera_Demo_v1.0.0.json 保存到项目文件夹。",
        "de": "Speichern (Strg+S): Das Projekt wird geprüft und als Front_Camera_Demo_v1.0.0.json im Projektordner abgelegt.",
        "pt-BR": "Salvar (Ctrl+S): o projeto é verificado e gravado na pasta de projetos como Front_Camera_Demo_v1.0.0.json.",
        "es-MX": "Guardar (Ctrl+S): el proyecto se revisa y se guarda en la carpeta de proyectos como Front_Camera_Demo_v1.0.0.json.",
    },
    "new_tester": {
        "en": "Now the tester: New › Tester, for the project we just saved.",
        "zh-CN": "接下来是测试台配置：New › Tester，选择刚保存的项目。",
        "de": "Jetzt der Tester: New › Tester, für das eben gespeicherte Projekt.",
        "pt-BR": "Agora o tester: New › Tester, para o projeto que acabamos de salvar.",
        "es-MX": "Ahora el tester: New › Tester, para el proyecto que acabamos de guardar.",
    },
    "tester_camera": {
        "en": "Add the mode and the camera model on the bench: its FPGA board and bit file.",
        "zh-CN": "添加模式和测试台上的相机型号：其 FPGA 板卡和比特文件。",
        "de": "Modus und Kameramodell am Prüfstand hinzufügen: FPGA-Karte und Bitdatei.",
        "pt-BR": "Adicione o modo e o modelo de câmera na bancada: sua placa FPGA e o bit file.",
        "es-MX": "Agregue el modo y el modelo de cámara en el banco: su tarjeta FPGA y el bit file.",
    },
    "channel": {
        "en": "A channel: where the camera is plugged in, how it is powered, and its I2C start-up file.",
        "zh-CN": "通道：相机连接的位置、供电方式以及 I2C 启动文件。",
        "de": "Ein Kanal: wo die Kamera steckt, wie sie versorgt wird und ihre I2C-Startdatei.",
        "pt-BR": "Um canal: onde a câmera está conectada, como é alimentada e seu arquivo I2C de inicialização.",
        "es-MX": "Un canal: dónde se conecta la cámara, cómo se alimenta y su archivo I2C de arranque.",
    },
    "tester_vc": {
        "en": "Its virtual channel, with the debayer setting that turns the raw frames into an image.",
        "zh-CN": "它的虚拟通道，以及把原始帧转换为图像的 Debayer 设置。",
        "de": "Sein virtueller Kanal, mit der Debayer-Einstellung, die aus Rohdaten ein Bild macht.",
        "pt-BR": "Seu canal virtual, com a configuração de debayer que transforma os frames brutos em imagem.",
        "es-MX": "Su canal virtual, con el ajuste de debayer que convierte los frames en bruto en una imagen.",
    },
    "save_tester": {
        "en": "Save the tester. Everything is ready for the bench.",
        "zh-CN": "保存测试台配置。测试台准备就绪。",
        "de": "Den Tester speichern. Alles ist bereit für den Prüfstand.",
        "pt-BR": "Salve o tester. Tudo pronto para a bancada.",
        "es-MX": "Guarde el tester. Todo está listo para el banco.",
    },
    "start": {
        "en": "Start sends the tester to the backend. The configuration is locked while the test runs.",
        "zh-CN": "Start 将测试台配置发送给后端。测试运行期间配置被锁定。",
        "de": "Start schickt den Tester an das Backend. Während des Tests ist die Konfiguration gesperrt.",
        "pt-BR": "Start envia o tester ao backend. A configuração fica bloqueada durante o teste.",
        "es-MX": "Start envía el tester al backend. La configuración se bloquea mientras corre la prueba.",
    },
    "connect": {
        "en": "Connect the camera and start logging: frame rate and counters update live.",
        "zh-CN": "连接相机并开始记录：帧率和计数器实时更新。",
        "de": "Kamera verbinden und Logging starten: Bildrate und Zähler laufen live mit.",
        "pt-BR": "Conecte a câmera e inicie o registro: taxa de quadros e contadores atualizam ao vivo.",
        "es-MX": "Conecte la cámara e inicie el registro: la tasa de cuadros y los contadores se actualizan en vivo.",
    },
    "image": {
        "en": "The virtual channel shows the camera's live image. Zoom, measure and save frames here.",
        "zh-CN": "虚拟通道显示相机的实时图像。可在此缩放、测量和保存帧。",
        "de": "Der virtuelle Kanal zeigt das Live-Bild der Kamera. Hier zoomen, messen und Bilder speichern.",
        "pt-BR": "O canal virtual mostra a imagem ao vivo da câmera. Aqui você amplia, mede e salva frames.",
        "es-MX": "El canal virtual muestra la imagen en vivo de la cámara. Aquí puede ampliar, medir y guardar frames.",
    },
    "stop": {
        "en": "Stop ends the test. Help › User manual explains every page in detail.",
        "zh-CN": "Stop 结束测试。Help › User manual 详细介绍每个页面。",
        "de": "Stop beendet den Test. Help › User manual erklärt jede Seite ausführlich.",
        "pt-BR": "Stop encerra o teste. Help › User manual explica cada página em detalhe.",
        "es-MX": "Stop termina la prueba. Help › User manual explica cada página a detalle.",
    },
}


def leave_picker(page):
    """After Start the channel picker opens on Open bench: "Not now", then the Classic view (tree and Run pages)."""
    page.wait_for_selector("[data-testid=channel-picker]", timeout=15000)
    page.get_by_test_id("channel-picker").get_by_role("button", name="Not now").click()
    page.wait_for_selector("[data-testid=channel-picker]", state="detached")
    page.get_by_test_id("bench-view").get_by_role("radio", name="Classic").click()

def lab(label: str):
    return re.compile(rf"^\s*{re.escape(label)}(?![A-Za-z])")


def story(r: Recorder) -> None:
    page = r.page
    field = lambda label: page.locator(".form-row", has=page.locator(".form-label", has_text=lab(label))).first.locator("input, select").first
    row = lambda label: page.locator(".tree-row", has=page.locator(".tree-label", has_text=label)).first

    def add(node: str, item: str) -> None:
        r.click(row(node), button="right")
        r.click(page.locator(".menu-item", has_text=item).first)

    def save(expect_name: str) -> None:
        r.key("Control+s")
        page.wait_for_timeout(400)
        for answer in ("Save anyway", "Replace"):   # warnings; the file from an earlier run
            if page.locator(".modal .btn", has_text=answer).count():
                r.click(page.locator(".modal .btn", has_text=answer))
                page.wait_for_timeout(400)
        page.wait_for_selector(f".topbar:has-text('{expect_name}'), header:has-text('{expect_name}')", timeout=10000)
        page.wait_for_function("() => !document.title.startsWith('●')", timeout=10000)
        r.wait(1200)

    page.goto(URL)
    page.wait_for_selector("[data-testid=start-screen]")
    page.locator(".theme-seg button[aria-label='Light theme']").click()
    r.wait(300)

    # ---- project
    r.say("intro")
    r.wait(3200)
    r.say("new_project")
    r.click(page.locator(".start-card[data-kind=project] .btn", has_text="New Project"))
    page.wait_for_selector(".tree-row")
    r.wait(1800)
    r.say("project_info")
    r.type(field("Author"), "Demo Engineer")
    r.type(field("Email Address"), "demo.engineer@example.com")
    r.type(field("Project Name"), PROJECT)
    r.wait(800)
    r.say("modes")
    add(PROJECT, "Add Project Modes")
    add("Project Modes", "Add CaptureMode")
    r.wait(900)
    r.say("camera")
    add(PROJECT, "Add Camera Models")
    add("Camera Models", "Add Camera Model")
    r.type(field("Model"), "Front_Camera")
    imager = field("Imager")
    r.choose(imager, [o.strip() for o in imager.locator("option").all_inner_texts() if o.strip() and not o.startswith("—")][0])
    ser = field("Serializer IC")
    r.choose(ser, [o.strip() for o in ser.locator("option").all_inner_texts() if o.strip() and not o.startswith("—")][0])
    r.wait(700)
    r.say("hardware")
    add("Hardware", "Add Capture Hardware")
    r.wait(1600)
    r.say("vc")
    add("Frame Information", "Add Virtual Channel")
    r.type(page.locator("#c-frameOutput-0-xSize"), "1920")
    r.type(page.locator("#c-frameOutput-0-ySize"), "1080")
    r.wait(900)
    r.say("save_project")
    save(PROJECT)

    # ---- tester
    r.say("new_tester")
    r.click(page.locator("#file-menu-btn"))
    r.at(page.locator(".menu-item", has_text="New").first)
    page.locator(".menu-item", has_text="New").first.hover()
    r.click(page.locator(".menu .menu-label").get_by_text("Tester", exact=True))
    page.wait_for_selector(".pick-project")
    if page.locator(".modal h3", has_text="Unsaved changes").count():
        r.click(page.locator(".modal .btn", has_text="Don't save"))
    pick = page.locator("#pick-project")
    target = [o for o in pick.locator("option").all_inner_texts() if o.startswith(PROJECT)][0]
    r.choose(pick, target)
    r.click(page.locator(".pick-project .btn-primary"))
    page.wait_for_selector(".tree-row:has-text('New_Tester')")
    r.wait(600)
    r.type(field("Application Name"), TESTER)
    r.type(field("Author"), "Demo Engineer")
    r.type(field("Email Address"), "demo.engineer@example.com")
    r.say("tester_camera")
    add(TESTER, "Add Mode")
    add("CaptureMode", "Add Camera Model")
    r.click(row("Front_Camera"))
    r.type(field("Camera Model Name"), "Front")
    r.type(field("Device Resource"), "PXI1Slot2")
    bit = field("Bit File")
    bits = [o.strip() for o in bit.locator("option").all_inner_texts() if o.strip().endswith(".lvbitx")]
    if bits:
        r.choose(bit, bits[0])
    r.wait(600)
    r.say("channel")
    add("Front", "Add Channel")
    page.wait_for_selector(".tree-row:has-text('I2C Worker')")
    r.click(page.locator(".tree-row", has_text="SI0").first)
    r.type(field("Channel Name"), "Front_CH")
    r.choose(field("Streaming Mode"), "Continuous")
    r.choose(field("I2C Commands File"), "front_init.txt")
    r.wait(600)
    r.say("tester_vc")
    add("Front_CH", "Add Virtual Channel")
    page.wait_for_timeout(500)
    vc = page.locator(".tree-row", has_text="VC0").first
    r.click(vc)
    deb = field("Debayer Configuration")
    opts = [o.strip() for o in deb.locator("option").all_inner_texts() if "1920" in o] or \
           [o.strip() for o in deb.locator("option").all_inner_texts() if o.strip() and not o.startswith("—")]
    r.choose(deb, opts[0])
    r.wait(600)
    r.say("save_tester")
    save(TESTER)

    # ---- run
    r.say("start")
    r.click(page.locator(".tb", has_text="Start"))
    page.wait_for_selector(".tb:has-text('Stop')", timeout=20000)
    leave_picker(page)
    r.wait(2500)
    page.add_style_tag(content=".toast { display: none !important; }")
    r.say("connect")
    r.click(page.locator(".tree-row", has_text="Front").first)
    r.click(page.locator(".btn", has_text="Connect All"))
    page.wait_for_selector("[data-testid=badge-connected].on", timeout=15000)
    r.click(page.locator(".btn", has_text="Start Logging"))
    page.wait_for_selector("[data-testid=badge-logging].on", timeout=15000)
    page.wait_for_selector("[data-testid=frame-tiles] .stile[data-state=streaming]", timeout=15000)
    r.at(page.get_by_test_id("frame-tiles"))
    r.wait(3500)
    r.say("image")
    hide = page.locator(".btn[title='Hide panel']")
    if hide.count():   # the Backend panel opened at Start: room for the image
        r.click(hide.first)
    r.click(page.locator(".tree-row", has_text="VC0").first)
    r.click(page.locator(".run-page", has_text="Image Display"))
    viewer = page.locator(".viewer-box").first
    viewer.wait_for(timeout=15000)
    viewer.evaluate("e => e.scrollIntoView({ block: 'center', behavior: 'smooth' })")
    page.wait_for_function("() => /\\d+ × \\d+ px/.test(document.querySelector('[data-testid=viewer-status]')?.innerText ?? '')", timeout=15000)
    r.at(viewer)
    r.wait(5000)
    r.say("stop")
    r.click(page.locator(".tb", has_text="Stop"))
    page.wait_for_selector(".tb:has-text('Start')", timeout=15000)
    r.wait(3000)
    r.end()


if __name__ == "__main__":
    record(story, CAPTIONS, OUT, "getting_started", f"{APP} – Getting started", APP, LANGS)
