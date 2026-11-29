#!/usr/bin/env python3
"""
ASR intelligibility proxy for the STORMWAKE announcer voice.

Nobody on the team can listen to the synthesised announcer, so this script feeds the 18 cue WAVs
to pocketsphinx (CMU Sphinx, bundles the en-us acoustic model + CMU dictionary) and reports what a
speech recogniser makes of them:

  (a) free-form decoding with the stock en-us 3-gram language model,
  (b) closed-set decoding with a JSGF grammar holding the 18 cue phrases plus acoustic-neighbour
      distractors (a confusion matrix over that set), and
  (c) forced-phrase scoring ("rank mode"): the audio is scored against every candidate phrase on its
      own and the true phrase's rank / margin is reported (less binary than top-1).

This is a PROXY, not a listening test: a recogniser trained on natural speech can pass speech
humans find odd, and fail speech humans find fine. Use it to catch gross problems (a wrong vowel, a
missing plosive) and to track relative improvements, not as proof of intelligibility.

Setup (venv recommended, never commit WAVs):
    python3 -m venv venv && ./venv/bin/pip install pocketsphinx numpy scipy
Export the cues first (dry voice at 48 kHz):
    STORMWAKE_EXPORT_DIR=/tmp/wav npx vitest run tests/audio-announcer.test.ts -t "export"
Run:
    ./venv/bin/python -I dev/audio-asr.py /tmp/wav [--rank] [--label dry] [--json out.json]
    ./venv/bin/python -I dev/audio-asr.py --engine espeak [--rank]     # calibration reference (needs espeak-ng)

WAV files must be named <cue>.wav with <cue> being the AnnouncerCue ids below. Any sample rate is
accepted (resampled to 16 kHz with scipy if installed, else ffmpeg).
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

# legitimate alternative pronunciations that the stock dictionary lacks (reduced "your", aegis with schwa-i)
EXTRA_PRON = [
    "your(3) Y ER",
    "you're(3) Y ER",
    "aegis(2) IY JH IH S",
]

PAD_SEC = 0.35
SR = 16000


def load_wav_mono(path: str) -> tuple[int, np.ndarray]:
    with wave.open(path) as w:
        sr = w.getframerate()
        ch = w.getnchannels()
        sw = w.getsampwidth()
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
        src = os.path.join(td, "in.wav")
        dst = os.path.join(td, "out.wav")
        with wave.open(src, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(sr)
            w.writeframes((np.clip(x, -1, 1) * 32767).astype("<i2").tobytes())
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", src, "-ar", str(SR), dst], check=True)
        _, y = load_wav_mono(dst)
        return y


def to_pcm(x16: np.ndarray, gain_to_peak: float | None = None) -> bytes:
    y = x16
    if gain_to_peak:
        p = float(np.max(np.abs(y))) or 1.0
        y = y * (gain_to_peak / p)
    pad = np.zeros(int(PAD_SEC * SR))
    y = np.concatenate([pad, y, pad])
    return (np.clip(y, -1, 1) * 32767).astype("<i2").tobytes()


def espeak_wavs(outdir: str) -> None:
    for cue, phrase in CUES.items():
        text = {"stormwake": "Stormwake", "aegisSmash": "Ee jis smash", "outOfMind": "You're out of your mind",
                "overdrive": "Overdrive", "checkpoint": "Checkpoint"}.get(cue, phrase)
        subprocess.run(["espeak-ng", "-v", "en-us", "-s", "150", "-w", os.path.join(outdir, cue + ".wav"), text], check=True)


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
        self.free = Decoder(**common)
        # wide beams so single-phrase forced scoring does not prune the true path away
        self.forced = Decoder(beam=1e-120, wbeam=1e-100, pbeam=1e-120, **common)
        self._rank_names: dict[str, str] = {}
        phrases = list(CUES.values()) + DISTRACTORS
        jsgf = "#JSGF V1.0;\ngrammar cues;\npublic <cue> = " + " | ".join(phrases) + ";\n"
        self.grammar = Decoder(**common)
        self.grammar.add_jsgf_string("cues", jsgf)
        self.grammar.activate_search("cues")
        self.phrases = phrases

    @staticmethod
    def _run(dec, pcm: bytes):
        dec.start_utt()
        dec.process_raw(pcm, False, True)
        dec.end_utt()
        return dec.hyp()

    def free_form(self, pcm: bytes) -> str:
        h = self._run(self.free, pcm)
        return h.hypstr if h else ""

    def closed_set(self, pcm: bytes) -> str:
        h = self._run(self.grammar, pcm)
        return h.hypstr if h else ""

    def rank(self, pcm: bytes) -> list[tuple[str, float]]:
        out: list[tuple[str, float]] = []
        for i, ph in enumerate(self.phrases):
            name = self._rank_names.get(ph)
            if name is None:
                name = f"p{i}"
                self.forced.add_jsgf_string(name, f"#JSGF V1.0;\ngrammar {name};\npublic <p> = {ph};\n")
                self._rank_names[ph] = name
            self.forced.activate_search(name)
            h = self._run(self.forced, pcm)
            out.append((ph, h.best_score if h else -1.0))
        out.sort(key=lambda kv: kv[1], reverse=True)
        return out


def word_hit_rate(ref: str, hyp: str) -> float:
    r = ref.replace("'", "").split()
    h = set(hyp.replace("'", "").split())
    return sum(1 for w in r if w in h) / max(1, len(r))


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("wavdir", nargs="?", help="directory with <cue>.wav files")
    ap.add_argument("--engine", choices=["wavs", "espeak"], default="wavs")
    ap.add_argument("--rank", action="store_true", help="forced-phrase ranking against every candidate (slower)")
    ap.add_argument("--label", default="", help="label printed in the header")
    ap.add_argument("--json", help="write results to this file")
    ap.add_argument("--normalise", type=float, default=0.0, help="re-normalise 16 kHz audio to this peak (0 = off)")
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
    rows = []
    for cue, phrase in CUES.items():
        path = os.path.join(wavdir, cue + ".wav")
        if not os.path.exists(path):
            print(f"missing {path}", file=sys.stderr)
            continue
        sr, x = load_wav_mono(path)
        pcm = to_pcm(to_16k(sr, x), args.normalise or None)
        free = rec.free_form(pcm)
        closed = rec.closed_set(pcm)
        row = {
            "cue": cue, "ref": phrase, "free": free, "closed": closed,
            "free_ok": free.replace("'", "") == phrase.replace("'", ""),
            "free_words": word_hit_rate(phrase, free),
            "closed_ok": closed.replace("'", "") == phrase.replace("'", ""),
        }
        if args.rank:
            ranked = rec.rank(pcm)
            names = [p for p, _ in ranked]
            pos = names.index(phrase)
            row["rank"] = pos + 1
            row["top"] = ranked[0][0]
            row["margin"] = round(ranked[pos][1] - (ranked[1][1] if pos == 0 else ranked[0][1]), 4)
        rows.append(row)

    hdr = f"== ASR proxy {('[' + args.label + '] ') if args.label else ''}engine={args.engine} candidates={len(rec.phrases)} (18 cues + {len(DISTRACTORS)} distractors)"
    print(hdr)
    w = max(len(r["ref"]) for r in rows) + 1
    print(f"{'cue':<15}{'reference':<{w}}{'free-form hypothesis':<34}{'closed-set':<26}" + ("rank  margin" if args.rank else ""))
    for r in rows:
        mark_f = "ok " if r["free_ok"] else ("~  " if r["free_words"] >= 0.5 else "-  ")
        line = f"{r['cue']:<15}{r['ref']:<{w}}{mark_f}{r['free'][:30]:<31}{('OK ' if r['closed_ok'] else 'X  ') + r['closed'][:22]:<26}"
        if args.rank:
            line += f"{r['rank']:>3}   {r['margin']:+.3f}" + ("" if r["rank"] == 1 else f"  top={r['top']}")
        print(line)
    n = len(rows)
    free_ok = sum(r["free_ok"] for r in rows)
    closed_ok = sum(r["closed_ok"] for r in rows)
    print(f"free-form exact: {free_ok}/{n}   mean word hit-rate: {np.mean([r['free_words'] for r in rows]):.2f}")
    print(f"closed-set top-1: {closed_ok}/{n}")
    if args.rank:
        r1 = sum(r["rank"] == 1 for r in rows)
        r3 = sum(r["rank"] <= 3 for r in rows)
        print(f"forced-phrase rank 1: {r1}/{n}   within top-3: {r3}/{n}   mean rank: {np.mean([r['rank'] for r in rows]):.1f} of {len(rec.phrases)}")
    wrong = [(r["cue"], r["closed"]) for r in rows if not r["closed_ok"]]
    if wrong:
        print("closed-set confusions (true -> heard): " + "; ".join(f"{c} -> '{h}'" for c, h in wrong))
    if args.json:
        with open(args.json, "w", encoding="utf-8") as f:
            json.dump(rows, f, indent=1)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
