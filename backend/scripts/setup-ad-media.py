# Run with Python 3.12, from any directory, then use that interpreter for AD_MEDIA_PYTHON.
import subprocess,sys,urllib.request
from pathlib import Path

scripts=Path(__file__).resolve().parent
out=scripts.parent / ".media-local"
out.mkdir(exist_ok=True)
subprocess.run([sys.executable,"-m","pip","install","--target",str(out/"lib"),
    "--only-binary=:all:","--upgrade","onnxruntime==1.32.0","imageio-ffmpeg==0.8.2",
    "tokenizers==1.0.1","numpy==2.3.5","pillow==13.0.0"],check=True)
for name in ["onnx/vision_model_quantized.onnx","onnx/text_model_quantized.onnx","tokenizer.json"]:
    target=out/Path(name).name
    url="https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/main/"+name
    urllib.request.urlretrieve(url,target.with_suffix(".partial"))
    target.with_suffix(".partial").replace(target)
subprocess.run([sys.executable,str(scripts/"ad-media.py"),"build"],check=True)
