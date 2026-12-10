"""Robot Framework library for the vision backend: one keyword per NATS request Vision Studio sends.

    *** Settings ***
    Library    VisionBackend    ini=C:/CTP/CTP_UI.ini        # NATS url, timeout and topic from the program's INI
    Library    VisionBackend    url=nats://10.0.0.5:4222    topic=vision    timeout=10

Every subject is written %s.<name> (%s.channel.connect); %s is the topic from the configuration
file ([Topic Name] topic), as in Vision Studio.

Needs ``pip install -r tests/robot/requirements.txt`` (robotframework, nats-py).
"""
from __future__ import annotations

import asyncio
import configparser
import json
import os
import re
import threading
import time
from pathlib import Path
from typing import Any

try:
    from robot.api import logger
    from robot.api.deco import keyword, library
except ImportError:  # used outside Robot (unit tests, scripts)
    class logger:  # noqa: N801
        @staticmethod
        def info(msg, html=False): print(msg)
        debug = info
        warn = info
    def keyword(name=None, **_):
        return (lambda f: f) if not callable(name) else name
    def library(*a, **k):
        return (lambda c: c) if not (a and callable(a[0])) else a[0]

__version__ = "1.0.0"

LOGICAL = "vision"   # the default topic; also accepted as the first word of a subject (vision.channel.connect)
BAD_WORDS = {"error", "failed", "fail", "nok", "rejected", "invalid", "disconnected", "not connected"}


# ----------------------------------------------------------------------------- replies
def parse_reply(text: str) -> Any:
    """JSON, also the malformed replies of the specification (``{"code":200,{"data":{…}}}``); else the text."""
    t = text.strip()
    if not t:
        return ""
    for candidate in (t,
                      re.sub(r"\}\s*\}\s*\}\s*$", "}}", re.sub(r',\s*\{\s*("data"\s*:)', r",\1", t, count=1)),
                      "{" + t if t.startswith('"') else None):
        if candidate is None:
            continue
        try:
            return json.loads(candidate)
        except ValueError:
            pass
    return t


def reply_failure(reply: Any) -> str | None:
    """Why the backend refused, by Vision Studio's rules; None when the reply is a success."""
    if isinstance(reply, str):
        return reply if any(reply.lower().startswith(b) for b in BAD_WORDS) else None
    if not isinstance(reply, dict):
        return None   # a list (frameInfoAll, i2cMonitorAll …) is data
    data = reply["data"] if isinstance(reply.get("data"), dict) else reply
    said = next((v for v in (reply.get("message"), reply.get("error"), data.get("message"), data.get("response"),
                             data.get("status"), reply.get("status")) if isinstance(v, str) and v), None)
    codes = [c for c in (reply.get("code"), reply.get("status"), reply.get("statusCode"))
             if isinstance(c, (int, float)) and not isinstance(c, bool)]
    words = [w.lower() for w in (reply.get("status"), data.get("status"), reply.get("result")) if isinstance(w, str)]
    valid = reply.get("Valid Config", data.get("Valid Config"))
    if any(c < 200 or c >= 300 for c in codes):
        return f"code {codes[0]}" + (f": {said}" if said else "")
    if any(w in BAD_WORDS for w in words) or reply.get("ok") is False or reply.get("success") is False:
        return said or "refused"
    if valid is False:
        return "invalid configuration"
    if reply.get("completed") is False or data.get("completed") is False or reply.get("completed?") is False:
        return f"not completed" + (f": {said}" if said else "")
    if isinstance(reply.get("error"), str) and reply["error"]:
        return reply["error"]
    return None


def _json_arg(value: Any, what: str) -> Any:
    """A dict/list as it is, a JSON string, or the path of a JSON file."""
    if isinstance(value, (dict, list)):
        return value
    text = str(value).strip()
    if not text.startswith(("{", "[")):
        path = Path(text)
        if not path.is_file():
            raise AssertionError(f"{what}: neither JSON nor an existing file: {text}")
        text = path.read_text(encoding="utf-8-sig")
    try:
        return json.loads(text)
    except ValueError as e:
        raise AssertionError(f"{what}: not valid JSON ({e})") from None


def _short(value: Any, limit: int = 600) -> str:
    s = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    return s if len(s) <= limit else s[:limit] + f"… ({len(s)} characters)"


def _num(value: Any, what: str) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        raise AssertionError(f"{what} is not a number: {value!r}") from None


def _seconds(value: Any) -> float:
    """10, "10", "10s", "1 min 30 s", "500ms" → seconds (Robot time format)."""
    try:
        return float(value)
    except (TypeError, ValueError):
        from robot.utils import timestr_to_secs
        return timestr_to_secs(value)


@library(scope="GLOBAL", version=__version__, doc_format="ROBOT")
class VisionBackend:
    """Keywords for the vision backend's NATS interface, as Vision Studio uses it.

    = Connection =
    The library connects on the first keyword that needs the backend, with the ``url``, ``topic``
    and ``timeout`` given at import or read from the configuration file (``ini=``, see below).
    `Connect To Backend` connects explicitly (e.g. to another bench, or with another file).

    = Subjects and the configuration file =
    Subjects are written ``%s.<name>``, e.g. ``%s.channel.connect``; ``%s`` is replaced with the
    topic, as Vision Studio does with ``[Topic Name] topic``: with ``topic = xyz`` the request goes
    to ``xyz.channel.connect``. The topic, the NATS server and the timeout come from a configuration
    file in the format of the program's INI (the program's own INI works too):

    | [nats]
    | url = nats://127.0.0.1:4222
    | timeout_ms = 10000
    |
    | [Topic Name]
    | topic = vision

    Give it at import (``ini=``) or to `Connect To Backend` (``ini=``). ``url``, ``topic`` and
    ``timeout`` given as arguments win over the file. `Send Backend Request` takes any subject
    written the same way: ``%s.channel.getVoltage``. ``vision.channel.getVoltage`` is accepted
    too (its first word is replaced).

    = Success rules =
    Every request keyword fails when the backend refuses, by Vision Studio's rules: a numeric
    ``code``/``status`` outside 200–299; ``status`` ``error``, ``failed``, ``nok``, ``rejected``,
    ``invalid``…; ``ok: false``, ``success: false``, ``"Valid Config": false``,
    ``completed: false`` / ``"completed?": false``; an ``error`` text. No reply within the
    timeout fails as well. Use `Send Backend Request` with ``expect_success=False`` to check a
    refusal yourself, with `Reply Should Fail`.

    = Names =
    ``camera_model`` is the tester camera model's *Camera Model Name*, ``channel`` the channel's
    *Channel Name*, as in the tester JSON.

    = Replies =
    Keywords return the reply as JSON (dictionaries and lists), so ``${reply}[data][status]`` works.
    Malformed replies of the specification (``{"code":200,{"data":{…}}}``) are read too.
    """

    def __init__(self, url: str | None = None, topic: str | None = None, timeout: Any = None, ini: str | None = None):
        self.url, self.topic, self.timeout = "nats://127.0.0.1:4222", LOGICAL, 10.0
        if ini:
            self._read_ini(ini)   # the configuration file first; arguments win
        self.url = url or self.url
        self.topic = topic or self.topic
        if timeout not in (None, ""):
            self.timeout = _seconds(timeout)
        self._check_topic(self.topic)
        self._loop = asyncio.new_event_loop()
        threading.Thread(target=self._loop.run_forever, name="vision-nats", daemon=True).start()
        self._nc = None

    # ------------------------------------------------------------------------ plumbing
    def _read_ini(self, path: str) -> None:
        cp = configparser.ConfigParser(inline_comment_prefixes=(";", "#"), strict=False, interpolation=None, allow_no_value=True)
        if not cp.read(path, encoding="utf-8-sig"):
            raise AssertionError(f"Configuration file not found: {path}")
        sections = {s.lower(): s for s in cp.sections()}
        get = lambda sec, key: cp.get(sections[sec], key, fallback=None) if sec in sections else None  # noqa: E731
        self.url = get("nats", "url") or self.url
        if get("nats", "timeout_ms"):
            self.timeout = int(get("nats", "timeout_ms")) / 1000
        self.topic = get("topic name", "topic") or self.topic

    @staticmethod
    def _check_topic(topic: str) -> None:
        if not re.fullmatch(r"[A-Za-z0-9_-]+", topic or ""):
            raise AssertionError(f"Invalid topic '{topic}': one word of letters, digits, - or _ (e.g. vision)")

    def _wire(self, subject: str) -> str:
        """%s.channel.connect → <topic>.channel.connect. Also accepted: vision.channel.connect (first word
        replaced, as Vision Studio does) and channel.connect (topic added)."""
        if "%s" in subject:
            return subject.replace("%s", self.topic)
        rest = subject[len(LOGICAL) + 1:] if subject.startswith(LOGICAL + ".") else subject
        return f"{self.topic}.{rest}"

    def _run(self, coro, timeout: float | None = None):
        return asyncio.run_coroutine_threadsafe(coro, self._loop).result((timeout or self.timeout) + 10)

    async def _connect(self):
        import nats
        if self._nc is None or self._nc.is_closed:
            try:
                self._nc = await nats.connect(self.url, connect_timeout=min(self.timeout, 10), max_reconnect_attempts=2,
                                              allow_reconnect=True, name="robot-vision-backend")
            except Exception as e:  # noqa: BLE001
                self._nc = None
                raise AssertionError(f"Cannot connect to the NATS server {self.url}: {e}") from None
        return self._nc

    async def _request(self, subject: str, data: bytes, timeout: float):
        from nats.errors import NoRespondersError, TimeoutError as NatsTimeout
        nc = await self._connect()
        try:
            return (await nc.request(subject, data, timeout=timeout)).data.decode("utf-8", errors="replace")
        except NoRespondersError:
            raise AssertionError(f"No backend listens on {subject} (is it running, with topic '{self.topic}'?)") from None
        except (NatsTimeout, asyncio.TimeoutError):
            raise AssertionError(f"No reply on {subject} within {timeout:g} s") from None

    def _send(self, subject: str, payload: Any = None, expect_success: bool = True, timeout: Any = None,
              raw: bytes | None = None) -> Any:
        wire = self._wire(subject)
        t = _seconds(timeout) if timeout not in (None, "", "None") else self.timeout
        data = raw if raw is not None else json.dumps({} if payload is None else payload, ensure_ascii=False).encode()
        logger.info(f"→ {wire} {_short(data.decode('utf-8', 'replace'))}")
        started = time.monotonic()
        text = self._run(self._request(wire, data, t), t)
        reply = parse_reply(text)
        logger.info(f"← {wire} ({(time.monotonic() - started) * 1000:.0f} ms) {_short(reply)}")
        if expect_success:
            why = reply_failure(reply)
            if why:
                raise AssertionError(f"{wire} refused: {why}")
        return reply

    @staticmethod
    def _data(reply: Any) -> dict:
        return reply["data"] if isinstance(reply, dict) and isinstance(reply.get("data"), dict) else (reply if isinstance(reply, dict) else {})

    def _number(self, reply: Any, *keys: str) -> float:
        for o in (self._data(reply), reply if isinstance(reply, dict) else {}):
            for k in keys:
                v = o.get(k)
                v = v[0] if isinstance(v, list) and v else v
                if v not in (None, "", []):
                    return _num(v, k)
        raise AssertionError(f"The reply has no {' / '.join(keys)}: {_short(reply)}")

    # ------------------------------------------------------------------------ connection
    @keyword
    def connect_to_backend(self, url: str | None = None, topic: str | None = None, timeout: Any = None, ini: str | None = None):
        """Connects to the NATS server (closing an earlier connection to another server).

        ``ini``: a configuration file (``[nats] url``, ``[nats] timeout_ms``, ``[Topic Name] topic``),
        e.g. the program's INI. ``url``, ``topic`` and ``timeout`` win over the file; what is left
        out keeps its value.

        | Connect To Backend | ini=D:/CTP/CTP_UI.ini |
        | Connect To Backend | nats://10.0.0.5:4222 | topic=bench2 |
        """
        old_url = self.url
        if ini:
            self._read_ini(ini)
        if topic:
            self.topic = topic
        self._check_topic(self.topic)
        if timeout not in (None, ""):
            self.timeout = _seconds(timeout)
        if url:
            self.url = url
        if self.url != old_url:
            self.disconnect_from_backend()
        self._run(self._connect())
        logger.info(f"Connected to {self.url}, topic '{self.topic}' (%s.channel.connect → {self._wire('%s.channel.connect')}), "
                    f"timeout {self.timeout:g} s")

    @keyword
    def get_subject(self, subject: str) -> str:
        """The subject as sent: ``%s.channel.connect`` → ``xyz.channel.connect`` with topic ``xyz``."""
        return self._wire(subject)

    @keyword
    def disconnect_from_backend(self):
        """Closes the NATS connection (the next request connects again). Use it in ``Suite Teardown``."""
        if self._nc is not None and not self._nc.is_closed:
            self._run(self._nc.drain())
        self._nc = None

    @keyword
    def send_backend_request(self, subject: str, payload: Any = None, expect_success: bool = True, timeout: Any = None) -> Any:
        """Sends any request and returns the reply. ``payload``: a dictionary/list, JSON text or a JSON file path.

        | ${reply} = | Send Backend Request | vision.channel.getVoltage | {"cameraModel":"sample","channelName":"front"} |
        | ${reply} = | Send Backend Request | vision.stop | expect_success=False |
        """
        body = None if payload in (None, "") else _json_arg(payload, "payload")
        return self._send(subject, body, expect_success=expect_success, timeout=timeout)

    @keyword
    def reply_should_be_successful(self, reply: Any):
        """Fails when ``reply`` is a refusal by the success rules (see the library introduction)."""
        why = reply_failure(reply)
        if why:
            raise AssertionError(f"The backend refused: {why}")

    @keyword
    def reply_should_fail(self, reply: Any, message: str | None = None):
        """Fails when ``reply`` is a success. ``message``: text the reason must contain (case-insensitive)."""
        why = reply_failure(reply)
        if not why:
            raise AssertionError(f"Expected a refusal, got a success: {_short(reply)}")
        if message and message.lower() not in why.lower():
            raise AssertionError(f"The refusal '{why}' does not contain '{message}'")

    # ------------------------------------------------------------------------ start / stop / health
    @keyword
    def load_tester_config(self, json_path: str, timeout: Any = None) -> Any:
        """Loads a tester configuration on the backend (``%s.loadTesterConfig``), as Start does.

        ``json_path`` is the tester JSON file; its content is sent exactly as saved.

        | ${reply} = | Load Tester Config | ${CURDIR}/testdata/Sample_CaptureMode_Tester_v1.0.0.json |
        """
        path = Path(json_path)
        if not path.is_file():
            raise AssertionError(f"Tester configuration not found: {json_path}")
        raw = path.read_bytes()
        try:
            tester = json.loads(raw.decode("utf-8-sig"))
        except ValueError as e:
            raise AssertionError(f"{path.name} is not valid JSON: {e}") from None
        if not isinstance(tester, dict) or not isinstance(tester.get("cameraTester"), dict):
            raise AssertionError(f"{path.name} is not a tester configuration (no 'cameraTester')")
        if raw.startswith(b"\xef\xbb\xbf"):
            raw = raw[3:]
        return self._send("%s.loadTesterConfig", raw=raw, timeout=timeout)

    @keyword
    def stop_tester(self) -> Any:
        """Stops the running tester (``%s.stop``), as the Stop button does."""
        return self._send("%s.stop", {})

    @keyword
    def close_backend(self) -> Any:
        """Closes the backend application (``%s.close``), as closing Vision Studio does."""
        return self._send("%s.close", {})

    @keyword
    def get_backend_health(self) -> dict:
        """Returns the health check reply (``%s.healthCheck``):
        ``{"application_active": true, "healthy": true, "timestamp": "…"}``."""
        return self._send("%s.healthCheck", {}, expect_success=False)

    @keyword
    def backend_should_be_healthy(self):
        """Fails unless the backend runs (``application_active``) and its workers are active (``healthy``)."""
        h = self.get_backend_health()
        if not (isinstance(h, dict) and h.get("application_active") is True and h.get("healthy") is True):
            raise AssertionError(f"Backend not healthy: {_short(h)}")

    @keyword
    def wait_until_backend_is_healthy(self, timeout: Any = "60s", interval: Any = "2s") -> dict:
        """Repeats the health check until the backend is healthy (e.g. after `Load Tester Config`)."""
        end, last = time.monotonic() + _seconds(timeout), None
        while True:
            try:
                last = self.get_backend_health()
                if isinstance(last, dict) and last.get("application_active") is True and last.get("healthy") is True:
                    return last
            except AssertionError as e:
                last = str(e)
            if time.monotonic() >= end:
                raise AssertionError(f"Backend not healthy within {timeout}: {_short(last)}")
            time.sleep(_seconds(interval))

    # ------------------------------------------------------------------------ camera model › status
    @keyword
    def connect_channels(self, camera_model: str, *channels: str) -> dict:
        """Connects channels of a camera model (``%s.channel.connect``), as Connect / Connect All.

        Returns the first frame time (ms) by channel.
        | &{first} = | Connect Channels | Front_Camera | Front | Rear |
        """
        if not channels:
            raise AssertionError("Give at least one channel")
        reply = self._send("%s.channel.connect", {"cameraModels": camera_model, "channelNames": list(channels)})
        d = self._data(reply)
        names = d.get("channelNames") if isinstance(d.get("channelNames"), list) else list(channels)
        times = d.get("first frame", [])
        times = times if isinstance(times, list) else [times]
        return {str(n): t for n, t in zip(names, times)}

    def _logging(self, camera_model: str, subject: str, action: str):
        return self._send(subject, {"cameraModel": camera_model, "Action": action})

    @keyword
    def start_logging(self, camera_model: str):
        """``%s.logging.startStop`` with ``Action`` ``start``."""
        return self._logging(camera_model, "%s.logging.startStop", "start")

    @keyword
    def stop_logging(self, camera_model: str):
        """``%s.logging.startStop`` with ``Action`` ``stop``."""
        return self._logging(camera_model, "%s.logging.startStop", "stop")

    @keyword
    def pause_logging(self, camera_model: str):
        """``%s.logging.pauseResume`` with ``Action`` ``pause``."""
        return self._logging(camera_model, "%s.logging.pauseResume", "pause")

    @keyword
    def resume_logging(self, camera_model: str):
        """``%s.logging.pauseResume`` with ``Action`` ``resume``."""
        return self._logging(camera_model, "%s.logging.pauseResume", "resume")

    @keyword
    def set_continuous_monitoring(self, camera_model: str, state: bool, *channels: str) -> list:
        """Starts (``state=True``) or stops continuous I2C monitoring (``%s.channel.i2cCheck``), one request per channel.

        | Set Continuous Monitoring | Front_Camera | ${TRUE} | Front | Rear |
        """
        return [self._send("%s.channel.i2cCheck", {"cameraModel": camera_model, "channel": ch, "state": bool(state)})
                for ch in channels]

    # ------------------------------------------------------------------------ pulse (CaptureMode)
    @keyword
    def set_pulse_configuration(self, camera_model: str, channel: str, t_high: int = 10000, t_low: int = 32330,
                                pulse_mode: str = "Continuous", serdes_id: str = "None", gpio: int = 0,
                                output_enable: Any = "") -> Any:
        """Sends the pulse configuration (``%s.set.pulse.configuration``); fails unless ``"Valid Config": true``.

        ``t_high`` / ``t_low`` in 0.1 µs (10000 = 1 ms). ``pulse_mode``: ``Continuous`` or ``Forward_PXI_Trig``.
        ``output_enable``: the enabled outputs 0–11, as a list or text (``0,3``), or 12 booleans.

        | Set Pulse Configuration | Front_Camera | Front | t_high=10000 | t_low=32330 | output_enable=0,3 |
        """
        if isinstance(output_enable, (list, tuple)) and len(output_enable) == 12 and all(isinstance(b, bool) for b in output_enable):
            bits = list(output_enable)
        else:
            nums = output_enable if isinstance(output_enable, (list, tuple)) else [x for x in re.split(r"[,\s]+", str(output_enable)) if x]
            bits = [False] * 12
            for n in nums:
                i = int(n)
                if not 0 <= i < 12:
                    raise AssertionError(f"Output enable bit {i} is not 0–11")
                bits[i] = True
        if pulse_mode not in ("Continuous", "Forward_PXI_Trig"):
            raise AssertionError(f"pulse_mode must be Continuous or Forward_PXI_Trig, not {pulse_mode}")
        payload = {"Pulse Configuration Cluster": {"T_High_0.1us": int(t_high), "T_Low_0.1us": int(t_low),
                                                   "GPIO_Settings": {"SERDES_ID": serdes_id, "GPIO": int(gpio), "Output_Enable": bits},
                                                   "Pulse_Mode": pulse_mode},
                   "Cluster": {"cameraModel": camera_model, "channelName": channel}}
        return self._send("%s.set.pulse.configuration", payload)

    @keyword
    def start_pulse(self, camera_model: str, channel: str):
        """``%s.start.pulse``."""
        return self._send("%s.start.pulse", {"cameraModel": camera_model, "channelName": channel})

    @keyword
    def stop_pulse(self, camera_model: str, channel: str):
        """``%s.stop.pulse``."""
        return self._send("%s.stop.pulse", {"cameraModel": camera_model, "channelName": channel})

    # ------------------------------------------------------------------------ frame analysis worker
    @keyword
    def get_frame_errors(self, camera_model: str, channel: str, option: str = "500") -> list:
        """The frame errors of a channel (``%s.errorInfo.frameErrorMonitoring``): the ``Reply Data`` rows
        ``{"timeStamp", "Error", "Message"}``."""
        reply = self._send("%s.errorInfo.frameErrorMonitoring", {"cameraModel": camera_model, "channel": channel, "option": str(option)})
        rows = reply.get("Reply Data") if isinstance(reply, dict) else None
        if not isinstance(rows, list):
            raise AssertionError(f"The reply has no 'Reply Data' list: {_short(reply)}")
        return rows

    # ------------------------------------------------------------------------ reaction FuSa
    @keyword
    def check_fusa(self, camera_model: str, channel: str, rule: Any, expected_status: str = "passed") -> dict:
        """Runs a reaction FuSa check (``%s.channel.fusaCheck``) and checks its status.

        ``rule``: the reaction analysis rule as saved in the tester (a dictionary, JSON text or a JSON file).
        ``expected_status``: ``passed`` (default), ``failed``, or ``any``. Returns the reply
        (``fusa_time`` in ms, ``status``, ``data``).
        | ${r} = | Check FuSa | Front_Camera | Front | ${CURDIR}/testdata/fusa_rule.json |
        | Should Be True | ${r}[fusa_time] < 30 |
        """
        cfg = _json_arg(rule, "FuSa rule")
        reply = self._send("%s.channel.fusaCheck", {"reaction_analyzer_config": cfg, "channelName": channel, "cameraModel": camera_model},
                           expect_success=False)
        if not isinstance(reply, dict):
            raise AssertionError(f"Unexpected FuSa reply: {_short(reply)}")
        code = reply.get("code")
        if isinstance(code, (int, float)) and not 200 <= code < 300:
            raise AssertionError(f"FuSa check refused: code {code} {reply.get('message', '')}".strip())
        status = str(reply.get("status", "")).lower()
        if expected_status.lower() != "any" and status != expected_status.lower():
            raise AssertionError(f"FuSa status '{status}', expected '{expected_status}' (fusa_time {reply.get('fusa_time')} ms)")
        return reply

    # ------------------------------------------------------------------------ fault injection (PassthroughMode)
    @keyword
    def set_embedded_line_fault(self, camera_model: str, fault: Any, enable: bool = True) -> Any:
        """Enables or disables an embedded line fault (``%s.faultInjection.setEmbeddedLineFault``).

        ``fault``: the fault as in the project (dictionary, JSON text or JSON file).
        """
        return self._send("%s.faultInjection.setEmbeddedLineFault",
                          {"cameraModel": camera_model, "fault": _json_arg(fault, "fault"), "enableFault": bool(enable)})

    @keyword
    def set_i2c_faults(self, camera_model: str, faults: Any, enable: bool = True) -> Any:
        """Enables or disables I2C faults (``%s.faultInjection.setI2CFault``). ``faults``: a list (or one fault),
        as JSON text or a JSON file."""
        f = _json_arg(faults, "faults")
        return self._send("%s.faultInjection.setI2CFault",
                          {"cameraModel": camera_model, "fault": f if isinstance(f, list) else [f], "enableFault": bool(enable)})

    # ------------------------------------------------------------------------ channel › status
    def _cc(self, camera_model: str, channel: str) -> dict:
        return {"cameraModel": camera_model, "channelName": channel}

    @keyword
    def get_first_frame_time(self, camera_model: str, channel: str) -> float:
        """First valid frame time in ms (``%s.channel.getFirstFrame``)."""
        return self._number(self._send("%s.channel.getFirstFrame", self._cc(camera_model, channel)), "first frame")

    @keyword
    def enable_camera_power(self, camera_model: str, channel: str) -> str:
        """``%s.channel.powerEnable``; returns the backend's response text."""
        return str(self._data(self._send("%s.channel.powerEnable", self._cc(camera_model, channel))).get("response", ""))

    @keyword
    def disable_camera_power(self, camera_model: str, channel: str) -> str:
        """``%s.channel.powerDisable``; returns the backend's response text."""
        return str(self._data(self._send("%s.channel.powerDisable", self._cc(camera_model, channel))).get("response", ""))

    @keyword
    def get_voltage(self, camera_model: str, channel: str) -> float:
        """Camera supply voltage in V (``%s.channel.getVoltage``)."""
        return self._number(self._send("%s.channel.getVoltage", self._cc(camera_model, channel)), "voltage")

    @keyword
    def get_current(self, camera_model: str, channel: str) -> float:
        """Camera current in A (``%s.channel.getCurrent``)."""
        return self._number(self._send("%s.channel.getCurrent", self._cc(camera_model, channel)), "current")

    @keyword
    def send_i2c_file(self, camera_model: str, channel: str, filepath: str, timeout: Any = None) -> list:
        """Sends an I2C script (``%s.channel.sendI2CFile``); fails unless ``completed``. Returns ``Response`` (bytes).

        ``filepath`` is the path **on the backend PC**.
        """
        reply = self._send("%s.channel.sendI2CFile", {**self._cc(camera_model, channel), "filepath": filepath}, timeout=timeout)
        resp = reply.get("Response", []) if isinstance(reply, dict) else []
        return resp if isinstance(resp, list) else [resp]

    @keyword
    def send_i2c_transactions(self, camera_model: str, channel: str, *transactions: Any) -> list:
        """Sends I2C transactions (``%s.channel.sendI2C``) and returns the ``response`` list.

        Each transaction is a dictionary (or JSON) with the keys of the specification: ``operation``,
        ``slave``, ``data``, ``number_of_bits_to_read``, ``mode``… Missing keys get Vision Studio's defaults.
        See also `I2C Read` and `I2C Write`.
        """
        items = []
        for t in transactions:
            t = _json_arg(t, "transaction")
            items.extend(t if isinstance(t, list) else [t])
        base = {"operation": "Read", "slave": "", "bit": "", "data": "", "number_of_bits_to_read": 1, "mode": "8 Bit",
                "mask": "", "expectation": "", "name": ""}
        reply = self._send("%s.channel.sendI2C", {"i2c": [{**base, **t} for t in items], **self._cc(camera_model, channel)})
        resp = reply.get("response") if isinstance(reply, dict) else None
        if not isinstance(resp, list):
            raise AssertionError(f"The reply has no 'response' list: {_short(reply)}")
        return resp

    @staticmethod
    def _hex(value: Any, what: str) -> str:
        s = re.sub(r"0x", "", str(value), flags=re.I)
        s = re.sub(r"[\s,]", "", s).upper()
        if not re.fullmatch(r"[0-9A-F]*", s) or len(s) % 2:
            raise AssertionError(f"{what} is not hex bytes: {value}")
        return s

    @keyword
    def i2c_read(self, camera_model: str, channel: str, slave: str, register: str, count: int = 1, mode: str = "8 Bit") -> list:
        """Reads ``count`` bytes at ``register`` of the device at ``slave`` and returns them (integers).

        | ${bytes} = | I2C Read | Front_Camera | Front | 0x5E | AC03 |
        | Should Be Equal As Integers | ${bytes}[0] | 0x37 |
        """
        slave_hex = "0x" + self._hex(slave, "slave").lstrip("0").rjust(2, "0")
        resp = self.send_i2c_transactions(camera_model, channel, {"operation": "Read", "slave": slave_hex, "data": self._hex(register, "register"),
                                                                   "number_of_bits_to_read": int(count), "mode": mode})
        first = resp[0] if resp else {}
        vals = first.get("response", []) if isinstance(first, dict) else first
        return [int(v, 16) if isinstance(v, str) and v.lower().startswith("0x") else int(v) for v in (vals if isinstance(vals, list) else [vals])]

    @keyword
    def i2c_write(self, camera_model: str, channel: str, slave: str, data: str, mode: str = "8 Bit") -> list:
        """Writes ``data`` (register + values as hex: ``AC0301`` / ``0xAC 0x03 0x01``) to the device at ``slave``."""
        slave_hex = "0x" + self._hex(slave, "slave").lstrip("0").rjust(2, "0")
        return self.send_i2c_transactions(camera_model, channel, {"operation": "Write", "slave": slave_hex, "data": self._hex(data, "data"),
                                                                  "number_of_bits_to_read": 0, "mode": mode})

    # ------------------------------------------------------------------------ virtual channel › image display
    def _grab(self, camera_model: str, channel: str, kind: str, folder: str) -> str:
        reply = self._send("%s.channel.frameGrab", {"cameraModels": camera_model, "channelName": channel, "type": kind, "path": folder})
        files = [v for row in (self._data(reply).get("data") or []) if isinstance(row, dict)
                 for k, v in row.items() if k != "channel" and isinstance(v, str)]
        if not files:
            raise AssertionError(f"The reply names no saved file: {_short(reply)}")
        return files[0]

    @keyword
    def save_image(self, camera_model: str, channel: str, folder: str = "C:\\log") -> str:
        """Saves a frame as an image (``%s.channel.frameGrab``, ``type`` ``Image``); returns the file path on the backend PC."""
        return self._grab(camera_model, channel, "Image", folder)

    @keyword
    def save_raw_frame(self, camera_model: str, channel: str, folder: str = "C:\\log") -> str:
        """Saves a raw frame (``type`` ``Raw_BigEndian``); returns the ``.bin`` path on the backend PC."""
        return self._grab(camera_model, channel, "Raw_BigEndian", folder)

    @keyword
    def show_image_display(self, camera_model: str, channel: str, virtual_channel: str):
        """Switches the live image (shared memory) to a virtual channel (``%s.show.imageDisplay``).
        ``virtual_channel`` is the VC's *Name* in the tester."""
        return self._send("%s.show.imageDisplay", {"cameraModel": camera_model, "channelName": channel, "virtualChannel": virtual_channel})

    @keyword
    def refresh_image(self, camera_model: str, channel: str):
        """Writes a new frame to the shared memory (``%s.image.refresh``; Single streaming mode)."""
        return self._send("%s.image.refresh", self._cc(camera_model, channel))

    # ------------------------------------------------------------------------ virtual channel › embedded line
    @keyword
    def get_embedded_line_info(self, camera_model: str, channel: str) -> dict:
        """``%s.image.getELInfo``; returns ``response`` (``EL_Response``, ``EL Raw``, ``Bitwise Monitoring``)."""
        reply = self._send("%s.image.getELInfo", {"cameraModels": camera_model, "channelName": channel})
        return reply.get("response", reply) if isinstance(reply, dict) else reply

    @keyword
    def save_embedded_lines(self, camera_model: str, channel: str, line_position: int = 1, number_of_lines: int = 1) -> dict:
        """``%s.image.saveEL``; returns ``response``."""
        reply = self._send("%s.image.saveEL", {**self._cc(camera_model, channel), "line_position": int(line_position),
                                                   "number_of _frame": int(number_of_lines)})
        return reply.get("response", reply) if isinstance(reply, dict) else reply

    # ------------------------------------------------------------------------ measurement log
    @keyword
    def query_measurements(self, query: str, timeout: Any = None) -> list:
        """Runs an SQL query on the measurement log (``%s.measurements.query_measurements``); returns the rows.

        | @{rows} = | Query Measurements | SELECT * FROM measurement_data WHERE device = 'Front' AND record = 'I2C_Temperature' LIMIT 10; |
        """
        reply = self._send("%s.measurements.query_measurements", {"query": query, "return_data": True}, timeout=timeout)
        if reply in ("", None):
            return []
        if not isinstance(reply, list):
            raise AssertionError(f"Expected rows, got: {_short(reply)}")
        return reply

    @keyword
    def get_frame_measurements(self, channel: str, units: str = "FrameRate", limit: int = 500) -> list:
        """The latest frame measurements of a channel, as Frame Analysis shows them.
        ``units``: ``FrameRate``, ``FPGACounter``, ``Width`` or ``Height``. Returns the values, newest first."""
        esc = channel.replace("'", "''")
        rows = self.query_measurements(f"SELECT * FROM measurement_data WHERE device = '{esc}' AND record = 'Frame_Measurement' "
                                       f"AND units = '{units}' ORDER BY timestamp DESC LIMIT {int(limit)};")
        return [r.get("measurement_value") for r in rows if isinstance(r, dict)]

    # ------------------------------------------------------------------------ frame information
    @keyword
    def get_channel_frame_info(self, camera_model: str, channel: str) -> dict:
        """The frame information of one channel (``%s.channel.frameInfo``):
        ``{"cameraModel", "channel", "FrameInfo": [{"vc", "fps", "frameCounter", "imageWidth", "imageHeight", "FrameDropCounter", "BitRate"}]}``.

        | ${info} = | Get Channel Frame Info | Front_Camera | Front |
        | Should Be True | ${info}[FrameInfo][0][fps] > 29 |
        """
        reply = self._send("%s.channel.frameInfo", self._cc(camera_model, channel))
        if not isinstance(reply, dict) or not isinstance(reply.get("FrameInfo"), list):
            raise AssertionError(f"The reply has no 'FrameInfo' list: {_short(reply)}")
        return reply

    @keyword
    def get_all_frame_info(self) -> list:
        """The frame information of every configured camera model and channel (``%s.frameInfoAll``): a list
        of what `Get Channel Frame Info` returns."""
        reply = self._send("%s.frameInfoAll", {})
        if not isinstance(reply, list):
            raise AssertionError(f"Expected a list, got: {_short(reply)}")
        return reply

    @keyword
    def get_all_i2c_monitor_results(self) -> list:
        """The I2C monitoring results of every camera model and channel (``%s.i2cMonitorAll``):
        ``[{"i2c_cm": {"I2C Checking": [{"measurement_type", "measurement_value", "status", "metadata"}], "timestamp"},
        "cameraModel", "channelName"}]``."""
        reply = self._send("%s.i2cMonitorAll", {})
        if not isinstance(reply, list):
            raise AssertionError(f"Expected a list, got: {_short(reply)}")
        return reply

    @keyword
    def wait_for_frame_info_message(self, camera_model: str, channel: str, timeout: Any = "5s") -> dict:
        """Waits for the next live frame information message the backend publishes on
        ``%s.frameInfo.<cameraModel>.<channel>`` (the subscription Vision Studio uses) and returns it."""
        subject = self._wire(f"%s.frameInfo.{camera_model}.{channel}")
        t = _seconds(timeout)

        async def wait():
            nc = await self._connect()
            sub = await nc.subscribe(subject)
            try:
                return (await sub.next_msg(timeout=t)).data.decode("utf-8", "replace")
            except Exception:  # noqa: BLE001
                return None
            finally:
                await sub.unsubscribe()
        text = self._run(wait(), t)
        if text is None:
            raise AssertionError(f"No message on {subject} within {t:g} s (is the channel connected?)")
        return parse_reply(text)

    # ---- checks on frame information
    @staticmethod
    def _vcs(info: Any, vc: Any = None) -> list:
        infos = info if isinstance(info, list) else [info]
        rows = [(i.get("cameraModel"), i.get("channel"), r) for i in infos if isinstance(i, dict) for r in (i.get("FrameInfo") or [])]
        if vc not in (None, "", "None"):
            rows = [x for x in rows if str(x[2].get("vc")) == str(vc)]
        if not rows:
            raise AssertionError(f"No frame information{'' if vc in (None, '', 'None') else f' for VC {vc}'}: {_short(info)}")
        return rows

    @keyword
    def frame_rate_should_be_within(self, frame_info: Any, minimum: float, maximum: float, vc: Any = None):
        """Checks ``fps`` of every VC (or of ``vc``) in a frame information reply (or a list of them)."""
        bad = [f"{c}/{ch} VC{r.get('vc')}: {r.get('fps')} fps" for c, ch, r in self._vcs(frame_info, vc)
               if not float(minimum) <= _num(r.get("fps"), "fps") <= float(maximum)]
        if bad:
            raise AssertionError(f"Frame rate outside {minimum}–{maximum}: " + "; ".join(bad))

    @keyword
    def image_size_should_be(self, frame_info: Any, width: int, height: int, vc: Any = None):
        """Checks ``imageWidth`` × ``imageHeight`` of every VC (or of ``vc``)."""
        bad = [f"{c}/{ch} VC{r.get('vc')}: {r.get('imageWidth')}×{r.get('imageHeight')}" for c, ch, r in self._vcs(frame_info, vc)
               if (int(r.get("imageWidth", -1)), int(r.get("imageHeight", -1))) != (int(width), int(height))]
        if bad:
            raise AssertionError(f"Image size not {width}×{height}: " + "; ".join(bad))

    @keyword
    def frames_should_not_drop(self, frame_info: Any, vc: Any = None):
        """Fails when a ``FrameDropCounter`` is not 0."""
        bad = [f"{c}/{ch} VC{r.get('vc')}: {r.get('FrameDropCounter')}" for c, ch, r in self._vcs(frame_info, vc)
               if _num(r.get("FrameDropCounter", 0), "FrameDropCounter") != 0]
        if bad:
            raise AssertionError("Frames dropped: " + "; ".join(bad))

    @keyword
    def frame_counter_should_increase(self, camera_model: str, channel: str, wait: Any = "1s", vc: Any = None) -> float:
        """Reads the frame counter twice, ``wait`` apart, and fails unless it grew. Returns the measured frames per second."""
        before = {r.get("vc"): _num(r.get("frameCounter"), "frameCounter") for _, _, r in self._vcs(self.get_channel_frame_info(camera_model, channel), vc)}
        t0 = time.monotonic()
        time.sleep(_seconds(wait))
        after = {r.get("vc"): _num(r.get("frameCounter"), "frameCounter") for _, _, r in self._vcs(self.get_channel_frame_info(camera_model, channel), vc)}
        dt = time.monotonic() - t0
        stuck = [f"VC{k}: {before[k]:g} → {after.get(k)}" for k in before if after.get(k) is None or after[k] <= before[k]]
        if stuck:
            raise AssertionError(f"Frame counter of {camera_model}/{channel} did not increase: " + "; ".join(stuck))
        return round(min((after[k] - before[k]) / dt for k in before), 2)

    @keyword
    def get_frame_info_for_channel(self, all_frame_info: list, camera_model: str, channel: str) -> dict:
        """Picks one channel's entry from `Get All Frame Info`."""
        for i in all_frame_info:
            if isinstance(i, dict) and i.get("cameraModel") == camera_model and i.get("channel", i.get("channelName")) == channel:
                return i
        raise AssertionError(f"No frame information for {camera_model}/{channel}")

    # ---- checks on I2C monitoring
    @staticmethod
    def _i2c_rows(results: Any, camera_model: str | None = None, channel: str | None = None) -> list:
        out = []
        for e in results if isinstance(results, list) else [results]:
            if not isinstance(e, dict):
                continue
            if camera_model and e.get("cameraModel") != camera_model or channel and e.get("channelName", e.get("channel")) != channel:
                continue
            for group, rows in ((e.get("i2c_cm") or {}).items()):
                if isinstance(rows, list):
                    out += [(e.get("cameraModel"), e.get("channelName"), group, r) for r in rows if isinstance(r, dict)]
        return out

    @keyword
    def i2c_monitoring_should_pass(self, results: Any, camera_model: str | None = None, channel: str | None = None):
        """Fails when a measurement in `Get All I2C Monitor Results` (optionally of one camera model / channel)
        has a status other than ``Passed``, or when there is none."""
        rows = self._i2c_rows(results, camera_model, channel)
        if not rows:
            raise AssertionError("No I2C monitoring results" + (f" for {camera_model}/{channel}" if camera_model or channel else ""))
        bad = [f"{c}/{ch} {r.get('measurement_type')} = {r.get('measurement_value')} ({r.get('status')})"
               for c, ch, _, r in rows if str(r.get("status", "")).lower() != "passed"]
        if bad:
            raise AssertionError("I2C monitoring failed: " + "; ".join(bad))

    @keyword
    def get_i2c_measurement(self, results: Any, camera_model: str, channel: str, measurement_type: str) -> float:
        """The value of one I2C measurement, e.g. ``CH0_Sensor Temperature`` (also found by the part after the channel: ``Sensor Temperature``)."""
        for c, ch, _, r in self._i2c_rows(results, camera_model, channel):
            mt = str(r.get("measurement_type", ""))
            if mt == measurement_type or mt.endswith("_" + measurement_type):
                return _num(r.get("measurement_value"), mt)
        raise AssertionError(f"No I2C measurement '{measurement_type}' for {camera_model}/{channel}")

    # ------------------------------------------------------------------------ camera flashing
    @keyword
    def flash_firmware_file(self, camera_model: str, channel: str, filepath: str) -> Any:
        """Starts flashing (``%s.channel.flashFW``) without waiting; see `Flash Camera` for the whole sequence."""
        return self._send("%s.channel.flashFW", {**self._cc(camera_model, channel), "filepath": filepath})

    @keyword
    def flash_camera(self, camera_model: str, channel: str, boot_loader_script: str | None = None, erase_script: str | None = None,
                     firmware: str | None = None, timeout: Any = "10 min", connect: bool = True) -> dict:
        """Flashes a camera, in the order of the Camera Flashing window, and fails at the first step that fails:

        1. *Initialize SERDES*: ``%s.channel.connect`` (skipped with ``connect=False``)
        2. *Flash Boot Loader*: ``%s.channel.sendI2CFile`` with ``boot_loader_script`` (``.txt``)
        3. *Erase Flash*: ``%s.channel.sendI2CFile`` with ``erase_script`` (``.txt``)
        4. *Flash Firmware*: ``%s.channel.flashFW`` with ``firmware`` (``.bin``), then waits for
           ``%s.cameraflash.complete``; ``%s.cameraflash.progress`` is logged, and an
           ``error_status`` with ``status: true`` fails.

        A script left empty skips its step. Paths are files **on the backend PC**. ``timeout`` is for
        the firmware flash. Returns ``first_frame``, ``boot_loader`` / ``erase`` (the ``Response``
        bytes), ``bytes_written``, ``total_bytes`` and ``seconds``.

        | &{result} = | Flash Camera | Front_Camera | Front |
        | ... | boot_loader_script=C:/flash/boot.txt | erase_script=C:/flash/erase.txt | firmware=C:/flash/fw_2.1.bin |
        """
        for value, ext, what in ((boot_loader_script, ".txt", "Boot loader script"), (erase_script, ".txt", "Erase script"),
                                 (firmware, ".bin", "Firmware")):
            if value and not str(value).lower().endswith(ext):
                raise AssertionError(f"{what} must be a {ext} file: {value}")
        if not (boot_loader_script or erase_script or firmware):
            raise AssertionError("Give at least one of boot_loader_script, erase_script, firmware")
        result: dict = {}
        started = time.monotonic()
        if connect:
            logger.info("Step 1/4: Initialize SERDES")
            result["first_frame"] = self.connect_channels(camera_model, channel).get(channel)
        if boot_loader_script:
            logger.info("Step 2/4: Flash Boot Loader")
            result["boot_loader"] = self.send_i2c_file(camera_model, channel, boot_loader_script)
        if erase_script:
            logger.info("Step 3/4: Erase Flash")
            result["erase"] = self.send_i2c_file(camera_model, channel, erase_script)
        if firmware:
            logger.info("Step 4/4: Flash Firmware")
            result.update(self._flash_and_wait(camera_model, channel, firmware, _seconds(timeout)))
        result["seconds"] = round(time.monotonic() - started, 1)
        logger.info(f"Camera {camera_model}/{channel} flashed: {_short(result)}")
        return result

    def _flash_and_wait(self, camera_model: str, channel: str, firmware: str, timeout: float) -> dict:
        import queue
        subject = self._wire("%s.cameraflash.*")
        messages: queue.Queue = queue.Queue()   # filled by the NATS thread, read here (Robot logs only from this thread)

        async def subscribe():
            nc = await self._connect()
            async def handler(msg):
                messages.put((msg.subject, msg.data.decode("utf-8", "replace")))
            return await nc.subscribe(subject, cb=handler)

        sub = self._run(subscribe())   # before the request: no progress message is missed
        try:
            self.flash_firmware_file(camera_model, channel, firmware)
            end = time.monotonic() + timeout
            written = total = None
            last_step = -1
            while True:
                left = end - time.monotonic()
                if left <= 0:
                    raise AssertionError(f"Flash Firmware {firmware}: no 'complete' message within {timeout:g} s "
                                         f"(last: {written} of {total} bytes)")
                try:
                    subj, text = messages.get(timeout=min(left, 1))
                except queue.Empty:
                    continue
                msg = parse_reply(text)
                if not isinstance(msg, dict):
                    logger.info(f"Unexpected message on {subj}: {_short(text)}")
                    continue
                if subj.endswith(".complete"):
                    if msg.get("completed?", msg.get("completed")) is False:
                        raise AssertionError(f"Flash Firmware {firmware}: not completed: {_short(msg)}")
                    done = msg.get("bytes_written", written)
                    logger.info(f"Flashing complete: {done} bytes written")
                    return {"bytes_written": done, "total_bytes": total}
                if subj.endswith(".progress"):
                    err = msg.get("error_status") or {}
                    if isinstance(err, dict) and err.get("status") is True:
                        raise AssertionError(f"Flash Firmware {firmware}: failed at {written} of {total} bytes: "
                                             f"code {err.get('code')} {err.get('source', '')}".rstrip())
                    written = msg.get("number_of_bytes _written", msg.get("number_of_bytes_written", written))
                    total = msg.get("total_byte", msg.get("total_bytes", total))
                    if isinstance(written, (int, float)) and total:
                        pct = int(100 * written / total)
                        if pct // 10 != last_step:
                            logger.info(f"Flashing: {written} of {total} bytes ({pct} %)")
                            last_step = pct // 10
        finally:
            self._run(sub.unsubscribe())
