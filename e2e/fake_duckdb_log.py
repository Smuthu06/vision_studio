"""The fake backend's measurement log: what the real backend writes while logging is on.

Each Start logging makes a new run folder, <root>/%d_%m_%y_%H_%M_%S, and writes the log there as a
series of DuckDB files, <prefix>_%d_%m_%y_%H_%M_%S.duckdb, split by size. Every file holds all
channels of the camera model and has the tables measurement_data and errors of the CTP log format:

    Frame_Measurement     5 rows per frame and channel (FPS, Height, Width, FPGA and EL frame counter), 30 frames a second
    I2C_RegisterMonitor   every 10 s, one row per register
    I2C_Error_Count       every 10 s, one row per counter
    I2C_Temperature       every 10 s, one row per sensor
    I2C_Transaction       every 10 s, one row per channel (metadata double-encoded, as the real backend sometimes does)

Frame rows carry the channel in the measurement_type prefix (device and dut_id are empty); I2C rows
carry it in device. row_counter restarts in each file. In mode "drops" every channel skips a frame
counter value every 10th frame, and each drop is written to errors.

Needs the duckdb package (pip install duckdb). Without it the folder is still made and returned.
"""
from __future__ import annotations

import json, math, os, threading, time
from datetime import datetime, timedelta

SCHEMA = """
CREATE SEQUENCE seq_measurement_counter;
CREATE TABLE measurement_data (
    uuid                 TEXT,
    timestamp            TIMESTAMP,
    measurement_type     TEXT,
    measurement_value    REAL,
    status               TEXT,
    units                TEXT,
    socket_id            INT,
    dut_id               TEXT,
    device               TEXT,
    serial_number        TEXT,
    attachments          TEXT,
    metadata             JSON,
    record               TEXT,
    measurement_template TEXT,
    row_counter          BIGINT DEFAULT nextval('seq_measurement_counter')
);
CREATE TABLE errors (timestamp TIMESTAMP, source TEXT, message TEXT);
"""
COLUMNS = ("uuid, timestamp, measurement_type, measurement_value, status, units, socket_id, dut_id, device, "
           "serial_number, attachments, metadata, record, measurement_template")
STAMP = "%d_%m_%y_%H_%M_%S"
FPS = 30
I2C_EVERY_S = 10
REGISTERS = [("FRAME_COUNTER", "0x6D 0x81 0xC0", 0x33, "Passed", 109, [129, 192]),
             ("IMG_ERR_STS12", "0x6D 0x81 0xC4", 0x00, "Passed", 109, [129, 196]),
             ("SER_VDD_OV_ERR", "0x81 0x0 0x9", 0x35, "Failed", 129, [0, 9])]
COUNTERS = [("SER_DECODING_ERROR", "0x81 0x0 0x1B"), ("DES_CRC_ERROR", "0x51 0x0 0x22")]
SENSORS = [("PMIC_TEMP", 41.0), ("IMAGER_TEMP", 55.0)]

try:
    import duckdb  # type: ignore
except ImportError:   # the folder is still made; Review then shows a run without log files
    duckdb = None


def ts_text(t: datetime) -> str:
    return t.strftime("%Y-%m-%d %H:%M:%S.%f")


class RunLog:
    """One logging run of one camera model: a thread appends rows twice a second until stop()."""

    def __init__(self, root: str, prefix: str, channels: list[str], split_bytes: int, drops=lambda: False):
        self.started = datetime.now()
        os.makedirs(root, exist_ok=True)
        folder = os.path.join(root, self.started.strftime(STAMP))
        n = 1
        while os.path.exists(folder):               # two runs in one second: the next free second
            folder = os.path.join(root, (self.started + timedelta(seconds=n)).strftime(STAMP))
            n += 1
        os.makedirs(folder)
        self.folder = os.path.abspath(folder)
        self.prefix = "".join(c if c.isalnum() or c in "-_" else "_" for c in prefix) or "Log"
        self.channels = channels or ["CH0"]
        self.split_bytes = max(64 * 1024, split_bytes)
        self.drops = drops
        self.files: list[str] = []
        self.con = None
        self.path = ""
        self.counters = {ch: 0 for ch in self.channels}
        self.frame_no = 0
        self.next_i2c = 0.0
        self.paused = False
        self._stop = threading.Event()
        self._lock = threading.Lock()
        self._thread = None
        if duckdb is not None:
            self._open(self.started)
            self._thread = threading.Thread(target=self._loop, daemon=True)
            self._thread.start()

    # ---- files
    def _open(self, t: datetime):
        name = f"{self.prefix}_{t.strftime(STAMP)}.duckdb"
        n = 1
        while os.path.exists(os.path.join(self.folder, name)):   # names are by the second
            name = f"{self.prefix}_{(t + timedelta(seconds=n)).strftime(STAMP)}.duckdb"
            n += 1
        self.path = os.path.join(self.folder, name)
        self.con = duckdb.connect(self.path)
        self.con.execute(SCHEMA)
        self.files.append(self.path)

    def _close(self):
        if self.con is not None:
            self.con.execute("CHECKPOINT")
            self.con.close()
            self.con = None

    def _roll_if_big(self, now: datetime):
        self.con.execute("CHECKPOINT")
        if os.path.getsize(self.path) >= self.split_bytes:
            self._close()
            self._open(now)

    # ---- rows
    def _frames(self, now: datetime, count: int) -> tuple[list, list]:
        rows, errors = [], []
        for i in range(count):
            self.frame_no += 1
            t = now - timedelta(seconds=(count - 1 - i) / FPS)
            stamp = ts_text(t)
            fps = round(29.9 + 0.12 * math.sin(self.frame_no / 70), 2)
            for ch in self.channels:
                step = 1
                if self.drops() and self.frame_no % 10 == 0:
                    step = 2                          # one frame lost: the counters jump by 2
                    errors.append((t, "Frame Analysis Worker", f"{ch}: frame counter jumped from {self.counters[ch]} to {self.counters[ch] + 2}"))
                self.counters[ch] += step
                n = self.counters[ch]
                meta = json.dumps({"Height": 960, "Width": 1280, "FPS": fps, "VC": 0, "Frame Counter": n, "EL Frame Counter": n,
                                   "timestamp": self.frame_no, "timestamp_rel": stamp, "Width Error": False, "Height Error": False,
                                   "FPS Error": False, "log?": False,
                                   "raw_data": [{"Start Flag": True, "End Flag": False, "Data": 3456, "Data Lenght": 30, "Event": 1, "Error": 0, "timestamp": 11}]})
                for sig, val, unit in (("FPS", fps, "FrameRate"), ("Height", 960, "Height"), ("Width", 1280, "Width"),
                                       ("Frame Counter", n, "FPGACounter"), ("EL Frame Counter", n, "ELCounter")):
                    rows.append(("", t, f"{ch}_{sig}", float(val), "Passed", unit, 0, "", "", "", "", meta, "Frame_Measurement", ""))
        return rows, errors

    def _i2c(self, now: datetime) -> list:
        rows = []
        cycle = int((now - self.started).total_seconds() // I2C_EVERY_S)
        for ch in self.channels:
            base = dict(t=now, dev=ch)
            for name, cmd, val, status, slave, regs in REGISTERS:
                meta = {"command": cmd, "response": f"0x{val:02X}", "config": {
                    "Mode": "Read", "Slave Address": slave, "Register(s)": regs, "Mask": 0, "Expectation": 0,
                    "Error String": name, "Link Options": "None", "Bit Mode": "16-Bit", "Read Bytes": 1}}
                rows.append(("BCC5C0D2-1325-48EF-9A19-03E02154217B", base["t"], f"{ch}_{name}_None", float(val), status, "", 0, ch, ch, "", "",
                             json.dumps(meta), "I2C_RegisterMonitor", ""))
            for k, (name, cmd) in enumerate(COUNTERS):
                val = cycle * k                       # the CRC counter rises, the decoding one stays at 0
                meta = {"command": cmd, "response": hex(val), "config": {"Error String": name, "Link Options": "None"}}
                rows.append(("", base["t"], f"{ch}_{name}_None", float(val), "Passed", "", 0, ch, ch, "", "",
                             json.dumps(meta), "I2C_Error_Count", ""))
            for name, t0 in SENSORS:
                v = round(t0 + 2 * math.sin(cycle / 3), 2)
                rows.append(("", base["t"], f"{ch}_{name}", float(v), "Passed", "C", 0, ch, ch, "", "",
                             json.dumps({"command": "0x35 0x10", "response": hex(int(v)), "config": {"Min Limit": -40, "Max Limit": 105}}),
                             "I2C_Temperature", ""))
            meta = {"slave address": 108, "registers": [77, 38], "read data": 77, "timestamp": now.strftime("%Y-%m-%dT%H:%M:%S.%fZ"), "mode": "Read",
                    "raw_data": [{"Start Flag": True, "End Flag": False, "Data": 582, "Data Lenght": 12, "Event": 1, "Error": 0, "timestamp": 2377811.4584},
                                 {"Start Flag": False, "End Flag": True, "Data": 589, "Data Lenght": 12, "Event": 1, "Error": 0, "timestamp": 2377812.2612}]}
            rows.append(("", base["t"], f"MSIL_SVC_{ch}_I2C_Transaction", 0.0, "Skipped", "", 0, ch, ch, "", "",
                         json.dumps(json.dumps(meta)), "I2C_Transaction", ""))   # double-encoded
        return rows

    def _write(self, rows: list, errors: list):
        if rows:
            self.con.executemany(f"INSERT INTO measurement_data ({COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", rows)
        if errors:
            self.con.executemany("INSERT INTO errors VALUES (?, ?, ?)", errors)

    def _tick(self, last: float) -> float:
        t = time.monotonic()
        count = max(1, round((t - last) * FPS))
        now = datetime.now()
        with self._lock:
            if self.con is None or self.paused:
                return t
            rows, errors = self._frames(now, count)
            el = time.monotonic()
            if el >= self.next_i2c:
                rows += self._i2c(now)
                self.next_i2c = el + I2C_EVERY_S
            self._write(rows, errors)
            self._roll_if_big(now)
        return t

    def _loop(self):
        last = time.monotonic() - 1 / FPS
        self.next_i2c = 0.0
        while not self._stop.wait(0.5):
            try:
                last = self._tick(last)
            except Exception as e:   # keep the fake alive; the test sees the missing rows
                print(f"fake log: {e}", flush=True)

    # ---- control
    def pause(self, on: bool):
        with self._lock:
            self.paused = on

    def stop(self):
        self._stop.set()
        if self._thread:
            self._thread.join(5)
        with self._lock:
            if self.con is not None:
                try:
                    self.con.execute("INSERT INTO errors VALUES (?, ?, ?)", (datetime.now(), "Logger", "Logging stopped"))
                except Exception:
                    pass
            self._close()
