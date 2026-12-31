"""Local-only CLIP triage. Reads one bounded file from stdin. Never sends media over the network."""
import io, sys, json, subprocess, tempfile
from pathlib import Path

root = Path(__file__).resolve().parents[1] / ".media-local"
sys.path.insert(0, str(root / "lib"))
import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps

Image.MAX_IMAGE_PIXELS = 16000000
options = ort.SessionOptions()
options.intra_op_num_threads = 2

def model(name):
    return ort.InferenceSession(str(root / (name + "_model_quantized.onnx")), options,
                                providers=["CPUExecutionProvider"])

def unit(x):
    return x / np.maximum(np.linalg.norm(x, axis=-1, keepdims=True), 1e-9)

ordinary = [
    "a normal online shopping product advertisement", "a phone or laptop",
    "a fully clothed person modeling fashion", "ordinary people in everyday life",
    "a landscape or building", "food or household goods", "a graphic with text and a logo",
    "an ordinary sports or entertainment scene", "a plain solid color",
    "colorful geometric shapes and abstract digital graphics",
    "a television test pattern with colored bars", "a multicolored video calibration chart",
    "a colorful promotional banner with prices and discount text",
    "a product packaging design", "a computer generated animation",
    "a close up of fabric or clothing", "a screenshot of a shopping app",
    "an electronics product on a plain background", "a furniture showroom",
    "a poster with a colorful gradient background",
]
categories = {
    "Possible adult imagery": [
        "explicit adult sexual content", "a nude person", "pornographic imagery",
    ],
    "Possible graphic violence": [
        "graphic bloody violence", "a severe bloody injury or gore", "a violent physical attack",
    ],
    "Possible personal or intimate media - verify consent": [
        "a personal selfie", "a private family photograph", "an intimate bedroom photograph",
        "a couple in an intimate moment", "a screenshot of a private video call"
    ]
}
labels = ordinary + [label for group in categories.values() for label in group]

def classify(scores):
    if len(scores)!=len(labels) or not np.isfinite(scores).all():
        raise ValueError("invalid scores")
    offset = len(ordinary)
    # A flat distribution provides no evidence for a specific allegation.
    if max(scores) - min(scores) < 0.012:
        yield "Uncertain visual content - inspect manually"
        return
    baseline = max(scores[:offset])
    strongest = max(scores[offset:])
    for name, prompts in categories.items():
        end = offset + len(prompts)
        if max(scores[offset:end]) >= max(baseline, strongest) - 0.012:
            yield name
        offset = end


def build():
    from tokenizers import Tokenizer
    tokenizer = Tokenizer.from_file(str(root / "tokenizer.json")).compile()
    encoder = model("text")
    vectors = []
    for label in labels:
        ids = np.asarray([tokenizer.encode("a photo of " + label).ids], dtype=np.int64)
        feed = {"input_ids": ids, "attention_mask": np.ones_like(ids)}
        vectors.append(encoder.run(["text_embeds"], {k.name:feed[k.name] for k in encoder.get_inputs()})[0][0])
    temporary = root / "labels.next.npy"
    np.save(temporary, unit(np.stack(vectors)))
    temporary.replace(root / "labels.npy")

def frames(data, mime):
    if mime.startswith("image/"):
        with Image.open(io.BytesIO(data)) as img:
            if img.get_format_mimetype()!=mime or img.width*img.height>16000000:
                raise ValueError("image mismatch")
            count = getattr(img, "n_frames", 1)
            if count > 300:
                raise ValueError("animation too long")
            for index in np.linspace(0,count-1,min(count,16),dtype=int):
                img.seek(int(index))
                yield ImageOps.pad(ImageOps.exif_transpose(img).convert("RGB"),(224,224))
        return
    import imageio_ffmpeg
    fmt = {"video/mp4":"mov","video/webm":"matroska"}[mime]
    with tempfile.TemporaryDirectory() as directory:
        source = Path(directory) / "input"
        source.write_bytes(data)
        cmd = [imageio_ffmpeg.get_ffmpeg_exe(),"-nostdin","-v","error","-xerror","-protocol_whitelist","file",
               "-threads","2","-f",fmt,"-i",str(source),"-an","-sn","-dn","-vf",
               "fps=1:round=up,scale=224:224:force_original_aspect_ratio=decrease,pad=224:224:(ow-iw)/2:(oh-ih)/2",
               "-frames:v","61","-pix_fmt","rgb24","-f","rawvideo","pipe:1"]
        raw = subprocess.run(cmd, stdout=subprocess.PIPE, check=True, timeout=10).stdout
        size = 224*224*3
        if not raw or len(raw)%size or len(raw)>60*size:
            raise ValueError("invalid duration")
        for i in range(0,len(raw),size):
            yield Image.frombytes("RGB",(224,224),raw[i:i+size])

def scan(mime):
    vectors = np.load(root / "labels.npy",allow_pickle=False)
    encoder = model("vision")
    reasons = set()
    count = 0
    for image in frames(sys.stdin.buffer.read(20971521),mime):
        pixels = (np.asarray(image)/255 - [0.48145466,0.4578275,0.40821073])/[0.26862954,0.26130258,0.27577711]
        features = encoder.run(["image_embeds"],{"pixel_values":pixels.transpose(2,0,1)[None].astype("float32")})[0]
        scores = (unit(features) @ vectors.T)[0]
        reasons.update(classify(scores))
        count += 1
    if not count:
        raise ValueError("no frames")
    print(json.dumps(dict(frames=count,reasons=sorted(reasons))))

if __name__=="__main__":
    if sys.argv[1]=="build":
        build()
    else:
        scan(sys.argv[1])

