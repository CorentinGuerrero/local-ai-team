"""Render a bounded storyboard. All text is drawn as pixels, never passed to a shell."""
import base64
import functools
import io
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import wave

import numpy as np
from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, str(Path(__file__).resolve().parent))
from motion import compose
from speech import Speaker
from motifs import draw_motif

WIDTH, HEIGHT, FPS, RATE = 1080, 1350, 30, 24000
STEP = RATE // FPS
INK = "#191B34"


def clamp(x):
    return min(1, max(0, x))


def ease(x):
    return 1 - (1 - clamp(x)) ** 4


def progress(percent):
    print(percent, flush=True)


def cues(phrase):
    """Split at word boundaries, distributing reading time by spoken length."""
    parts, part = [], ""
    for word in phrase.split():
        if part and len(part) + len(word) > 61:
            parts.append(part)
            part = ""
        part = (part + " " + word).strip()
    parts.append(part)
    if len(parts) > 1 and len(parts[-1]) < 14:
        words = (parts[-2] + " " + parts[-1]).split()
        mid = max(1, len(words) // 2)
        parts[-2:] = [" ".join(words[:mid]), " ".join(words[mid:])]
    return [s for s in parts if s]


def timestamp(seconds):
    ms = round(seconds * 1000)
    return f"{ms//3600000:02}:{ms//60000%60:02}:{ms//1000%60:02},{ms%1000:03}"


def narration(options, assets, work):
    voice = options["voice"]
    speaker = Speaker(assets, work) if voice != "none" else None
    samples, subtitles, start = [], [], 0
    scenes = options["scenes"]
    for i, scene in enumerate(scenes):
        text = scene["text"]
        if speaker:
            speech = speaker.speak(voice, text)
            assert speaker.model.sample_rate == RATE
        else:
            speech = np.zeros(round(RATE * max(2.6, len(text) / 15)))
        duration = len(speech) / RATE
        frames = math.ceil((duration + 0.32 + (0.85 if i == len(scenes)-1 else 0)) * FPS)
        if start + frames > 150 * FPS:
            raise ValueError("Duration limit")
        samples.append(np.pad(speech, (3600, frames * STEP - len(speech) - 3600)))
        scene["duration"] = duration
        scene["frames"] = frames
        parts = cues(text)
        total = sum(len(part) for part in parts)
        elapsed = 0
        scene["cues"] = []
        for part in parts:
            begin = duration * elapsed / total + 0.15
            elapsed += len(part)
            end = duration * elapsed / total + 0.15
            scene["cues"].append((begin, part))
            interval = timestamp(start/FPS + begin) + " --> " + timestamp(start/FPS + end)
            subtitles.append(f"{len(subtitles)+1}\n{interval}\n{part}")
        start += frames
        progress(5 + round(29 * (i+1) / len(scenes)))
    Path("captions.srt").write_text("\n\n".join(subtitles) + "\n", encoding="utf-8")
    return np.concatenate(samples)


def soundtrack(samples, options):
    total = len(samples)
    music = np.zeros(total)

    def tone(at, key, length, gain, bass=False):
        offset = round(at * RATE)
        count = min(round(length * RATE), total - offset)
        if count <= 0:
            return
        t = np.arange(count) / RATE
        phase = 2 * math.pi * 440 * 2 ** ((key - 69) / 12) * t
        envelope = np.minimum(1, t / .013) * np.exp(-t * (3 if bass else 5))
        envelope *= np.minimum(1, (length-t) / .09)
        music[offset:offset+count] += gain * envelope * (np.sin(phase) + .18 * np.sin(2*phase))

    if options["music"]:
        beat = 60/106
        chords = [(38, [54,57,61,64]), (45, [52,57,61,64]), (40, [55,59,62,66]), (43, [54,59,62,69])]
        for j in range(math.ceil(total/RATE/beat/4)):
            root, chord = chords[j % 4]
            for k in (0, 1.5, 3):
                tone((j*4+k)*beat, root, .65, .041, True)
            for k, x in enumerate((0, .75, 2.5, 3.25)):
                tone((j*4+x)*beat, chord[(j+k)%4]+12, .73, .024)
        pos = 0
        for scene in options["scenes"]:
            tone(pos+.08, 78, .45, .029)
            tone(pos+.17, 81, .48, .021)
            pos += scene["frames"] / FPS
        music *= np.minimum(1, np.arange(total)[::-1] / RATE)
    mixed = samples + music * (1.8 if options["voice"] == "none" else .76)
    with wave.open("audio.wav", "wb") as out:
        out.setparams((1, 2, RATE, 0, "NONE", "NONE"))
        out.writeframes((mixed.clip(-1, 1) * 32767).astype("<i2").tobytes())


class Animator:
    def __init__(self, options, assets):
        self.options = options
        self.font_path = assets / "manrope.ttf"
        self.logo = None
        if options.get("logo"):
            image = Image.open(io.BytesIO(base64.b64decode(options["logo"])), formats=["PNG", "JPEG"])
            if image.width * image.height <= 4000000:
                image.thumbnail((154, 68))
                self.logo = image.convert("RGBA")

    @functools.lru_cache(maxsize=96)
    def font(self, size, weight=800):
        font = ImageFont.truetype(self.font_path, size)
        font.set_variation_by_axes([weight])
        return font

    @functools.lru_cache(maxsize=128)
    def fit(self, text, size, width, max_lines):
        # Split long tokens too (repository names and paths).
        for px in range(size, 15, -3):
            font = self.font(px)
            lines = [""]
            for word in text.split():
                current = (lines[-1] + " " + word).strip()
                if font.getlength(current) <= width:
                    lines[-1] = current
                    continue
                if lines[-1]:
                    lines.append("")
                for char in word:
                    if font.getlength(lines[-1] + char) > width:
                        lines.append("")
                    lines[-1] += char
            if len(lines) <= max_lines and (px < 19 or len(lines) == 1 or lines[-1] not in ("?", "!", ":", "»")):
                return lines, px
        raise ValueError("Text does not fit")

    def label(self, pos, text, color, size=40, width=900, lines=1):
        strings, px = self.fit(text, size, width, lines)
        for k, string in enumerate(strings):
            y = pos[1] + (k-(len(strings)-1)/2) * px * 1.17
            self.draw.text((pos[0], y), string, fill=color, font=self.font(px), anchor="mm")

    def robot(self, x, y, size, color, phase=0):
        y += math.sin(3*self.t + phase) * size * .04
        def block(a, b, w, h, r, fill):
            self.draw.rounded_rectangle((x+a*size, y+b*size, x+(a+w)*size, y+(b+h)*size), r*size, fill)
        block(-.03, -.49, .06, .26, .03, color)
        block(-.08, -.57, .16, .16, .08, color)
        for off in (-.32,.14):
            block(off,.29,.18,.17,.04,color)
        block(-.51,-.33,1.02,.72,.22,INK)
        block(-.5,-.32,1,.68,.21,color)
        block(-.39,-.15,.78,.38,.13,INK)
        blink = 1-.86*max(0,1-abs((self.t+phase)%3.1-1.6)*11)
        for off in (-.2,.1):
            block(off+.04*math.sin(2*self.t+phase),.04-.08*blink,.10,.16*blink,.05,color)

    def frame(self, i, n):
        scenes = self.options["scenes"]
        scene = scenes[i]
        self.t = n/FPS
        p = n/scene["frames"]
        palette = self.options["palette"]
        kind = scene["kind"]
        theme = self.options.get("theme", "abstract")
        agents = theme == "agents"
        colors = palette[("deep", "paper", "accent", "paper")[i % 4]]
        bg, fg, pop = colors["bg"], colors["fg"], colors["accent"]
        im = Image.new("RGB", (WIDTH, HEIGHT), bg)
        d = self.draw = ImageDraw.Draw(im)
        if theme in ("trace", "data", "dev"):
            for x in range(0, WIDTH, 84):
                d.line((x,0,x,HEIGHT), colors["panel"], 2)
            for y in range(0, HEIGHT, 84):
                d.line((0,y,WIDTH,y), colors["panel"], 2)
        elif agents:
            for x in range(18, WIDTH, 36):
                for y in range(18, HEIGHT, 36):
                    d.ellipse((x,y,x+2,y+2), colors["line"])
        elif theme in ("sport", "nature", "shop"):
            for r in range(240, 560, 69):
                d.ellipse((1130-r,1030-r,1130+r,1030+r),outline=colors["panel"],width=7)
        if self.logo:
            im.paste(self.logo, (68, 84-self.logo.height//2), self.logo)
        elif agents:
            self.robot(111, 84, 68, palette["deep"]["bright"])
        else:
            initials = "".join(w[0] for w in self.options["project"].split() if w[0].isalnum())[:2].upper()
            d.rounded_rectangle((70,46,146,122),22,pop)
            self.label((108,83),initials,bg,33,60)
        name = self.options["project"]
        self.label((527,82), name[:28].rstrip() + "…" if len(name) > 29 else name, fg, 41, 570)
        self.label((927,82), f"{i+1:02} / {len(scenes):02}", colors["muted"], 32, 170)
        drift = round(95*(1-ease(self.t/.52)))
        stage = None
        if scene.get("motion"):
            try:
                stage = compose(self, scene, colors)
            except (KeyError, ValueError, TypeError, ArithmeticError, IndexError):
                scene.pop("motion")
            finally:
                self.draw = d
        if stage is None or scene["motion"]["layout"] == "title":
            self.label((540,322+drift), scene["title"], fg, 88, 940, 3)
        center = 760 + round(200*(1-ease(self.t/.58)))
        accent = palette["deep"]["bright"]
        if stage is not None:
            im.paste(stage, (60, 1030-stage.height), stage)
        elif kind == "number":
            size = max(20, round(246*ease(self.t/.68)))
            self.label((540,center), scene["value"], pop, size, 894)
        elif kind == "page":
            top = center - 215
            d.rounded_rectangle((325,top+14,779,top+468),38,colors["line"])
            d.rounded_rectangle((313,top,767,top+454),38,colors["panel"],outline=fg,width=5)
            for j, width in enumerate([219,338,303,337,214]):
                length = round(width*ease((self.t-.35-.33*j)/.55))
                y = top + 64 + 70*j
                if length:
                    d.rounded_rectangle((370,y,370+length,y+20),10,pop if j == 0 else colors["muted"])
                if length < width and self.t > .35+.33*j:
                    d.line((377+length,y-12,377+length,y+32),pop,6)
            if agents:
                self.robot(765,center+135,175,accent)
        elif kind == "voice":
            for j in range(35):
                x = 132 + 24*j
                amplitude = math.sin(math.pi*j/34)**.6
                beat = .5+.5*math.sin(9*self.t-.68*j)*math.cos(.23*j-3*self.t)
                h = 12 + amplitude*beat*192*ease(self.t/.65)
                d.rounded_rectangle((x-8,center-h,x+8,center+h),8,pop if j/35 < p else colors["muted"])
        elif kind == "chat":
            d.rounded_rectangle((208,center-153,948,center+62),54,colors["line"])
            d.polygon([(269,center+52),(252,center+114),(360,center+50)], colors["line"])
            for j in range(3):
                x = 444+136*j
                y = center-52+28*math.sin(self.t*5-j)
                d.ellipse((x-30,y-30,x+30,y+30),fg)
            if agents:
                self.robot(163,center+88,162,accent)
            else:
                d.rounded_rectangle((535,center+88,849,center+165),34,pop)
                d.polygon([(746,center+159),(835,center+190),(810,center+134)],pop)
        elif kind == "steps":
            for j in range(3):
                y = center-137+136*j
                x = 170+round(110*(1-ease((self.t-.22*j)/.55)))
                d.rounded_rectangle((x,y-54,x+728,y+54),22,colors["line"])
                d.rounded_rectangle((x+120,y-9,x+120+[510,330,440][j],y+9),9,colors["muted"])
                if p > .12+.21*j:
                    d.line([(x+35,y),(x+54,y+17),(x+83,y-18)],fg,width=10,joint="curve")
        elif kind == "team":
            for j, color in enumerate([accent,"#ff7547","#baa7ff"]):
                self.robot(540+(j-1)*274*ease(self.t/.85),center+35*abs(j-1),[196,277,196][j],color,j)
        elif kind == "robot":
            for j in range(8):
                angle = j*math.pi/4 + .25*self.t
                x, y = 540+370*math.cos(angle), center+206*math.sin(angle)
                r = 9+5*math.sin(self.t*3+j)
                d.ellipse((x-r,y-r,x+r,y+r),pop)
            self.robot(540,center,329,accent)
        else:
            draw_motif(d, kind, colors, self.t, p, center)
        part = next((txt for start, txt in reversed(scene["cues"]) if self.t >= start), scene["cues"][0][1])
        # A short source line already appears in full in the headline.
        if scene["title"] != scene["text"] or scene.get("motion", {}).get("layout") == "full":
            self.label((540,1132),part,fg,50,916,3)
        d.rounded_rectangle((78,1270,1002,1282),6,colors["line"])
        d.rounded_rectangle((78,1270,78+924*(i+p)/len(scenes),1282),6,pop)
        transition = scene.get("motion", {}).get("transition", "wipe")
        if i and n < 8 and transition in ("fade", "slide"):
            previous = getattr(self, "previous", Image.new("RGB", im.size, bg))
            if transition == "fade":
                im = Image.blend(previous, im, ease(n/8))
            else:
                x = round(WIDTH*ease(n/8))
                frame = previous.copy()
                frame.paste(previous, (-x, 0))
                frame.paste(im, (WIDTH-x, 0))
                im = frame
        elif i and n < 8 and transition == "wipe":
            x = round(1350*ease(n/8))
            d.polygon([(x,0),(WIDTH,0),(WIDTH,HEIGHT),(x-270,HEIGHT)],palette["accent"]["bg"])
        if n == scene["frames"]-1:
            self.previous = im
        return im


def render(options, assets, work):
    progress(2)
    soundtrack(narration(options, assets, work), options)
    animator = Animator(options, assets)
    args = ["ffmpeg", "-v", "error", "-nostdin", "-f", "rawvideo", "-pix_fmt", "rgb24",
            "-s", f"{WIDTH}x{HEIGHT}", "-r", str(FPS), "-i", "-", "-i", "audio.wav",
            "-c:v", "libx264", "-threads", "4", "-preset", "veryfast", "-crf", "17", "-pix_fmt", "yuv420p",
            "-af", "highpass=f=75,loudnorm=I=-16:LRA=8:TP=-1.5", "-ar", "48000", "-c:a", "aac",
            "-b:a", "160k", "-movflags", "+faststart", "movie.mp4"]
    total = sum(scene["frames"] for scene in options["scenes"])
    done = 0
    with subprocess.Popen(args, stdin=subprocess.PIPE) as encoder:
        for i, scene in enumerate(options["scenes"]):
            for n in range(scene["frames"]):
                encoder.stdin.write(animator.frame(i, n).tobytes())
                done += 1
                if done % FPS == 0:
                    progress(35 + round(done/total*63))
            for layer in scene.get("motion", {}).get("layers", []):
                layer.pop("_tile", None)
    if encoder.returncode:
        raise RuntimeError("Encoding failed")
    Path("audio.wav").unlink()


if __name__ == "__main__":
    os.umask(0o077)
    with tempfile.TemporaryDirectory(dir=".") as scratch:
        render(json.load(sys.stdin), Path(sys.argv[1]).resolve(), Path(scratch))
