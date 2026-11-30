"""Download Apple's iPhone Duo USDZ and flatten its open pose into public/model.

Apple's model is not ours to redistribute, so public/model is gitignored and each
clone runs this once:  pip install usd-core pillow && python3 scripts/prepare-model.py."""

from io import BytesIO
from pathlib import Path
from urllib.request import urlretrieve
from zipfile import ZipFile

from pxr import Sdf, Usd

try:
    from PIL import Image
except ImportError:
    # Without it the textures would ship as the original PNG/JPEG, several times the WebP size.
    raise SystemExit("prepare-model.py needs Pillow: pip install usd-core pillow")


assets = Path(__file__).resolve().parents[1] / "public" / "model"
textures = assets / "textures"
textures.mkdir(parents=True, exist_ok=True)
for stale in textures.iterdir():
    if stale.is_file():
        stale.unlink()

# The source archive is cached outside public/, which ships whole with the site: a re-run
# reuses it instead of downloading Apple's file again, and it is never published.
cache = Path(__file__).resolve().parents[1] / ".cache"
cache.mkdir(exist_ok=True)
model = cache / "iPhone_Duo_Star_White.usdz"
(assets / model.name).unlink(missing_ok=True)  # left there by earlier versions of this script
model_url = "https://www.apple.com/105/media/us/iphone-duo/2026/9305e4b9-72d9-4c05-9381-b572adadd5e5/ar/iPhone_Duo_e-sim_Star-White_Variant.usdz"
if not model.exists():
    print("Downloading the Apple reference model...", flush=True)
    urlretrieve(model_url, model)

with ZipFile(model) as archive:
    for name in archive.namelist():
        suffix = Path(name).suffix.lower()
        if suffix not in {".png", ".jpg", ".jpeg", ".avif"}:
            continue
        data = archive.read(name)
        if suffix in {".png", ".jpg", ".jpeg"}:
            target = textures / f"{Path(name).stem}.webp"
            with Image.open(BytesIO(data)) as image:
                image.save(target, "WEBP", quality=90, method=6)
        else:
            (textures / Path(name).name).write_bytes(data)

print("Preparing the unfolded pose...", flush=True)
stage = Usd.Stage.Open(str(model))
stage.GetDefaultPrim().GetVariantSet("Pose").SetVariantSelection("Landscape")
flattened = Usd.Stage.Open(stage.Flatten())
for prim in flattened.Traverse():
    for attribute in prim.GetAttributes():
        value = attribute.Get()
        if isinstance(value, Sdf.AssetPath) and value.path:
            # Flattening resolves USDZ references to package paths; use local texture paths for the browser.
            filename = Path(value.path.split("[")[-1].rstrip("]")).name
            webp = f"{Path(filename).stem}.webp"
            if filename.lower().endswith((".png", ".jpg", ".jpeg")) and (textures / webp).exists():
                filename = webp
            attribute.Set(Sdf.AssetPath(f"textures/{filename}"))
flattened.GetRootLayer().Export(str(assets / "iPhone_Duo_Render.usdc"))

print("Model ready in public/model.")
