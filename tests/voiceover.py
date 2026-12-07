# Adds a spoken voiceover to the capture video.
#
#   pip install kokoro-onnx soundfile
#   python3 tests/voiceover.py
#
# It reads 04_Capture/LeiSingha_A11yFixPath_prototype.srt (written by tests/capture.py),
# speaks each caption with the Kokoro text-to-speech voice, places every line at the start
# of its caption, and mixes the result into the .mp4 next to it. The video picture is not
# re-encoded. Because the voice reads the captions, the captions always match the audio.
#
# The first run downloads the Kokoro model (about 350 MB) into ~/.cache/a11y-fix-path/.
# To change the words, edit CAPTIONS in tests/capture.py, run it, then run this again.

import os, re, sys, subprocess, urllib.request
import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NAME = os.path.join(HERE, "04_Capture", "LeiSingha_A11yFixPath_prototype")
CACHE = os.path.join(os.path.expanduser("~"), ".cache", "a11y-fix-path")
MODEL_URL = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/"
MODEL_FILES = ["kokoro-v1.0.onnx", "voices-v1.0.bin"]

VOICE = "af_heart"   # other voices: am_michael, bm_george, af_bella ...
LEAD = 0.2           # seconds between a caption appearing and the voice starting
MAX_SPEED = 1.15     # a line that would not fit its caption may be read up to 15% faster

# How to say things the voice would otherwise read oddly. Only the audio changes.
SAY = [
    ["A11y", "Ally"],                                   # said "AL-eye"
    ["WCAG", "Wuh-cag"],                                # not "double-u cag"
    ["aria-label=\"Subscribe\"", "aria label equals Subscribe"],
    ["Tier 1", "Tier one"],
    ["Tier 2", "Tier two"],
    ["“", ""], ["”", ""], ["\"", ""],
    ["’", "'"],
]


def read_srt(path):
    cues = []
    with open(path, encoding="utf-8") as f:
        blocks = f.read().strip().split("\n\n")
    for block in blocks:
        lines = block.strip().split("\n")
        times = re.findall(r"(\d+):(\d+):(\d+),(\d+)", lines[1])
        start, end = [int(h) * 3600 + int(m) * 60 + int(s) + int(ms) / 1000.0 for h, m, s, ms in times]
        cues.append([start, end, " ".join(lines[2:])])
    return cues


def spoken(text):
    for old, new in SAY:
        text = text.replace(old, new)
    return text


def trim(samples, sr):
    # Cut the quiet before the first word and after the last, so lines land on time.
    loud = np.where(np.abs(samples) > 0.01)[0]
    if len(loud) == 0:
        return samples
    a = max(0, loud[0] - int(0.03 * sr))
    b = min(len(samples), loud[-1] + int(0.08 * sr))
    return samples[a:b]


def video_seconds(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path],
                         capture_output=True, text=True, check=True).stdout
    return float(out.strip())


def main():
    video = NAME + ".mp4"
    if not os.path.isfile(video) or not os.path.isfile(NAME + ".srt"):
        sys.exit("Run tests/capture.py first.")

    os.makedirs(CACHE, exist_ok=True)
    for f in MODEL_FILES:
        path = os.path.join(CACHE, f)
        if not os.path.isfile(path):
            print("Downloading " + f + " ...")
            urllib.request.urlretrieve(MODEL_URL + f, path + ".part")
            os.rename(path + ".part", path)
    tts = Kokoro(os.path.join(CACHE, MODEL_FILES[0]), os.path.join(CACHE, MODEL_FILES[1]))

    cues = read_srt(NAME + ".srt")
    sr = 24000
    track = np.zeros(int(video_seconds(video) * sr) + sr, dtype=np.float32)
    problems = []
    for start, end, text in cues:
        room = end - start - LEAD - 0.1
        speed = 1.0
        samples, sr = tts.create(spoken(text), voice=VOICE, speed=speed, lang="en-us")
        samples = trim(samples, sr)
        tries = 0
        while len(samples) / float(sr) > room and speed < MAX_SPEED and tries < 4:
            # Speed does not shorten a line exactly in proportion, so try a few times.
            speed = min(MAX_SPEED, speed * (len(samples) / float(sr)) / room * 1.02)
            samples, sr = tts.create(spoken(text), voice=VOICE, speed=speed, lang="en-us")
            samples = trim(samples, sr)
            tries += 1
        length = len(samples) / float(sr)
        status = "ok" if length <= room else "TOO LONG"
        if length > room:
            problems.append(text)
        print("%6.2f s  %4.1f s of %4.1f s  speed %.2f  %-8s %s" % (start, length, room, speed, status, text[:60]))
        at = int((start + LEAD) * sr)
        track[at:at + len(samples)] += samples

    if problems:
        sys.exit("These lines do not fit their captions. Shorten them or hold that beat longer in "
                 "tests/capture.py:\n  " + "\n  ".join(problems))

    wav = NAME + ".voice.wav"
    sf.write(wav, track, sr)
    tmp = NAME + ".tmp.mp4"
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", video, "-i", wav,
                    "-map", "0:v", "-map", "1:a", "-c:v", "copy",
                    "-af", "loudnorm=I=-16:TP=-1.5:LRA=11", "-ar", "48000", "-c:a", "aac", "-b:a", "160k",
                    "-shortest", "-movflags", "+faststart", tmp], check=True)
    os.replace(tmp, video)
    os.remove(wav)
    print("Added the voiceover to " + video)


if __name__ == "__main__":
    main()
