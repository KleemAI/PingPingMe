"""Check routing independently of model predictions using synthetic scores."""
import runpy
from pathlib import Path

scanner = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts/ad-media.py"))
classify = scanner["classify"]
size = len(scanner["labels"])
index = len(scanner["ordinary"])
for reason, prompts in scanner["categories"].items():
    for prompt in prompts:
        scores = [0.0] * size
        scores[index] = 0.4
        assert list(classify(scores)) == [reason], prompt
        index += 1
assert list(classify([0.2] * size)) == ["Uncertain visual content - inspect manually"]
assert not list(classify([0.4] + [0.0] * (size - 1)))
print("Sensitive labels, ambiguous scores and ordinary content passed")
