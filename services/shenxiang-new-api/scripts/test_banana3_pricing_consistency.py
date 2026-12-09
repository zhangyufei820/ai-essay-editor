from decimal import Decimal
from pathlib import Path
import re
import unittest

import sync_app_model_permissions as permissions


class Banana3PricingConsistencyTest(unittest.TestCase):
    def test_catalog_and_classic_share_cny_output_prices(self):
        classic = Path(__file__).resolve().parents[1] / "src-patch/web/classic/src/constants"
        source = (classic / "nanoBanana3Pricing.js").read_text(encoding="utf-8")
        model = re.search(r"NANO_BANANA_3_MODEL = '([^']+)'", source)
        self.assertIsNotNone(model)
        self.assertEqual(model.group(1), permissions.BANANA3_MODEL)
        prices = {
            size: Decimal(amount)
            for size, amount in re.findall(r"'(\dK)': ([\d.]+)", source)
        }
        self.assertEqual(prices, permissions.BANANA3_OUTPUT_CNY)
