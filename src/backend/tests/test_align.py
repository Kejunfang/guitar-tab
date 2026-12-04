import numpy as np
import pytest

from app.pipeline import align
from app.pipeline.align import (FRAME, align_lyrics, anchor_lines, build_tokens, fill_missed, match, rehear,
                                transcribed_lines, voiced_chunks)
from app.pipeline.lyrics_text import clean_lines, letters


def heard(*words):
    """One transcription segment per call, from (word, start, end) triples."""
    return {"start": words[0][1], "end": words[-1][2], "text": "".join(w[0] for w in words),
            "words": [{"word": w, "start": s, "end": e} for w, s, e in words]}


def voiced(seconds, *spans):
    mask = np.zeros(int(seconds / FRAME), bool)
    for start, end in spans:
        mask[int(start / FRAME) : int(end / FRAME)] = True
    return mask


def perfect_aligner(low, high, text):
    found = letters(text)
    step = (high - low - 0.8) / len(found)
    return [(c, low + 0.4 + i * step, low + 0.4 + (i + 1) * step) for i, c in enumerate(found)]


def no_aligner(*_):
    return []


def test_tokens_split_cjk_by_character_and_latin_by_word():
    text = "「ヒーロー」, don't stop!"
    count = len(letters(text))
    tokens = build_tokens(text, [(i, i + 1) for i in range(count)])
    assert [t.text for t in tokens] == ["「ヒー", "ロー」, ", "don't ", "stop!"]
    assert "".join(t.text for t in tokens) == text
    assert (tokens[2].start, tokens[2].end) == (4, 8)


def test_tokens_keep_small_kana_with_the_character_before():
    tokens = build_tokens("じゃない", [(i, i + 1) for i in range(4)])
    assert [t.text for t in tokens] == ["じゃ", "な", "い"]


def test_match_ignores_isolated_chance_letters():
    assert match(list("abcxyz"), list("abcqqqz")) == {0: 0, 1: 1, 2: 2}


def test_katakana_and_hiragana_match():
    lines = ["ばかにされても"]
    segments = [heard(("バカに", 3.0, 4.0), ("されても", 4.0, 5.0))]
    assert len(anchor_lines(lines, segments)[0]) == 7


def test_a_stray_far_match_does_not_stretch_a_line():
    lines = ["abcdefgh"]
    segments = [heard(("ab", 1.0, 1.2)), heard(("cdefgh", 40.0, 42.0))]
    assert min(t[0] for t in anchor_lines(lines, segments)[0].values()) >= 40.0


def test_lines_follow_the_recording_not_any_database_timeline():
    lines = ["窗外的红气球", "从黄昏那里就飞着"]
    segments = [heard(("窗外的红气球", 43.0, 46.0)), heard(("从黄昏那里就飞着", 47.0, 50.0))]
    result = align_lyrics(lines, segments, voiced(60, (43, 50)), perfect_aligner)
    assert [round(line.start) for line in result] == [43, 47]
    assert not any(line.approximate for line in result)
    assert "".join(t.text for t in result[0].tokens) == lines[0]


def test_unheard_line_is_placed_next_to_its_neighbour_and_marked():
    lines = ["第一句没听清", "第二句听清楚了"]
    segments = [heard(("第二句听清楚了", 60.0, 63.0))]
    result = align_lyrics(lines, segments, voiced(70, (10, 20), (55, 63)), no_aligner)
    assert result[0].approximate and not result[1].approximate
    assert 55 <= result[0].start < result[0].end <= 60.1


def test_collapsed_alignment_falls_back_to_transcription_times():
    lines = ["abcd efgh"]
    segments = [heard(("abcd", 10.0, 12.0), ("efgh", 12.0, 14.0))]

    def collapsed(low, high, text):
        return [("abcdefgh", 11.0, 11.0)]

    result = align_lyrics(lines, segments, voiced(20, (10, 14)), collapsed)
    assert [(t.text, t.start) for t in result[0].tokens] == [("abcd ", 10.0), ("efgh", 12.0)]


def test_times_never_go_backwards():
    lines = ["aaaa bbbb", "cccc dddd", "eeee ffff"]
    segments = [heard(("aaaa", 5, 6), ("bbbb", 6, 7)), heard(("eeee", 9, 10), ("ffff", 10, 11))]
    result = align_lyrics(lines, segments, voiced(20, (5, 11)), no_aligner)
    starts = [t.start for line in result for t in line.tokens]
    assert starts == sorted(starts)


def test_transcription_drops_invented_text_and_splits_at_pauses():
    segments = [
        heard(("ご視聴ありがとうございました", 1.0, 2.0)),
        heard(("silence", 30.0, 31.0)),
        heard(("hello ", 10.0, 10.5), ("there ", 10.5, 11.0), ("friend", 13.0, 13.5)),
    ]
    result = transcribed_lines(segments, voiced(40, (1, 2), (10, 14)))
    assert [line.text for line in result] == ["hello there", "friend"]


def test_clean_lines_removes_timestamps_blanks_and_credits():
    text = "[ti:x]\n[00:00.18]某歌手 - 某歌\n[00:01.52]词：某某\n[00:02.64]曲: 某某\n[00:29.39]窗外的红气球\n[00:30.00]\n♪\n[00:42.99]La Mi Do"
    assert clean_lines(text) == ["窗外的红气球", "La Mi Do"]
    assert clean_lines("I built a boat\nfor you") == ["I built a boat", "for you"]
    assert clean_lines("貝斯：王小明\n鼓：李小華\n窗外的紅氣球\n鼓声响起") == ["窗外的紅氣球", "鼓声响起"]


def test_clean_lines_cuts_a_whole_song_pasted_as_one_line():
    text = " ".join(["窗外的红气球"] * 100)
    result = clean_lines(text)
    assert all(len(letters(line)) <= 40 for line in result)
    assert letters("".join(result)) == letters(text)


def test_clean_lines_cuts_long_lines_at_punctuation_and_spaces():
    assert all(len(line) <= 40 for line in clean_lines("窗外的红气球，" * 30))
    assert all(line.endswith("，") for line in clean_lines("窗外的红气球，" * 30))
    english = clean_lines("I built a boat for you " * 20)
    assert all(len(line) <= 120 for line in english)
    assert " ".join(english).split() == ("I built a boat for you " * 20).split()


def test_clean_lines_cuts_a_long_line_without_any_break():
    result = clean_lines("花" * 130)
    assert [len(line) for line in result] == [40, 40, 40, 10]


def test_clean_lines_keeps_ordinary_lines_whole():
    lines = ["窗外的红气球 从黄昏那里就飞着", "I built a boat for you, sailor just sail right out and follow my light"]
    assert clean_lines("\n".join(lines)) == lines


def test_empty_inputs():
    assert match([], ["a"]) == {}
    assert align.voiced_mask(np.zeros(0, np.float32), 16000).shape == (0,)


def test_words_without_duration_are_not_used_as_anchors():
    segments = [heard(("窗外的红气球", 46.8, 46.8)), heard(("窗外的红气球", 50.0, 53.0))]
    assert min(t[0] for t in anchor_lines(["窗外的红气球"], segments)[0].values()) == 50.0


def test_a_start_in_silence_moves_to_where_the_voice_comes_in():
    segments = [heard(("abcd", 9.6, 11.0), ("efgh", 11.0, 12.0))]
    result = align_lyrics(["abcd efgh"], segments, voiced(20, (10, 12)), no_aligner)
    assert [t.start for t in result[0].tokens] == [10.0, 11.0]
    assert result[0].start == 10.0


def test_traditional_and_simplified_chinese_match():
    segments = [heard(("還要多久我才能在你身邊", 10.0, 14.0))]
    assert len(anchor_lines(["还要多久我才能在你身边"], segments)[0]) == 11


def test_voiced_chunks_cover_singing_and_stay_within_the_window():
    mask = voiced(100, (5, 8), (9, 12), (20, 90))
    chunks = voiced_chunks(mask, 0, 100)
    assert all(b - a <= 29 for a, b in chunks)
    assert chunks[0][0] == pytest.approx(4.7) and chunks[-1][1] == pytest.approx(90.3)


def test_rehear_recovers_a_skipped_verse():
    lines = ["窗外的红气球", "第二段听到了"]
    segments = [heard(("字幕志愿者", 8.0, 9.0)), heard(("第二段听到了", 30.0, 33.0))]
    asked = []

    def listen(low, high, hint):
        asked.append(hint)
        return [heard(("窗外的红气球", 12.0, 15.0))]

    result = rehear(lines, segments, voiced(40, (12, 15), (30, 33)), listen)
    assert asked == ["窗外的红气球"]
    assert all(anchor_lines(lines, result))


@pytest.mark.parametrize("straddling", ["before", "after", "both", "across"])
def test_rehear_keeps_the_neighbouring_lines_that_were_heard(straddling):
    lines = ["上一句歌词", "中间漏掉的这一段歌词比前后两句都要长得多", "下一句台词"]
    first = [("上一句歌词", 5.0, 8.0)]
    last = [("下一句台词", 30.0, 33.0)]
    noise = [("胡言", 12.0, 13.0)]
    segments = {
        "before": [heard(*first, *noise), heard(*last)],
        "after": [heard(*first), heard(*noise, *last)],
        "both": [heard(*first, *noise, *last)],
        "across": [heard(*first, *last)],
    }[straddling]

    result = rehear(lines, segments, voiced(40, (5, 8), (12, 25), (30, 33)),
                    lambda *_: [heard((lines[1], 14.0, 24.0))])
    anchors = anchor_lines(lines, result)
    assert [len(a) for a in anchors] == [len(letters(line)) for line in lines]
    assert "胡言" not in "".join(w["word"] for s in result for w in s["words"])


def test_rehear_ignores_lyrics_recited_over_silence():
    lines = ["窗外的红气球", "第二段听到了"]
    segments = [heard(("第二段听到了", 30.0, 33.0))]
    result = rehear(lines, segments, voiced(40, (12, 15), (30, 33)),
                    lambda *_: [heard(("窗外的红气球", 20.0, 23.0))])
    assert result == segments


def test_fill_missed_listens_again_where_only_invented_text_was_found():
    segments = [heard(("请不吝点赞", 11.0, 12.0))]
    result = fill_missed(segments, voiced(40, (10, 20)), lambda *_: [heard(("真正的歌词", 11.0, 18.0))])
    assert [s["text"] for s in result] == ["真正的歌词"]


@pytest.mark.parametrize("words", [
    (("hello ", 10.0, 11.0), ("world", 11.0, 11.0)),
    (("hello ", 10.0, 10.0), ("world", 10.0, 11.0)),
    (("hello ", 10.0, 10.0), ("world", 10.0, 10.0)),
])
def test_transcribed_words_without_duration_still_get_a_time(words):
    segment = heard(*words)
    segment["end"] = 11.0
    result = transcribed_lines([segment], voiced(20, (10, 12)))
    assert [t.text for t in result[0].tokens] == ["hello ", "world"]


def test_a_word_without_duration_does_not_shift_the_words_after_it():
    segments = [heard(("one ", 10.0, 11.0), ("two ", 11.0, 11.0), ("six", 11.5, 12.0))]
    tokens = transcribed_lines(segments, voiced(20, (10, 12)))[0].tokens
    assert [(t.text, t.start) for t in tokens] == [("one ", 10.0), ("two ", 11.0), ("six", 11.5)]
