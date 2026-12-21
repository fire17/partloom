"""Offline, multilingual transcript for the local video worker. Input is decoded PCM only."""
import json
import sys

import numpy as np
from faster_whisper import WhisperModel

model = WhisperModel(sys.argv[1], device="cpu", compute_type="int8", cpu_threads=2,
                     num_workers=1, local_files_only=True)
samples = np.fromfile("voice.s16", dtype="<i2").astype(np.float32) / 32768.0
segments, info = model.transcribe(samples, beam_size=3, vad_filter=True,
                                  vad_parameters={"min_silence_duration_ms": 500},
                                  condition_on_previous_text=False)
items = []
for s in segments:
    text = s.text.strip()
    if text and s.no_speech_prob < 0.85 and s.avg_logprob > -1.4:
        items.append([round(s.start, 2), round(s.end, 2), text[:800]])
print(json.dumps({"language": info.language, "segments": items}, ensure_ascii=False))
