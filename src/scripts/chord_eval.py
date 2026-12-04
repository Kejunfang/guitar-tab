"""Score chord recognition against a hand-checked answer.

    python3 src/scripts/chord_eval.py data/truth/晴天.json data/songs/<id>/analysis.json

If an edits.json sits next to the analysis file it is scored instead. Both files hold {"chords": [{start, end, label}]}. Time is compared in 0.1 s steps; "N" (no chord)
counts like any other label. Prints the share of time that agrees on the exact label, on the
root plus major/minor, and on the root alone.
"""
import json
import sys
from pathlib import Path

STEP = 0.1


def at(chords, t):
    for c in chords:
        if c["start"] <= t < c["end"]:
            return c["label"]
    return "N"


PITCH = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}


def pitch_class(root):
    """C# and Db both give 1."""
    pc = PITCH[root[0]]
    for ch in root[1:]:
        pc += 1 if ch == "#" else -1 if ch == "b" else 0
    return pc % 12


def parts(label):
    """(root pitch class, kind) with kind one of maj / min / dim / aug / sus; N is ("N", "")."""
    if label == "N":
        return ("N", "")
    main = label.split("/")[0]
    root, _, quality = main.partition(":")
    if quality.startswith(("hdim", "dim")):
        kind = "dim"
    elif quality.startswith("min"):
        kind = "min"
    elif quality.startswith("aug"):
        kind = "aug"
    elif quality.startswith("sus"):
        kind = "sus"
    else:
        kind = "maj"
    return (pitch_class(root), kind)


def canon(label):
    """Label with the root spelled as a pitch class, so C#:min equals Db:min."""
    if label == "N":
        return label
    main, slash, bass = label.partition("/")
    root, colon, quality = main.partition(":")
    return f"{pitch_class(root)}{colon}{quality}{slash}{bass}"


def score(truth, guess):
    end = max(c["end"] for c in truth)
    steps = int(end / STEP)
    if steps == 0:
        sys.exit("标准答案太短，没法打分")
    exact = majmin = root = 0
    wrong = {}
    for i in range(steps):
        t, g = at(truth, i * STEP), at(guess, i * STEP)
        (tr, tk), (gr, gk) = parts(t), parts(g)
        exact += canon(t) == canon(g)
        majmin += (tr, tk) == (gr, gk)
        root += tr == gr
        if (tr, tk) != (gr, gk):
            wrong[(t, g)] = wrong.get((t, g), 0) + STEP
    return exact / steps, majmin / steps, root / steps, wrong


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("用法：chord_eval.py <标准答案.json> <analysis.json>")
    truth = json.load(open(sys.argv[1]))["chords"]
    if not truth:
        sys.exit("标准答案里没有和弦")
    guess_path = Path(sys.argv[2])
    edits = guess_path.with_name("edits.json")
    if edits.exists():  # 手动改过的和弦优先，和界面里看到的一致
        guess_path = edits
    print(f"评分对象：{guess_path}")
    guess = json.load(open(guess_path))["chords"]
    exact, majmin, root, wrong = score(truth, guess)
    print(f"完全一致 {exact:.1%}   根音+大小调 {majmin:.1%}   只看根音 {root:.1%}")
    for (t, g), secs in sorted(wrong.items(), key=lambda kv: -kv[1])[:10]:
        print(f"  标准 {t:10} 识别成 {g:10} {secs:.1f}s")
