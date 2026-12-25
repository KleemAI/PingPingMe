"""Indian task speech. Detect scripts independently so mixed titles keep all their words."""
from collections import Counter
from functools import lru_cache
import re
import unicodedata
from typing import NamedTuple

import numpy as np
from kittenml.kittentts2_tiny.frontend import _wrap, phonemize_v1, phonemize_v2
from kittenml.kittentts2_tiny.model import GAP_S

from roman_titles import latin_title

# Defaults first. A preference only disambiguates compatible scripts.
SCRIPTS = {
    "deva": (r"\u0900-\u0963\u0970-\u097f", "hi mr ne kok mai doi brx sa ks sd sat"),
    "beng": (r"\u0980-\u09ff", "bn as mni sat"),
    "arab": (r"\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff", "ur sd ks"),
    "gu": (r"\u0a80-\u0aff", "gu"), "pa": (r"\u0a00-\u0a7f", "pa"),
    "or": (r"\u0b00-\u0b7f", "or sat"), "ta": (r"\u0b80-\u0bff", "ta"),
    "te": (r"\u0c00-\u0c7f", "te"), "kn": (r"\u0c80-\u0cff", "kn"),
    "ml": (r"\u0d00-\u0d7f", "ml"), "sat": (r"\u1c50-\u1c7f", "sat"),
    "mni": (r"\uabc0-\uabff\uaae0-\uaaff", "mni"),
}
LANGUAGES = {"en"}.union(*(codes.split() for _, codes in SCRIPTS.values()))
SCRIPT = re.compile("|".join(f"(?P<{key}>[{chars}]+)" for key, (chars, _) in SCRIPTS.items()))
MARKERS = {
    "deva": {
        "mr": r"आहे|उद्या|सकाळी|करा|करायच|पाहिजे|संध्याकाळी|वाजता|[ळ]",
        "ne": r"भोलि|बिहान|गर्नु|ल्याउनु|आजको", "kok": r"फाल्यां|हाडप|करप",
        "mai": r"करबाक|अछि|छैक", "doi": r"करना ऐ|करना ऐं|गैह्", "brx": r"आंनि|खालाम|गोजाम",
        "sa": r"कर्तव्यम्|पठतु|श्वः|प्रातः|आनयतु",
    },
    "beng": {"as": "[ৰৱ]", "mni": "ঐগী|হয়েং"},
    "arab": {"sd": "[ٻڄٺڳڃڇڏڱڻ]", "ks": "[ۍٲٕۄؠ]"},
}
# espeak's Konkani dictionary spells out Devanagari letter names, so use its
# Hindi reader there. Ol Chiki and Meetei Mayek need their own letter sounds.
SHARED_READER = {"deva": {"mr", "ne"}, "beng": {"as"}, "arab": {"sd"}}


class Title(NamedTuple):
    lang: str
    parts: list[tuple[str, str]]  # phonetic reader and the text for that reader


def _language(script, text, preferred):
    choices = SCRIPTS[script][1].split()
    if preferred in choices:
        return preferred
    for language, marker in MARKERS.get(script, {}).items():
        if re.search(marker, text):
            return language
    return choices[0]


def prepare_title(text, preferred=None):
    text = unicodedata.normalize("NFC", text)
    text = "".join(str(unicodedata.decimal(ch)) if ch.isdecimal() else ch for ch in text)
    text = text.replace("।", ".").replace("॥", ".")
    counts = Counter()
    for match in SCRIPT.finditer(text):
        counts[match.lastgroup] += len(match[0])
    languages = {script: _language(script, text, preferred) for script in counts}
    if not counts:
        language, text = latin_title(text, preferred if preferred in ("hi", "en", "gu") else None)
        languages["deva"] = "hi"
        languages["gu"] = "gu"
    else:
        language = languages[counts.most_common(1)[0][0]]
        if language in ("hi", "gu"):
            _, text = latin_title(text, language)

    parts = []

    def add(reader, words):
        if not words:
            return
        if parts and parts[-1][0] == reader:
            parts[-1] = (reader, parts[-1][1] + words)
        else:
            parts.append((reader, words))

    pos = 0
    for match in SCRIPT.finditer(text):
        script = match.lastgroup
        lang = languages[script]
        reader = lang if lang in SHARED_READER.get(script, ()) else SCRIPTS[script][1].split()[0]
        between = text[pos:match.start()]
        # The Hindi reader handles English words and acronyms. Keep spaces and
        # punctuation with the adjoining text instead of introducing a voice break.
        if re.search("[a-zA-Z]", between) or (reader in ("sat", "mni") and re.search(r"\d", between)):
            add("hi", between)
        else:
            add(reader, between)
        add(reader, match[0])
        pos = match.end()
    tail = text[pos:]
    add("hi" if not parts or re.search(r"\w", tail) else parts[-1][0], tail)
    return Title(language, [(reader, words.strip()) for reader, words in parts if words.strip()])


# Ol Chiki is alphabetic. Meetei Mayek uses an inherent vowel, which is
# suppressed by a vowel sign, final (lonsum) form or a killer.
_OL = str.maketrans(dict(zip(
    "ᱚᱛᱜᱝᱞᱟᱠᱡᱢᱣᱤᱥᱦᱧᱨᱩᱪᱫᱬᱭᱮᱯᱰᱱᱲᱳᱴᱵᱶᱷᱸᱹᱺᱻᱼᱽ᱾᱿",
    "ɔ t ɡ ŋ l aː k ʤ m w i s h ɲ ɾ u ʧ d ɳ j e p ɖ n ɽ o ʈ b w ʰ ̃ ə ̃ ː ʔ ʔ . .".split(),
    strict=True,
)))
_MEETEI = dict(zip("ꯀꯁꯂꯃꯄꯅꯆꯇꯈꯉꯊꯋꯌꯍꯐꯑꯒꯓꯔꯕꯖꯗꯘꯙꯚꫢꫣꫤꫥꫦꫧꫨꫩꫪ",
                   "k s l m p n ʧ t kʰ ŋ tʰ w j h pʰ _ ɡ ʤʰ ɾ b ʤ d ɡʰ dʰ bʰ ʧʰ ɲ ʈ ʈʰ ɖ ɖʰ ɳ ʃ ʂ".split(), strict=True))
_FINAL = str.maketrans(dict(zip("ꯎꯏꯛꯜꯝꯞꯟꯠꯡꯢꯪ꯫ꫠꫡ", "uiklmpntŋiŋ.eo", strict=True)))
_VOWELS = {"ꯣ": "o", "ꯤ": "i", "ꯥ": "aː", "ꯦ": "e", "ꯧ": "ou", "ꯨ": "u", "ꯩ": "ei",
           "꯭": "", "ꫫ": "iː", "ꫬ": "uː", "ꫭ": "ai", "ꫮ": "au", "ꫯ": "au", "꫶": ""}


def _meetei(text):
    out = []
    for i, ch in enumerate(text):
        if ch in _MEETEI:
            consonant = _MEETEI[ch]
            out.append(("" if consonant == "_" else consonant) + _VOWELS.get(text[i+1:i+2], "ə"))
        elif ch not in _VOWELS:
            out.append(ch.translate(_FINAL))
    return "".join(out)


@lru_cache(maxsize=16)
def _reader(code):
    from misaki.espeak import EspeakG2P
    return EspeakG2P(language=code)


def phonemes(model, title):
    frontend = phonemize_v2 if model.config.get("phonemizer") == "v2" else phonemize_v1
    parts = []
    for reader, text in title.parts:
        if reader == "sat":
            sounds = text.translate(_OL)
        elif reader == "mni":
            sounds = _meetei(text)
        else:
            sounds = frontend.phonemize_lang(_reader(reader), text, reader)
        if reader == "ta":
            # The Indian model reads eSpeak's compressed English 'I' vowel as 'i'.
            sounds = sounds.replace("I", "ai")
        if "ʉ" not in model.vocab:
            sounds = sounds.replace("ʉ", "u")
        parts.append("".join(ch for ch in sounds if ch in model.vocab))
    return " ".join(parts).strip()


def generate(model, title, voice):
    if len(title.parts) == 1 and title.parts[0][0] == "hi":
        return model.generate(title.parts[0][1], voice=voice, language="hi")
    # KittenML 0.9.8 only exposes a text API for its trained languages. Use
    # its same chunk renderer and length limit with the other Indic phonemes.
    phones = phonemes(model, title)
    if not phones:
        raise ValueError("No pronounceable text")
    lang, key = model.resolve_voice(voice, "hi")
    chunks = []
    for i, part in enumerate(_wrap(phones)):
        if i:
            chunks.append(np.zeros(int(model.sample_rate * GAP_S), dtype=np.float32))
        chunks.append(model._chunk(lang, key, part, 1.0, keep_start=i == 0))
    return np.concatenate(chunks)
