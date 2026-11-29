#!/usr/bin/env python3
"""
ASR intelligibility proxy for the STORMWAKE announcer voice.

Nobody on the team can listen to the synthesised announcer, so this script feeds the 18 cue WAVs
to pocketsphinx (CMU Sphinx; the wheel bundles the en-us acoustic model + CMU dictionary) and
reports what a speech recogniser makes of them:

  free    free-form decoding with the stock en-us 3-gram language model (hard: isolated shouted
          words, no context; even espeak-ng scores poorly, see --engine espeak),
  c18     closed-set decoding with a JSGF grammar of just the 18 cue phrases ("which cue was that?"),
  c82     closed-set decoding against the 18 cues plus ~64 acoustic-neighbour distractors
          ("storm break", "tree", "make a hair" ...), which punishes single wrong phonemes. With
          --rank it also reports the position of the true phrase in the decoder's n-best list.

Every cue is decoded under 3 conditions (margins of 0.15 / 0.2 / 0.3 s and different noise seeds;
a low noise floor is added over the WHOLE cue, because exact digital zeros inside plosive closures
and long silent margins confuse the recogniser's front end and cepstral mean normalisation) and
per-cue hit counts are reported, since one decode of a short utterance is noisy.

This is a PROXY, not a listening test: a recogniser trained on natural speech can accept speech
humans find odd and reject speech humans find fine. Use it to catch gross problems (a wrong vowel,
a missing plosive) and to track relative changes, not as proof of intelligibility.

Setup (venv recommended; never commit WAVs):
    python3 -m venv venv && ./venv/bin/pip install pocketsphinx numpy scipy
Export the cues (dry voice, 48 kHz) and run:
    STORMWAKE_EXPORT_DIR=/tmp/wav npx vitest run tests/audio-announcer.test.ts -t export
    ./venv/bin/python -I dev/audio-asr.py /tmp/wav [--rank] [--label dry] [--json out.json]
    ./venv/bin/python -I dev/audio-asr.py --engine espeak [--rank]    # calibration (needs espeak-ng)

WAV files are <cue>.wav (16-bit PCM, any rate: resampled to 16 kHz with scipy if installed, else
ffmpeg). <cue> is an AnnouncerCue id (listed in CUES below).

The voice AFTER the real broadcast chain (EQ, compressor, saturation, slapback) can be scored too:
dev/audio-announcer-probe.html renders it in Chrome and leaves 16-bit base64 audio per cue in
`window.__pcm`:
    node scripts/smoke.mjs dev/audio-announcer-probe.html --no-webgpu --wait-for "window.__ready === true" \
        --eval "window.__pcm" > pcm.txt
then decode the `cues` map of the JSON after the `EVAL ` marker to <cue>.wav (48 kHz mono) and run this script.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import subprocess
import sys
import tempfile
import wave

import numpy as np

# cue id -> phrase as the grammar / reference sees it
CUES: dict[str, str] = {
    "stormwake": "storm wake",
    "chooseCraft": "choose your craft",
    "outOfMind": "you're out of your mind",
    "three": "three",
    "two": "two",
    "one": "one",
    "go": "go",
    "superStart": "super start",
    "overdrive": "overdrive",
    "checkpoint": "checkpoint",
    "megaAir": "mega air",
    "secretShortcut": "secret shortcut",
    "aegisSmash": "aegis smash",
    "finalLap": "final lap",
    "firstPlace": "first place",
    "photoFinish": "photo finish",
    "newRecord": "new track record",
    "raceOver": "race over",
}

# acoustically close phrases that must NOT win. Homophones of a cue (to/too, won, check point ...)
# are left out on purpose: no recogniser can separate them.
DISTRACTORS: list[str] = [
    "storm break", "swarm wake", "storm shake", "stormy wake",
    "choose your draft", "choose your graft", "choose your cast", "shoes your craft",
    "you're out of mine", "you're out of time", "you're out of line", "you're out of your mind now",
    "tree", "free", "thee", "she",
    "who", "true", "through", "do",
    "run", "gun", "fun", "none",
    "no", "low", "toe", "gold",
    "super smart", "super star", "super cart", "stupid start",
    "over live", "over drove", "over dive",
    "chuck point", "check joint", "chat point",
    "make a hair", "mega ear", "mega hair",
    "secret shortcake", "second shortcut", "secret short",
    "aegis mash", "aegis mass", "aegis smack",
    "final nap", "final lamp", "final clap", "finale lap",
    "first face", "worst place", "first plate", "first piece",
    "photo vanish", "photo fish", "photo finish line",
    "new truck record", "new track recorder", "you track record",
    "face over", "ace over", "race clover",
]

# legitimate pronunciation variants the stock dictionary lacks (reduced "your"/"you're")
EXTRA_PRON = [
    "your(3) Y ER",
    "you're(3) Y ER",
    "aegis(2) IY JH IH S",
]

SR = 16000
# Padding matters: pocketsphinx normalises cepstra by the mean over the WHOLE utterance, so a 0.4 s
# cue with 1 s of silence around it has a mean dominated by noise floor and decodes far worse than
# the same audio with natural-looking margins. Three margins are tried per cue.
PADS = (0.15, 0.2, 0.3)
PAD_SEC = PADS[1]
NOISE_LSB = 3.0  # rms of the padding noise floor, in 16-bit LSB


def load_wav_mono(path: str) -> tuple[int, np.ndarray]:
    with wave.open(path) as w:
        sr, ch, sw = w.getframerate(), w.getnchannels(), w.getsampwidth()
        raw = w.readframes(w.getnframes())
    if sw != 2:
        raise SystemExit(f"{path}: need 16-bit PCM")
    x = np.frombuffer(raw, dtype="<i2").astype(np.float64) / 32768.0
    if ch > 1:
        x = x.reshape(-1, ch).mean(axis=1)
    return sr, x


def to_16k(sr: int, x: np.ndarray) -> np.ndarray:
    if sr == SR:
        return x
    try:
        from scipy import signal  # type: ignore

        g = math.gcd(sr, SR)
        return signal.resample_poly(x, SR // g, sr // g)
    except ImportError:
        pass
    with tempfile.TemporaryDirectory() as td:
        src, dst = os.path.join(td, "in.wav"), os.path.join(td, "out.wav")
        with wave.open(src, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(sr)
            w.writeframes((np.clip(x, -1, 1) * 32767).astype("<i2").tobytes())
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", src, "-ar", str(SR), dst], check=True)
        return load_wav_mono(dst)[1]


def make_pcm(x16: np.ndarray, peak: float, seed: int, pad_sec: float = PAD_SEC) -> bytes:
    """Level, pad, add a low noise floor over the WHOLE utterance (deterministic per seed), 16-bit raw.

    The floor also fills plosive closures: exact digital zeros inside an utterance give the
    recogniser's log-mel front end degenerate frames that natural recordings never contain."""
    rng = np.random.default_rng(seed)
    y = x16 * (peak / (float(np.max(np.abs(x16))) or 1.0))
    pad = np.zeros(int(pad_sec * SR))
    y = np.concatenate([pad, y, pad])
    y = y + rng.normal(0.0, NOISE_LSB / 32768.0, y.shape[0])
    return (np.clip(y, -1, 1) * 32767).astype("<i2").tobytes()


def espeak_wavs(outdir: str) -> None:
    say = {"stormwake": "Stormwake", "aegisSmash": "Ee jis smash"}
    for cue, phrase in CUES.items():
        subprocess.run(["espeak-ng", "-v", "en-us", "-s", "150", "-w", os.path.join(outdir, cue + ".wav"), say.get(cue, phrase)], check=True)


def norm(s: str) -> str:
    return s.replace("'", "").strip()


class Recogniser:
    def __init__(self) -> None:
        from pocketsphinx import Decoder, get_model_path, set_loglevel  # type: ignore

        set_loglevel("FATAL")
        base = os.path.join(get_model_path(), "en-us")
        self.tmp = tempfile.TemporaryDirectory()
        dict_path = os.path.join(self.tmp.name, "stormwake.dict")
        with open(os.path.join(base, "cmudict-en-us.dict"), encoding="utf-8") as f:
            text = f.read()
        with open(dict_path, "w", encoding="utf-8") as f:
            f.write(text.rstrip("\n") + "\n" + "\n".join(EXTRA_PRON) + "\n")
        common = dict(samprate=SR, loglevel="FATAL", dict=dict_path)

        def grammar(name: str, phrases: list[str]):
            d = Decoder(**common)
            d.add_jsgf_string(name, f"#JSGF V1.0;\ngrammar {name};\npublic <cue> = " + " | ".join(phrases) + ";\n")
            d.activate_search(name)
            return d

        self.free_dec = Decoder(**common)
        self.c18 = grammar("c18", list(CUES.values()))
        self.phrases82 = list(CUES.values()) + DISTRACTORS
        self.c82 = grammar("c82", self.phrases82)

    @staticmethod
    def _run(dec, pcm: bytes):
        dec.start_utt()
        dec.process_raw(pcm, False, True)
        dec.end_utt()
        return dec.hyp()

    def free(self, pcm: bytes) -> str:
        h = self._run(self.free_dec, pcm)
        return h.hypstr if h else ""

    def closed(self, dec, pcm: bytes) -> str:
        h = self._run(dec, pcm)
        return h.hypstr if h else ""

    def nbest_rank(self, pcm: bytes, truth: str, limit: int = 400) -> tuple[int, float, str]:
        """Position (1-based) of `truth` among the distinct n-best hypotheses of the c82 grammar,
        the score margin to the best other phrase, and that best other phrase."""
        self._run(self.c82, pcm)
        seen: list[tuple[str, float]] = []
        names: set[str] = set()
        for i, nb in enumerate(self.c82.nbest()):
            if i >= limit:
                break
            if nb is None or nb.hypstr in names or not nb.hypstr:
                continue
            names.add(nb.hypstr)
            seen.append((nb.hypstr, nb.best_score))
        pos = next((i for i, (h, _) in enumerate(seen) if norm(h) == norm(truth)), None)
        if pos is None:
            return 999, -1.0, seen[0][0] if seen else ""
        others = [(h, sc) for i, (h, sc) in enumerate(seen) if i != pos]
        best_other = others[0] if others else ("", 0.0)
        return pos + 1, seen[pos][1] - best_other[1], best_other[0]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("wavdir", nargs="?", help="directory with <cue>.wav files")
    ap.add_argument("--engine", choices=["wavs", "espeak"], default="wavs")
    ap.add_argument("--rank", action="store_true", help="also n-best rank of the true phrase in the c82 grammar")
    ap.add_argument("--conditions", type=int, default=3, help="conditions per cue (cycles through the PADS margins)")
    ap.add_argument("--peak", type=float, default=0.5, help="peak level of the 16 kHz audio fed to the recogniser")
    ap.add_argument("--pad", type=float, default=0.0, help="use this single margin (seconds) instead of cycling PADS")
    ap.add_argument("--label", default="")
    ap.add_argument("--json", help="write per-cue results here")
    args = ap.parse_args()

    tmp = None
    wavdir = args.wavdir
    if args.engine == "espeak":
        tmp = tempfile.TemporaryDirectory()
        wavdir = tmp.name
        espeak_wavs(wavdir)
    if not wavdir:
        ap.error("wavdir required")

    rec = Recogniser()
    N = args.conditions
    rows = []
    for cue, phrase in CUES.items():
        path = os.path.join(wavdir, cue + ".wav")
        if not os.path.exists(path):
            print(f"missing {path}", file=sys.stderr)
            continue
        sr, x = load_wav_mono(path)
        x16 = to_16k(sr, x)
        hits = {"free": 0, "c18": 0, "c82": 0}
        heard = {"free": [], "c18": [], "c82": []}
        ranks, margins = [], []
        for seed in range(N):
            pcm = make_pcm(x16, args.peak, seed + 1, args.pad or PADS[seed % len(PADS)])
            f, c1, c2 = rec.free(pcm), rec.closed(rec.c18, pcm), rec.closed(rec.c82, pcm)
            for k, v in (("free", f), ("c18", c1), ("c82", c2)):
                hits[k] += norm(v) == norm(phrase)
                heard[k].append(v)
            if args.rank:
                r, m, _ = rec.nbest_rank(pcm, phrase)
                ranks.append(r)
                margins.append(m)
        row = {"cue": cue, "ref": phrase, "hits": hits, "heard": heard, "n": N}
        if args.rank:
            row["ranks"] = ranks
            row["margins"] = [round(m, 4) for m in margins]
        rows.append(row)

    print(f"== ASR proxy {('[' + args.label + '] ') if args.label else ''}engine={args.engine}  conditions/cue={N}  c82 candidates={len(rec.phrases82)}")
    head = f"{'cue':<15}{'reference':<25}{'free':<5} {'c18':<5} {'c82':<5}  most common c82 / c18 / free hypothesis"
    if args.rank:
        head += "   [n-best rank]"
    print(head)

    def mode(xs: list[str]) -> str:
        return max(set(xs), key=xs.count) if xs else ""

    for r in rows:
        h = r["hits"]
        line = f"{r['cue']:<15}{r['ref']:<25}{h['free']}/{N}  {h['c18']}/{N}  {h['c82']}/{N}   "
        line += f"{mode(r['heard']['c82'])!r} / {mode(r['heard']['c18'])!r} / {mode(r['heard']['free'])!r}"
        if args.rank:
            line += "   " + ",".join(str(k) for k in r["ranks"])
        print(line)
    tot = len(rows) * N
    s = {k: sum(r["hits"][k] for r in rows) for k in ("free", "c18", "c82")}
    full = {k: sum(1 for r in rows if r["hits"][k] == N) for k in s}
    print(f"decodes correct: free {s['free']}/{tot}  c18 {s['c18']}/{tot}  c82 {s['c82']}/{tot}")
    print(f"cues correct in every condition: free {full['free']}/{len(rows)}  c18 {full['c18']}/{len(rows)}  c82 {full['c82']}/{len(rows)}")
    if args.rank:
        allr = [k for r in rows for k in r["ranks"]]
        print(f"n-best rank of true phrase: top-1 {sum(k == 1 for k in allr)}/{len(allr)}  top-3 {sum(k <= 3 for k in allr)}/{len(allr)}  (rank 999 = not in n-best)")
    if args.json:
        with open(args.json, "w", encoding="utf-8") as f:
            json.dump(rows, f, indent=1)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
