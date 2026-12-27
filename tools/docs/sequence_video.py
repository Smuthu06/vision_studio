"""Records the test-sequence video against a running program (web mode) with the fake backend.

    python tools/docs/sequence_video.py <url> <out dir> <application name> [langs...]

Out: sequence.mp4 (one subtitle track per language), sequence.<lang>.vtt / .srt, sequence.html (player).
The story: New Sequence for the bench's tester (Backend_Bench), look at a step and its limits, add an
operator check, logging and continuous monitoring with a check of what it logged, name and save it; open the tester, Start, Sequence › Open… › Run, answer the operator
checks, see why a step failed, Edit its limit, run again, Save result, Stop.
Run by tools/docs/make_docs.py after the getting-started video, on the same bench.
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from video_kit import Recorder, record  # noqa: E402

URL, OUT, APP = sys.argv[1], Path(sys.argv[2]), sys.argv[3]
LANGS = sys.argv[4:] or ["en", "zh-CN", "de", "pt-BR", "es-MX"]
TESTER_FILE = "Backend_Bench_v1.0.0.json"           # tools/docs/bench/configurations/tester_configuration
SEQ_ID, SEQ_TITLE = "FRONT_SMOKE", "Front camera smoke test"
SEQ_FILE = f"{SEQ_ID}_v1.0.0.sequence.json"

# The interface stays in English in every language: names of buttons and fields are kept in English.
CAPTIONS: dict[str, dict[str, str]] = {
    "intro": {
        "en": "{app}: a test sequence runs its steps on the bench by itself and checks every result against limits.",
        "zh-CN": "{app}：测试序列会在测试台上自动执行各个步骤，并按限值检查每个结果。",
        "de": "{app}: Eine Testsequenz führt ihre Schritte selbst am Prüfplatz aus und prüft jedes Ergebnis gegen Grenzwerte.",
        "pt-BR": "{app}: uma sequência de teste executa seus passos sozinha na bancada e confere cada resultado com limites.",
        "es-MX": "{app}: una secuencia de prueba ejecuta sus pasos sola en el banco y revisa cada resultado contra límites.",
    },
    "new_seq": {
        "en": "On the start screen: New Sequence. Choose the tester the sequence is for.",
        "zh-CN": "在开始界面点击 New Sequence，选择该序列所用的测试台配置。",
        "de": "Auf dem Startbildschirm: New Sequence. Den Tester wählen, für den die Sequenz ist.",
        "pt-BR": "Na tela inicial: New Sequence. Escolha o tester para o qual a sequência é feita.",
        "es-MX": "En la pantalla de inicio: New Sequence. Elija el tester para el que es la secuencia.",
    },
    "template": {
        "en": "It starts as a smoke test for the tester's first channel: power, measure, connect, stream, I2C, image.",
        "zh-CN": "它从该测试台第一个通道的冒烟测试开始：上电、测量、连接、出流、I2C、图像。",
        "de": "Sie beginnt als Smoke-Test für den ersten Kanal: Strom, Messen, Verbinden, Streamen, I2C, Bild.",
        "pt-BR": "Ela começa como um smoke test do primeiro canal: energia, medição, conexão, stream, I2C, imagem.",
        "es-MX": "Empieza como una prueba rápida del primer canal: energía, medición, conexión, stream, I2C, imagen.",
    },
    "step": {
        "en": "Select a step to see its parameters and expected results: here voltage and current with min and max.",
        "zh-CN": "选择一个步骤可查看其参数和期望结果：这里是电压和电流的最小值与最大值。",
        "de": "Ein Schritt zeigt seine Parameter und erwarteten Ergebnisse: hier Spannung und Strom mit Min. und Max.",
        "pt-BR": "Selecione um passo para ver parâmetros e resultados esperados: aqui tensão e corrente com mín. e máx.",
        "es-MX": "Seleccione un paso para ver sus parámetros y resultados esperados: aquí voltaje y corriente con mín. y máx.",
    },
    "add": {
        "en": "Add puts a new step after the selected one. Here: an operator check with a question.",
        "zh-CN": "Add 会在所选步骤之后添加新步骤。这里添加一个带问题的操作员确认。",
        "de": "Add fügt hinter dem gewählten Schritt einen neuen ein. Hier: eine Bedienerprüfung mit Frage.",
        "pt-BR": "Add coloca um novo passo depois do selecionado. Aqui: uma verificação do operador com uma pergunta.",
        "es-MX": "Add agrega un paso después del seleccionado. Aquí: una revisión del operador con una pregunta.",
    },
    "record": {
        "en": "Logging and continuous monitoring are steps too. Started here, they run in the background of the steps that follow.",
        "zh-CN": "日志记录和连续监控也是步骤。在这里启动后，它们会在后续步骤执行时在后台运行。",
        "de": "Auch Logging und die kontinuierliche Überwachung sind Schritte. Hier gestartet, laufen sie im Hintergrund der folgenden Schritte.",
        "pt-BR": "O registro e o monitoramento contínuo também são passos. Iniciados aqui, rodam em segundo plano durante os passos seguintes.",
        "es-MX": "El registro y el monitoreo continuo también son pasos. Iniciados aquí, corren en segundo plano durante los pasos siguientes.",
    },
    "check_log": {
        "en": "At the end, a second monitoring step checks everything logged since the start: no failed rows allowed.",
        "zh-CN": "最后，第二个监控步骤检查自启动以来的全部记录：不允许有失败的行。",
        "de": "Am Ende prüft ein zweiter Überwachungsschritt alles, was seit dem Start geloggt wurde: keine fehlerhafte Zeile erlaubt.",
        "pt-BR": "No fim, um segundo passo de monitoramento confere tudo o que foi registrado desde o início: nenhuma linha com falha é permitida.",
        "es-MX": "Al final, un segundo paso de monitoreo revisa todo lo registrado desde el inicio: no se permite ninguna fila con falla.",
    },
    "settings": {
        "en": "Settings: the sequence ID, title and version also name the file.",
        "zh-CN": "Settings：序列 ID、标题和版本也决定文件名。",
        "de": "Settings: Sequenz-ID, Titel und Version bestimmen auch den Dateinamen.",
        "pt-BR": "Settings: o ID, o título e a versão da sequência também dão o nome do arquivo.",
        "es-MX": "Settings: el ID, el título y la versión de la secuencia también dan nombre al archivo.",
    },
    "save": {
        "en": "Every problem is shown while you type. Ready to run: save with Ctrl+S into the sequence folder.",
        "zh-CN": "输入时会显示所有问题。显示 Ready to run 后，用 Ctrl+S 保存到序列文件夹。",
        "de": "Jedes Problem erscheint beim Tippen. Ready to run: mit Strg+S in den Sequenzordner speichern.",
        "pt-BR": "Cada problema aparece enquanto você digita. Ready to run: salve com Ctrl+S na pasta de sequências.",
        "es-MX": "Cada problema aparece mientras escribe. Ready to run: guarde con Ctrl+S en la carpeta de secuencias.",
    },
    "start": {
        "en": "To run it, open the tester and press Start.",
        "zh-CN": "要运行它，先打开测试台配置并点击 Start。",
        "de": "Zum Ausführen den Tester öffnen und Start drücken.",
        "pt-BR": "Para executá-la, abra o tester e clique em Start.",
        "es-MX": "Para ejecutarla, abra el tester y presione Start.",
    },
    "open": {
        "en": "Sequence, next to Cockpit and Classic, is the runner. Open… lists the sequence folder.",
        "zh-CN": "Cockpit 和 Classic 旁边的 Sequence 是序列运行器。Open… 列出序列文件夹。",
        "de": "Sequence neben Cockpit und Classic ist der Ablauf. Open… listet den Sequenzordner.",
        "pt-BR": "Sequence, ao lado de Cockpit e Classic, é o executor. Open… lista a pasta de sequências.",
        "es-MX": "Sequence, junto a Cockpit y Classic, es el ejecutor. Open… muestra la carpeta de secuencias.",
    },
    "run": {
        "en": "The file is checked against the running tester. Run: each step turns green or red when it ends.",
        "zh-CN": "文件会先与正在运行的测试台配置核对。点击 Run：每个步骤结束后变为绿色或红色。",
        "de": "Die Datei wird gegen den laufenden Tester geprüft. Run: jeder Schritt wird am Ende grün oder rot.",
        "pt-BR": "O arquivo é conferido com o tester em execução. Run: cada passo fica verde ou vermelho ao terminar.",
        "es-MX": "El archivo se revisa contra el tester en ejecución. Run: cada paso se pone verde o rojo al terminar.",
    },
    "operator": {
        "en": "An operator check waits for an answer, with the live image: Pass or Fail, or the keys P and F.",
        "zh-CN": "操作员确认会显示实时图像并等待回答：Pass 或 Fail，也可按 P 和 F 键。",
        "de": "Eine Bedienerprüfung wartet mit dem Livebild auf eine Antwort: Pass oder Fail, oder die Tasten P und F.",
        "pt-BR": "Uma verificação do operador espera a resposta, com a imagem ao vivo: Pass ou Fail, ou as teclas P e F.",
        "es-MX": "Una revisión del operador espera la respuesta, con la imagen en vivo: Pass o Fail, o las teclas P y F.",
    },
    "verdict": {
        "en": "The run failed. Click the red step to see why: the measured voltage is below its limit.",
        "zh-CN": "运行失败。点击红色步骤查看原因：测得的电压低于限值。",
        "de": "Der Lauf ist fehlgeschlagen. Ein Klick auf den roten Schritt zeigt warum: die Spannung liegt unter dem Grenzwert.",
        "pt-BR": "A execução falhou. Clique no passo vermelho para ver o motivo: a tensão medida está abaixo do limite.",
        "es-MX": "La ejecución falló. Haga clic en el paso rojo para ver por qué: el voltaje medido está debajo del límite.",
    },
    "edit": {
        "en": "Edit opens the sequence in the editor, checked against this tester. For this demo bench: min 9 V, save.",
        "zh-CN": "Edit 会在编辑器中打开序列，并按此测试台配置检查。对这个演示台：最小值改为 9 V，保存。",
        "de": "Edit öffnet die Sequenz im Editor, geprüft gegen diesen Tester. Für diesen Demo-Prüfplatz: Min. 9 V, speichern.",
        "pt-BR": "Edit abre a sequência no editor, conferida com este tester. Para esta bancada de demonstração: mín. 9 V, salvar.",
        "es-MX": "Edit abre la secuencia en el editor, revisada contra este tester. Para este banco de demostración: mín. 9 V, guardar.",
    },
    "rerun": {
        "en": "Run again: now every step passes.",
        "zh-CN": "再次运行：现在所有步骤都通过。",
        "de": "Noch einmal Run: jetzt besteht jeder Schritt.",
        "pt-BR": "Execute de novo: agora todos os passos passam.",
        "es-MX": "Ejecute de nuevo: ahora todos los pasos pasan.",
    },
    "result": {
        "en": "Save result writes a JSON file with every step, its measurements and limits.",
        "zh-CN": "Save result 会写出一个 JSON 文件，包含每个步骤及其测量值和限值。",
        "de": "Save result schreibt eine JSON-Datei mit jedem Schritt, seinen Messwerten und Grenzwerten.",
        "pt-BR": "Save result grava um arquivo JSON com cada passo, suas medições e limites.",
        "es-MX": "Save result guarda un archivo JSON con cada paso, sus mediciones y límites.",
    },
    "auto_stop": {
        "en": "Logging and monitoring that the sequence started are stopped by themselves when it ends.",
        "zh-CN": "序列启动的日志记录和监控会在序列结束时自动停止。",
        "de": "Logging und Überwachung, die die Sequenz gestartet hat, werden an ihrem Ende von selbst gestoppt.",
        "pt-BR": "O registro e o monitoramento que a sequência iniciou são parados sozinhos quando ela termina.",
        "es-MX": "El registro y el monitoreo que inició la secuencia se detienen solos cuando esta termina.",
    },
    "stop": {
        "en": "Cleanup steps such as power off always run, also after a failure or Abort. Stop ends the session.",
        "zh-CN": "清理步骤（例如断电）总会执行，失败或 Abort 后也是如此。Stop 结束本次会话。",
        "de": "Aufräumschritte wie Strom aus laufen immer, auch nach einem Fehler oder Abort. Stop beendet die Sitzung.",
        "pt-BR": "Passos de limpeza, como desligar a energia, sempre rodam, também após falha ou Abort. Stop encerra a sessão.",
        "es-MX": "Los pasos de limpieza, como apagar la energía, siempre corren, también tras una falla o Abort. Stop termina la sesión.",
    },
}


def story(r: Recorder) -> None:
    page = r.page
    page.goto(URL)
    page.evaluate("() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; }")   # web download, not a native dialog
    page.wait_for_selector("[data-testid=start-screen]")
    page.locator(".theme-seg button[aria-label='Light theme']").click()
    page.add_style_tag(content=".toast { display: none !important; }")
    r.wait(300)

    # ---- write the sequence
    r.say("intro")
    r.at(page.locator(".start-card[data-kind=sequence]"))
    r.wait(2500)
    r.say("new_seq")
    r.click(page.locator(".start-card[data-kind=sequence] .btn", has_text="New Sequence"))
    r.choose(page.locator("#se-new-tester"), TESTER_FILE)
    r.click(page.get_by_test_id("se-create"))
    ed = page.get_by_test_id("sequence-editor")
    ed.wait_for()
    check = ed.get_by_test_id("se-check")
    r.say("template")
    r.at(ed.get_by_test_id("se-steps"))
    r.wait(2500)
    r.say("step")
    r.click(ed.get_by_test_id("se-step-vi"))
    r.at(ed.get_by_test_id("se-expected"))
    r.wait(2500)

    r.say("add")
    r.click(ed.get_by_test_id("se-step-look"))
    r.click(ed.get_by_test_id("se-add-steps"))
    r.click(ed.get_by_test_id("se-feature-OperatorPrompt"))
    r.type(ed.get_by_test_id("se-title"), "Lens is clean")
    r.type(ed.locator("#se-p-message"), "Is the lens clean and free of scratches?")
    r.wait(800)

    r.say("record")
    r.click(ed.get_by_test_id("se-step-connect"))
    for feature in ("Logging", "I2CMonitoring"):
        r.click(ed.get_by_test_id("se-add-steps"))
        r.click(ed.get_by_test_id(f"se-feature-{feature}"))
        r.wait(1200)
    r.say("check_log")
    r.click(ed.get_by_test_id("se-step-snap"))
    r.click(ed.get_by_test_id("se-add-steps"))
    r.click(ed.get_by_test_id("se-feature-I2CMonitoring"))
    r.type(ed.get_by_test_id("se-title"), "No I2C errors")
    r.choose(ed.locator("#se-p-action"), "Check the log")
    r.choose(ed.locator("#se-p-channel"), "${ch} = Front")
    r.choose(ed.locator("#se-p-log"), "Error count")          # the fake backend's register log has failed rows
    r.choose(ed.locator("#se-p-window"), "Everything since monitoring was started")
    failed = ed.get_by_test_id("se-limit-failed")
    r.choose(failed.get_by_role("combobox"), "equals")
    r.type(failed.get_by_role("textbox"), "0")
    r.wait(1200)

    r.say("settings")
    r.click(ed.get_by_test_id("se-settings"))
    r.type(ed.locator("#se-s-id"), SEQ_ID)
    r.type(ed.locator("#se-s-title"), SEQ_TITLE)
    r.wait(800)
    r.say("save")
    r.at(check)
    if check.inner_text() != "Ready to run":
        raise RuntimeError("sequence not ready: " + ed.get_by_test_id("se-problems").inner_text())
    r.wait(1200)
    r.key("Control+s")
    page.wait_for_selector(f".se-title:has-text('{SEQ_TITLE}'):not(:has-text('unsaved changes'))", timeout=10000)
    r.wait(1200)
    r.click(ed.get_by_test_id("se-close"))
    ed.wait_for(state="detached")

    # ---- run it on the bench
    r.say("start")
    r.click(page.locator(".start-card[data-kind=tester] .start-file", has_text=TESTER_FILE).first)
    page.wait_for_selector(".tree-row:has-text('Backend_Bench')")
    r.wait(800)
    r.click(page.locator(".tb", has_text="Start"))
    page.wait_for_selector(".tb:has-text('Stop')", timeout=20000)
    picker = page.get_by_test_id("channel-picker")
    picker.wait_for(timeout=15000)
    r.click(picker.get_by_role("button", name="Not now"))
    picker.wait_for(state="detached")
    hide = page.locator(".btn[title='Hide panel']")
    if hide.count():   # the Backend panel opened at Start
        r.click(hide.first)

    r.say("open")
    bv = page.get_by_test_id("bench-view")
    r.click(bv.get_by_role("radio", name="Sequence"))
    sp = page.get_by_test_id("sequence-page")
    sp.wait_for()
    r.click(sp.get_by_test_id("seq-open"))
    row = page.locator(".open-dialog .open-row", has_text=SEQ_FILE).first
    r.at(row)
    row.dblclick()
    sp.get_by_test_id("seq-run").wait_for()
    r.wait(1500)

    def run_once(first: bool) -> None:
        r.click(sp.get_by_test_id("seq-run"))
        sp.get_by_test_id("seq-abort").wait_for()
        for i in range(2):   # the image check and the added lens check
            pr = sp.get_by_test_id("seq-prompt")
            pr.wait_for(timeout=40000)
            if first and i == 0:
                r.say("operator")
                page.wait_for_selector("[data-testid=seq-prompt] canvas.tile-canvas:not(.hidden)", timeout=15000)
                r.at(pr)
                r.wait(2500)
            else:
                r.wait(1200)
            r.click(pr.get_by_test_id("seq-pass"))
            page.wait_for_timeout(300)
        sp.get_by_test_id("seq-verdict").wait_for(timeout=40000)
        r.at(sp.get_by_test_id("seq-verdict"))

    r.say("run")
    run_once(True)
    r.say("verdict")
    r.wait(800)
    r.click(sp.get_by_test_id("seq-step-vi"))
    r.at(sp.get_by_test_id("seq-measurements"))
    r.wait(3000)

    r.say("edit")
    r.click(sp.get_by_test_id("seq-edit"))
    ed.wait_for()
    r.click(ed.get_by_test_id("se-step-vi"))
    vmin = ed.get_by_test_id("se-limit-voltage").get_by_label("Voltage: min")
    r.click(vmin)
    vmin.press("Control+a")          # type over it: an emptied min turns the condition into "at most"
    vmin.press_sequentially("9", delay=120)
    r.wait(600)
    r.click(ed.get_by_test_id("se-save"))
    page.wait_for_selector(f".se-title:has-text('{SEQ_TITLE}'):not(:has-text('unsaved changes'))", timeout=10000)
    r.wait(600)
    r.click(ed.get_by_test_id("se-close"))
    ed.wait_for(state="detached")

    r.say("rerun")
    run_once(False)
    if "Passed" not in sp.get_by_test_id("seq-verdict").inner_text():
        bad = sp.locator("[data-testid^=seq-step-][data-status=failed], [data-testid^=seq-step-][data-status=error]").first
        bad.click()
        raise RuntimeError("second run did not pass: " + bad.inner_text() + " – " + sp.get_by_test_id("seq-message").inner_text())
    r.wait(2000)
    r.say("result")
    with page.expect_download():
        r.click(sp.get_by_test_id("seq-save"))
    r.wait(1500)
    r.say("auto_stop")
    r.at(sp.locator("[data-testid^='seq-step-auto-stop:logging']"))
    r.wait(2000)
    r.say("stop")
    r.at(sp.get_by_test_id("seq-step-off"))
    r.wait(1800)
    r.click(page.locator(".tb", has_text="Stop"))
    page.wait_for_selector(".tb:has-text('Start')", timeout=15000)
    r.wait(2500)
    r.end()


if __name__ == "__main__":
    record(story, CAPTIONS, OUT, "sequence", f"{APP} – Test sequences", APP, LANGS)
