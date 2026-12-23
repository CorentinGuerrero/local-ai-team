"""Offline French speech. No downloads or voice cloning during rendering."""
import json
import re
from pathlib import Path

import numpy as np

VOICES = json.loads(Path(__file__).with_name("voices.json").read_text())


class Speaker:
    def __init__(self, assets, work):
        import torch
        import pocket_tts
        import yaml
        from pocket_tts import TTSModel

        torch.set_num_threads(5)
        config = Path(pocket_tts.__file__).parent / "config/french.yaml"
        settings = yaml.safe_load(config.read_text())
        settings["weights_path"] = str(assets / "model.safetensors")
        settings["weights_path_without_voice_cloning"] = None
        settings["flow_lm"]["lookup_table"]["tokenizer_path"] = str(assets / "tokenizer.json")
        local = work / "french.yaml"
        local.write_text(yaml.safe_dump(settings))
        self.model = TTSModel.load_model(config=str(local), temp=0.68)
        self.states = {key: assets / f"{key}.safetensors" for key in VOICES}

    def speak(self, voice, text):
        import torch
        torch.manual_seed(59)
        source = self.states[voice]
        if isinstance(source, Path):
            source = self.states[voice] = self.model.get_state_for_audio_prompt(str(source))
        spoken = re.sub(r"\bLocal AI Team\b", "Local éï aï Tim", text, flags=re.I)
        spoken = re.sub(r"\bPRs?\b", "pé ères", spoken)
        audio = self.model.generate_audio(source, spoken).numpy().reshape(-1)
        peak = np.max(np.abs(audio))
        if not np.isfinite(peak) or peak < 0.001:
            raise ValueError("Invalid audio")
        return audio / peak * 0.83


if __name__ == "__main__":
    import sys
    import tempfile
    from scipy.io.wavfile import write
    assets = Path(sys.argv[1]).resolve()
    with tempfile.TemporaryDirectory() as work:
        speaker = Speaker(assets, Path(work))
        for key in VOICES:
            audio = speaker.speak(key, "Et si on racontait ton projet en vidéo ? Voici un exemple de ma voix.")
            write(assets / f"{key}.wav", speaker.model.sample_rate, (audio * 32767).astype("int16"))
            print(VOICES[key], flush=True)
