import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from media_ai import speech


class Speech(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        (self.dir / "w").write_bytes(b"model")
        self.base = self.dir.as_uri() + "/"
        self.good = hashlib.sha256(b"model").hexdigest()

    def test_downloads_once(self):
        src = self.dir / "models.json"
        src.write_text(json.dumps({"a/b": {"name": "b-int8", "base": self.base, "files": [{"name": "w", "sha256": self.good}]}}))
        with mock.patch.dict("os.environ", {"MEDIA_AI_MODELS": str(self.dir / "m")}):
            got = Path(speech.cpu_model_dir("a/b", src))
            self.assertEqual((got / "w").read_bytes(), b"model")
            with mock.patch.object(speech, "fetch", side_effect=AssertionError("不該再下載")):
                self.assertEqual(speech.cpu_model_dir("a/b", src), str(got))

    def test_unknown_model_says_what_to_do(self):
        with self.assertRaises(SystemExit):
            speech.cpu_model_dir("no/such", self.dir / "none.json")

    def test_wrong_file_is_thrown_away(self):
        to = self.dir / "x" / "w"
        with self.assertRaises(RuntimeError):
            speech.fetch(self.base + "w", to, "0" * 64, lambda s: None)
        self.assertEqual(list(to.parent.iterdir()), [])

    def test_engine_can_be_chosen(self):
        with mock.patch.object(speech.sys, "platform", "darwin"), mock.patch.dict("os.environ", {"MEDIA_AI_ENGINE": ""}):
            self.assertFalse(speech.on_cpu())
        with mock.patch.object(speech.sys, "platform", "linux"):
            self.assertTrue(speech.on_cpu())


    def test_hear_works_on_both_engines(self):
        cpu = mock.Mock()
        cpu.transcribe.return_value = ([mock.Mock(text="老闆"), mock.Mock(text="早安")], None)
        with mock.patch.object(speech, "on_cpu", return_value=True), mock.patch.object(speech, "cpu_model", return_value=cpu), mock.patch.object(speech, "read_any", return_value="聲音"):
            self.assertEqual(speech.hear("a.wav", "提示"), ["老闆", "早安"])
        mac = mock.Mock()
        mac.transcribe.return_value = {"segments": [{"text": "老闆"}]}
        with mock.patch.object(speech, "on_cpu", return_value=False), mock.patch.dict(sys.modules, {"mlx_whisper": mac}):
            self.assertEqual(speech.hear("a.wav", "提示"), ["老闆"])


if __name__ == "__main__":
    unittest.main()
