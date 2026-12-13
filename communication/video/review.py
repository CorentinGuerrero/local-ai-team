"""Measure composited pixels before voice synthesis. No model or media downloads."""
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from render import Animator, compose
from PIL import Image, ImageChops


def inspect(animator, scene, colors):
    if not scene.get("motion"):
        return "Composition absente."
    scene["duration"] = max(2.6, len(scene["text"])/15)
    empty = tiny = clipped = 0
    for fraction in (.22, .5, .82):
        animator.t = .15 + scene["duration"]*fraction
        stage = compose(animator, scene, colors)
        bg = Image.new("RGB", stage.size, colors["bg"])
        frame = bg.copy()
        frame.paste(stage, (0, 0), stage)
        channels = ImageChops.difference(frame, bg).split()
        mask = ImageChops.lighter(ImageChops.lighter(*channels[:2]), channels[2]).point(lambda v: 255 if v > 32 else 0)
        box = mask.getbbox()
        if not box:
            empty += 1
        elif mask.histogram()[255] < stage.width*stage.height*.003:
            tiny += 1
        elif 0 in box[:2] or box[2] == stage.width or box[3] == stage.height:
            clipped += 1
    if empty >= 2:
        return "Illustration invisible sur plusieurs images. Vérifie le contraste et les temps."
    if tiny >= 2:
        return "Dessin trop petit ou peu contrasté. Agrandis-le."
    if clipped >= 2:
        return "Dessin coupé sur plusieurs images. Recentre ou réduis la taille."
    return ""


if __name__ == "__main__":
    options = json.load(sys.stdin)
    animator = Animator(options, Path(sys.argv[1]))
    notes = []
    for i, scene in enumerate(options["scenes"]):
        try:
            notes.append(inspect(animator, scene, options["palette"][("deep","paper","accent","paper")[i%4]]))
        except (ValueError, KeyError, TypeError, ArithmeticError, IndexError):
            notes.append("Rendu impossible. Simplifie les calques.")
        for layer in scene.get("motion", {}).get("layers", []):
            layer.pop("_tile", None)
    print(json.dumps(notes))
