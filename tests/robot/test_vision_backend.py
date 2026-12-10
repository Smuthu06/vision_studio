"""Unit tests of VisionBackend.py without a backend: python -m unittest discover -s tests/robot"""
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(__file__))
from VisionBackend import VisionBackend, parse_reply, reply_failure  # noqa: E402


class Replies(unittest.TestCase):
    def test_reads_the_malformed_connect_reply(self):
        r = parse_reply('{"code":200,{"data":{"cameraModels":"sample","channelNames":["front"],"status":"connected","first frame":[123.94]}}}')
        self.assertEqual(r["data"]["first frame"], [123.94])
        self.assertIsNone(reply_failure(r))

    def test_keeps_text_and_lists(self):
        self.assertEqual(parse_reply("loaded"), "loaded")
        self.assertEqual(parse_reply('[{"cameraModel":"a"}]'), [{"cameraModel": "a"}])
        self.assertEqual(parse_reply("  "), "")

    def test_success_rules(self):
        ok = [{"status": "ok"}, {"status": 200, "data": {"status": "stopped"}}, {"Valid Config": True}, {"completed": True, "Response": [44]},
              {}, [], "loaded", {"fusa_time": 22, "status": "passed", "code": 200}]
        bad = [({"code": 500, "data": {"status": "no power supply"}}, "code 500: no power supply"),
               ({"status": "error", "message": "Bit file not found"}, "Bit file not found"),
               ({"ok": False}, "refused"), ({"success": False, "message": "busy"}, "busy"),
               ({"Valid Config": False}, "invalid configuration"), ({"completed": False, "message": "file not found"}, "not completed: file not found"),
               ({"completed?": False}, "not completed"), ({"error": "fault injection not available"}, "fault injection not available"),
               ({"status": "failed", "fusa_time": 37}, "failed"), ("error: no camera", "error: no camera"), ({"status": 404}, "code 404")]
        for r in ok:
            self.assertIsNone(reply_failure(r), r)
        for r, why in bad:
            self.assertEqual(reply_failure(r), why, r)


class Library(unittest.TestCase):
    def test_topic_replaces_the_first_word(self):
        lib = VisionBackend(topic="acme")
        self.assertEqual(lib._wire("vision.channel.connect"), "acme.channel.connect")
        self.assertEqual(lib._wire("channel.connect"), "acme.channel.connect")
        self.assertEqual(lib._wire("vision.frameInfoAll"), "acme.frameInfoAll")

    def test_percent_s_is_the_topic(self):
        lib = VisionBackend(topic="xyz")
        self.assertEqual(lib.get_subject("%s.channel.connect"), "xyz.channel.connect")
        self.assertEqual(lib.get_subject("%s.frameInfo.cam.front"), "xyz.frameInfo.cam.front")
        self.assertEqual(lib.get_subject("%s"), "xyz")

    def test_arguments_win_over_the_file(self):
        with tempfile.NamedTemporaryFile("w", suffix=".ini", delete=False, encoding="utf-8") as f:
            f.write("[nats]\nurl = nats://10.1.2.3:4222\ntimeout_ms = 2500\n[Topic Name]\ntopic = acme\n")
        try:
            lib = VisionBackend(ini=f.name, topic="lab7")
            self.assertEqual((lib.url, lib.timeout, lib.get_subject("%s.stop")), ("nats://10.1.2.3:4222", 2.5, "lab7.stop"))
        finally:
            os.unlink(f.name)

    def test_reads_the_sample_configuration_file(self):
        lib = VisionBackend(ini=os.path.join(os.path.dirname(__file__), "vision_backend.ini"))
        self.assertEqual((lib.url, lib.timeout, lib.topic), ("nats://127.0.0.1:4222", 10.0, "vision"))

    def test_rejects_an_invalid_topic(self):
        with self.assertRaises(AssertionError):
            VisionBackend(topic="a.b")

    def test_reads_the_programs_ini(self):
        with tempfile.NamedTemporaryFile("w", suffix=".ini", delete=False, encoding="utf-8") as f:
            f.write("[app]\nconfig_dir = configurations\nflag_without_value\n[NATS]\nurl = nats://10.1.2.3:4222   ; bench\ntimeout_ms = 2500\n"
                    "[Topic Name]\ntopic = acme\n")
        try:
            lib = VisionBackend(ini=f.name)
            self.assertEqual((lib.url, lib.timeout, lib.topic), ("nats://10.1.2.3:4222", 2.5, "acme"))
        finally:
            os.unlink(f.name)

    def test_frame_info_checks(self):
        lib = VisionBackend()
        info = {"cameraModel": "sample", "channel": "front", "FrameInfo": [
            {"vc": 0, "fps": 30.09, "frameCounter": 234, "imageWidth": 1280, "imageHeight": 964, "FrameDropCounter": 0, "BitRate": 0.58},
            {"vc": 1, "fps": 12.0, "frameCounter": 99, "imageWidth": 640, "imageHeight": 480, "FrameDropCounter": 3, "BitRate": 0.1}]}
        lib.frame_rate_should_be_within(info, 29.5, 30.5, vc=0)
        lib.image_size_should_be(info, 1280, 964, vc=0)
        with self.assertRaisesRegex(AssertionError, "VC1: 12.0 fps"):
            lib.frame_rate_should_be_within(info, 29.5, 30.5)
        with self.assertRaisesRegex(AssertionError, "Frames dropped: sample/front VC1: 3"):
            lib.frames_should_not_drop([info])
        self.assertIs(lib.get_frame_info_for_channel([info], "sample", "front"), info)

    def test_i2c_monitor_checks(self):
        lib = VisionBackend()
        results = [{"i2c_cm": {"I2C Checking": [{"measurement_type": "CH0_Sensor Temperature", "measurement_value": 35.6,
                                                  "status": "Passed", "metadata": "{}"}], "timestamp": "11-12-2026:16:59"},
                    "cameraModel": "sample", "channelName": "front"}]
        lib.i2c_monitoring_should_pass(results)
        self.assertEqual(lib.get_i2c_measurement(results, "sample", "front", "Sensor Temperature"), 35.6)
        results[0]["i2c_cm"]["I2C Checking"][0]["status"] = "Failed"
        with self.assertRaisesRegex(AssertionError, "CH0_Sensor Temperature = 35.6 \\(Failed\\)"):
            lib.i2c_monitoring_should_pass(results)
        with self.assertRaisesRegex(AssertionError, "No I2C monitoring results for sample/rear"):
            lib.i2c_monitoring_should_pass(results, "sample", "rear")


if __name__ == "__main__":
    unittest.main()
