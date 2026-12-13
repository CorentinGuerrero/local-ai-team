"""Composite independent layers in a clipped stage between the brand and captions."""
import math
from PIL import Image, ImageDraw
from motifs import clamp, draw_motif


def tile(animator, layer, colors, elapsed, progress):
    kind, label = layer["type"], layer["label"]
    if kind == "svg":
        if "_tile" not in layer:
            image = Image.new("RGBA", (1080, 1080))
            draw = ImageDraw.Draw(image)
            for shape in layer["geometry"]:
                points = [(round(60+9.6*x), round(60+9.6*y)) for x,y in shape["points"]]
                if shape["fill"] != "none":
                    draw.polygon(points, colors.get(shape["fill"], shape["fill"]))
                if shape["stroke"] != "none":
                    draw.line(points, colors.get(shape["stroke"], shape["stroke"]), round(shape["width"]*9.6), joint="curve")
            layer["_tile"] = image
        return layer["_tile"]
    ink, bg = colors[layer["tone"]], colors["bg"]
    height = {"robot": 1080, "disc": 1080, "ring": 1080, "bar": 64,
              "tag": 240, "bubble": 340, "text": 370}.get(kind, 600)
    image = Image.new("RGBA", (1080, height))
    d = animator.draw = ImageDraw.Draw(image)
    if layer["entry"] == "type":
        label = label[:math.ceil(len(label)*clamp(progress*1.6))]
    if kind == "robot":
        animator.robot(540, 555, 875, animator.options["palette"]["deep"]["bright"])
    elif kind in ("disc", "ring"):
        d.ellipse((4, 4, 1075, 1075), ink if kind == "disc" else None, ink, 54)
    elif kind == "bar":
        d.rounded_rectangle((0, 0, 1079, 63), 32, ink)
    elif kind in ("bubble", "tag", "text", "card"):
        if kind != "text":
            bottom = height-55 if kind == "bubble" else height-1
            d.rounded_rectangle((0, 0, 1079, bottom), 120 if kind == "tag" else 60, ink)
            if kind == "bubble":
                d.polygon([(90, 264), (90, 339), (190, 264)], ink)
        animator.label((540, 140 if kind == "bubble" else height//2), label,
                       ink if kind == "text" else bg, 142 if kind == "text" else 106, 980, 2)
    elif kind == "page":
        d.rounded_rectangle((75, 4, 1005, 595), 45, bg, ink, 9)
        for x in (136, 176, 216):
            d.ellipse((x, 54, x+20, 74), ink)
        d.line((80, 120, 1000, 120), ink, 6)
        if int(elapsed*3) % 2 == 0:
            d.rectangle((158, 196, 167, 274), ink)
        animator.label((555, 268), label, colors["fg"], 76, 740, 2)
    elif kind == "stack":
        count = 1 + int(29*clamp(progress*1.45))
        for j in range(count):
            x, y = 8*j+30, 345-11*j
            d.rounded_rectangle((x, y, x+785, y+238), 40, bg, ink, 5)
        d.ellipse((x+44, y+76, x+130, y+162), ink)
        d.line([(x+64,y+118),(x+82,y+135),(x+111,y+100)], bg, 10)
        animator.label((x+455, y+114), label, ink, 110, 594, 2)
    elif kind == "carousel":
        for j in (-1, 1, 0):
            x = 540 + j*round(260*clamp(progress*3))
            y = 12 + abs(j)*46
            d.rounded_rectangle((x-260, y, x+260, y+520), 38, bg, ink, 9)
            d.rounded_rectangle((x-214, y+50, x+214, y+275), 26, ink)
            for k in range(3):
                d.rounded_rectangle((x-202, y+332+k*45, x+202-50*k, y+349+k*45), 8, ink)
        animator.label((540, 174), label, bg, 75, 394, 2)
    else:
        draw_motif(d, kind, {**colors, "accent": ink}, elapsed, progress, 300)
    return image


def compose(animator, scene, colors):
    motion = scene["motion"]
    height = 870 if motion["layout"] == "full" else 540
    stage = Image.new("RGBA", (960, height))
    time = 100*clamp((animator.t-.15)/scene["duration"])
    layers = motion["layers"]
    for i, layer in enumerate(layers):
        start, end = layer.get("start", i*12), layer.get("end", 100)
        if time < start or (end < 100 and time >= end):
            continue
        p = (time-start)/(end-start)
        elapsed = (time-start)*scene["duration"]/100
        enter = 1-(1-clamp(max(elapsed/.4, p*4)))**3
        alpha = enter * (clamp((1-p)*6) if end < 100 else 1)
        if not alpha:
            continue
        q = p*p*(3-2*p)
        entry = layer["entry"]
        image = tile(animator, layer, colors, elapsed, p)
        single = len(layers) == 1
        x = layer.get("x", 50 if i == len(layers)-1 and i % 2 == 0 else 25+50*(i%2))
        y = layer.get("y", 50 if len(layers) <= 2 else 25+50*(i//2))
        x = (x+(layer.get("toX", x)-x)*q)*9.6
        y = (y+(layer.get("toY", y)-y)*q)*height/100
        scale = 1+(layer.get("scale", 1)-1)*q
        if entry == "pulse":
            scale *= .94+.06*math.cos(elapsed*5)
        elif entry == "pop":
            scale *= .54+.46*enter+.09*math.sin(enter*math.pi)
        elif entry == "rise":
            y += 84*(1-enter)
        elif entry == "slide":
            x -= 170*(1-enter)
        elif entry == "arc":
            y -= 100*math.sin(p*math.pi)
        limit = height if "width" in layer or len(layers) <= 2 else height*.46
        ratio = min(layer.get("width", 86 if single else 44)*9.6*scale/image.width, limit/image.height)
        image = image.resize((max(1, round(image.width*ratio)), max(1, round(image.height*ratio))), Image.Resampling.BILINEAR)
        if layer.get("rotation"):
            image = image.rotate(-layer["rotation"]*q, Image.Resampling.BILINEAR, expand=True)
        if alpha < 1:
            image.putalpha(image.getchannel("A").point(lambda a: round(a*alpha)))
        stage.alpha_composite(image, (round(x-image.width/2), round(y-image.height/2)))
    return stage
