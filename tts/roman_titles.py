"""Pronunciation hints for tasks typed in Latin letters. Never change saved titles."""
import re

from kittenml.kittentts2_tiny.frontend.tts_norm import normalize as normalize_english


def _words(table):
    return {key: value for keys, value in table.items() for key in keys.split()}


HINDI = _words({
    "kal": "कल", "aaj": "आज", "parso parson": "परसों", "roz roj": "रोज़",
    "subah subha subh": "सुबह", "dopahar dopehar": "दोपहर", "sham shaam": "शाम",
    "raat": "रात", "baje bje bajey": "बजे", "saadhe sadhe": "साढ़े", "sawa sava": "सवा",
    "ek": "एक", "chaar": "चार", "paanch panch": "पाँच", "chhe chhah": "छह",
    "saat": "सात", "aath": "आठ", "nau": "नौ", "das": "दस", "gyarah": "ग्यारह", "barah": "बारह",
    "somvar somvaar": "सोमवार", "mangalvar mangalvaar": "मंगलवार", "budhvar budhvaar": "बुधवार",
    "guruvar guruvaar": "गुरुवार", "shukravar shukravaar": "शुक्रवार",
    "shanivar shanivaar": "शनिवार", "ravivar ravivaar": "रविवार",
    "karna krna": "करना", "karni krni": "करनी", "karne krne": "करने", "kar kr": "कर",
    "karo kro": "करो", "karke krke": "करके", "kare karein": "करें", "karwana krwana": "करवाना",
    "kardo krdo": "कर दो", "karlena krlena": "कर लेना", "kardena krdena": "कर देना",
    "lana laana": "लाना", "lani laani": "लानी", "lao laao": "लाओ",
    "lena": "लेना", "leni": "लेनी", "lene": "लेने", "lekar lekr": "लेकर",
    "dena": "देना", "deni": "देनी", "dene": "देने", "dilana": "दिलाना",
    "jana jaana": "जाना", "jaane": "जाने", "jao": "जाओ", "aana": "आना",
    "milna": "मिलना", "milne": "मिलने", "bhej": "भेज", "bhejo": "भेजो",
    "bhejna bhejana": "भेजना", "bhejni": "भेजनी", "bhejne": "भेजने", "bhijwana": "भिजवाना",
    "bharna bhrna": "भरना", "bharni": "भरनी", "bharo": "भरो", "bhar": "भर", "jama jamaa": "जमा",
    "uthana": "उठाना", "uthna": "उठना", "poochna puchna": "पूछना", "batana": "बताना",
    "lagana": "लगाना", "lagani": "लगानी", "lagao": "लगाओ", "banaana": "बनाना",
    "banani": "बनानी", "bana": "बना", "likhna": "लिखना", "padhna": "पढ़ना",
    "dekhna": "देखना", "rakhna": "रखना", "khana khaana": "खाना", "peena": "पीना",
    "kharidna khareedna": "खरीदना", "mangwana": "मँगवाना", "chhodna": "छोड़ना",
    "yaad yad": "याद", "bhoolna bhulna": "भूलना", "bhool bhul": "भूल", "dilao": "दिलाओ",
    "zaroor jarur zarur": "ज़रूर", "jaldi": "जल्दी", "pehle pahle": "पहले", "baad": "बाद",
    "phir": "फिर", "dobara": "दोबारा", "wapas vapas": "वापस", "saath sath": "साथ",
    "mujhe muje": "मुझे", "mera": "मेरा", "meri": "मेरी", "mere": "मेरे",
    "aap": "आप", "apna": "अपना", "apni": "अपनी", "usko": "उसको",
    "ko": "को", "ka": "का", "ki": "की", "ke": "के", "se": "से", "liye": "लिए",
    "aur": "और", "mein": "में", "bhi": "भी", "hai": "है", "hain": "हैं",
    "nahi nahin nhi": "नहीं", "abhi": "अभी", "tak": "तक", "paas": "पास",
    "maa": "माँ", "papa": "पापा", "bhai": "भाई", "bhaiya": "भैया", "didi": "दीदी",
    "bachche bacche": "बच्चे", "bachchon bacchon": "बच्चों", "ghar": "घर",
    "bazaar bazar": "बाज़ार", "dukaan dukan": "दुकान", "mandir": "मंदिर",
    "kaam": "काम", "baat": "बात", "taiyari tayari": "तैयारी",
    "grahak graahak": "ग्राहक", "paisa": "पैसा", "paise pese": "पैसे", "rupaye rupay": "रुपये",
    "hisaab hisab": "हिसाब", "samaan saman": "सामान", "bijli bijali": "बिजली",
    "doodh dudh": "दूध", "dawai dawaii davai dawayi": "दवाई", "dava dawa": "दवा",
    "sabzi sabji": "सब्ज़ी", "sabziyan sabjiyan": "सब्ज़ियाँ", "phal": "फल",
    "chai": "चाय", "paani pani": "पानी", "roti": "रोटी", "daal dal": "दाल", "chawal": "चावल",
})

# Only read short/ambiguous words as Hindi if there are other Hindi words.
CONTEXTUAL = _words({
    "h he": "है", "k": "के", "me mai": "में", "par pr": "पर", "mat": "मत",
    "do": "दो", "de": "दे", "le": "ले", "lo": "लो", "ho": "हो", "ji": "जी",
    "aj": "आज", "teen": "तीन", "char": "चार", "jane": "जाने", "banana": "बनाना",
    "fir": "फिर", "kam": "काम", "bat": "बात", "rat": "रात",
})
SHARED = _words({
    "rahul": "राहुल", "priya": "प्रिया", "arjun": "अर्जुन", "nisha": "निशा",
    "amit": "अमित", "rohit": "रोहित", "vijay": "विजय", "mummy": "मम्मी",
    "phone": "फ़ोन", "call": "कॉल", "doctor": "डॉक्टर", "office": "ऑफिस",
    "bank": "बैंक", "bill": "बिल", "invoice": "इनवॉइस", "payment": "पेमेंट",
    "meeting": "मीटिंग", "team": "टीम", "client": "क्लाइंट", "file": "फ़ाइल",
    "report": "रिपोर्ट", "quotation": "कोटेशन", "message": "मैसेज", "whatsapp": "व्हाट्सऐप",
})
GUJARATI = _words({
    "aaje": "આજે", "kale kaale": "કાલે", "savare savaare": "સવારે", "sanje saanje": "સાંજે",
    "vage vagye": "વાગ્યે", "dudh doodh": "દૂધ", "lavvu laavvu lavanu": "લાવવું",
    "karvu karvanu": "કરવું", "karvi": "કરવી", "karvo": "કરવો", "javu javanu": "જવું",
    "levu": "લેવું", "moklvu mokalvu": "મોકલવું", "che chhe": "છે", "ne": "ને",
    "mummy": "મમ્મી", "phone": "ફોન", "call": "કૉલ", "meeting": "મીટિંગ", "bill": "બિલ",
})
TOKEN = re.compile(
    r"https?://\S+|www\.\S+|[\w.+-]+@[\w.-]+"
    r"|(?<![\w:])(?P<hour>[01]?\d|2[0-3])(?::(?P<minute>[0-5]\d))?"
    r"(?:\s*(?P<period>[ap]m))?(?:\s*(?P<baje>baje|bje|बजे))?(?![\w:])"
    r"|\b[a-z]+\b", re.I | re.ASCII,
)


def _clock(match):
    hour = int(match["hour"])
    minute = int(match["minute"] or 0)
    if match["period"]:
        period = "ए एम" if match["period"].lower() == "am" else "पी एम"
        return f"{hour} {minute} {period}" if minute else f"{hour} {period}"
    if minute == 0:
        return f"{hour} बजे"
    if minute == 30 and 1 <= hour <= 12:
        return {1: "डेढ़ बजे", 2: "ढाई बजे"}.get(hour, f"साढ़े {hour} बजे")
    return f"{hour} बजकर {minute} मिनट"


def latin_title(text, language=None):
    """Return language and spoken text, preserving the user's original spelling in storage."""
    if language is None:
        words = {m[0].lower() for m in TOKEN.finditer(text)}
        if words & {"savare", "savaare", "sanje", "karvu", "karvo", "karvi", "lavvu", "laavvu", "vagye", "aaje"}:
            language = "gu"
        elif words & HINDI.keys() or any(m["baje"] for m in TOKEN.finditer(text)):
            language = "hi"
        else:
            language = "en"
    if language == "en":
        # Kitten's English number/time expansion is usually bypassed for Indian speakers.
        text = normalize_english(text)

    def pronounce(match):
        key = match[0].lower()
        if language == "gu":
            return GUJARATI.get(key, match[0])
        if language == "hi":
            if match["minute"] or match["period"] or match["baje"]:
                return _clock(match)
            if key in HINDI:
                return HINDI[key]
            if key == "me" and re.search(r"\b(?:call|remind|send|tell|text|meet) $", text[:match.start()], re.I):
                return match[0]
            if key in CONTEXTUAL and (not match[0].isupper() or text.isupper()):
                return CONTEXTUAL[key]
        return SHARED.get(key, match[0])

    return language, TOKEN.sub(pronounce, text)
