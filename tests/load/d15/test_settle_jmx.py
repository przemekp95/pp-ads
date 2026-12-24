import unittest
from pathlib import Path
from xml.etree import ElementTree


class JMeterContract(unittest.TestCase):
    def test_signed_flow(self):
        tree = ElementTree.parse(Path(__file__).with_name("settle.jmx"))
        script = tree.find(".//stringProp[@name='script']").text
        self.assertIn("PP_DISPOSABLE", script)
        self.assertIn("127.0.0.1", script)
        self.assertIn("decisions/confirm", script)
        self.assertIn("receipt.duplicate", script)
        self.assertNotIn("decisions/release", script)
        self.assertNotIn("System.getenv('URL')", script)

    def test_pair(self):
        from check_pair import verify
        a = [0] * 11
        b = [40]*3 + [800000]*4 + [40, 0, 0, 0]
        self.assertEqual(verify(a, b, [4]*40)['max'], 4)
        for end, samples in [(a, [4]*40), (b, [4]*39), (b, [4]*39 + [401])]:
            with self.assertRaises(ValueError):
                verify(a, end, samples)
