"""Offline checks, no model download or audio needed."""
import unittest

from indian_speech import LANGUAGES, Title, _meetei, _OL, prepare_title


SAMPLES = {
    "hi": "कल सुबह दस बजे मम्मी को फोन करना",
    "gu": "કાલે સવારે દૂધ લાવવું",
    "mr": "उद्या सकाळी आईला फोन करा",
    "ta": "நாளை காலை பால் வாங்க வேண்டும்",
    "te": "రేపు ఉదయం పాలు కొనాలి",
    "kn": "ನಾಳೆ ಬೆಳಿಗ್ಗೆ ಹಾಲು ತರಬೇಕು",
    "ml": "നാളെ രാവിലെ പാൽ വാങ്ങണം",
    "bn": "কাল সকালে দুধ কিনতে হবে",
    "as": "কাইলৈ ৰাতিপুৱা গাখীৰ আনিব",
    "or": "କାଲି ସକାଳେ କ୍ଷୀର ଆଣିବା",
    "pa": "ਕੱਲ੍ਹ ਸਵੇਰੇ ਦੁੱਧ ਲਿਆਉਣਾ",
    "ne": "भोलि बिहान दूध ल्याउनु",
    "sd": "سڀاڻي کير وٺي اچو",
    "ur": "کل صبح دودھ لانا",
    "kok": "फाल्यां दूध हाडप",
    "brx": "आंनि खामानि खालाम",
    "doi": "कम्म करना ऐ",
    "ks": "صُبحَس دودھ اَنُن",
    "mai": "काल्हि दूध आनबाक अछि",
    "mni": "ꯍꯌꯦꯡ ꯅꯨꯃꯤꯠ",
    "sa": "श्वः प्रातः दुग्धम् आनयतु",
    "sat": "ᱡᱚᱦᱟᱨ ᱥᱟᱱᱛᱟᱲᱤ",
    "en": "Pay the electricity bill",
}


class PronunciationTest(unittest.TestCase):
    def test_all_language_preferences(self):
        self.assertEqual(set(SAMPLES), LANGUAGES)
        for lang, text in SAMPLES.items():
            with self.subTest(lang=lang):
                title = prepare_title(text, lang)
                self.assertEqual(title.lang, lang)
                self.assertTrue(title.parts)
                self.assertEqual("".join(x for _, x in title.parts).replace(" ", ""), text.replace(" ", "") if lang != "en" else "Paytheelectricityबिल")

    def test_roman_and_mixed(self):
        for title, spoken in (
            ("Doodh lana", "दूध लाना"),
            ("dudh laana", "दूध लाना"),
            ("BIJLI KA BILL BHARNA", "बिजली का बिल भरना"),
            ("kal subah 10 baje mummy ko phone karna", "कल सुबह 10 बजे मम्मी को फ़ोन करना"),
            ("राहुल ko payment भेजना", "राहुल को पेमेंट भेजना"),
            ("दवाई लेना मत भूलना।", "दवाई लेना मत भूलना."),
            ("Aaj 5:30 bje meeting hai", "आज साढ़े 5 बजे मीटिंग है"),
            ("शाम ६:१५ बजे", "शाम 6 बजकर 15 मिनट"),
            ("Kal 10:30AM meeting hai", "कल 10 30 ए एम मीटिंग है"),
            ("2:30 baje", "ढाई बजे"),
            ("subha 8bje call krna h", "सुबह 8 बजे कॉल करना है"),
            ("Office me baat karo", "ऑफिस में बात करो"),
            ("Call me kal", "कॉल me कल"),
            ("Kal ProjectX ka PDF bhejna!", "कल ProjectX का PDF भेजना!"),
        ):
            with self.subTest(title=title):
                self.assertEqual(prepare_title(title), Title("hi", [("hi", spoken)]))
        self.assertEqual(prepare_title("Kale savare dudh lavvu"), prepare_title("કાલે સવારે દૂધ લાવવું"))
        self.assertEqual(prepare_title("அம்மா call చేయాలి").parts,
                         [("ta", "அம்மா"), ("hi", "call"), ("te", "చేయాలి")])

    def test_shared_scripts_and_preferences(self):
        for lang in ("hi", "mr", "ne", "bn", "as", "sd", "ur", "gu", "ta", "te", "or", "kn", "ml", "pa", "sat", "mni"):
            self.assertEqual(prepare_title(SAMPLES[lang]).lang, lang)
        self.assertEqual(prepare_title("दूध", "mr").parts, [("mr", "दूध")])
        self.assertEqual(prepare_title("दूध", "gu").parts, [("hi", "दूध")])
        self.assertEqual(prepare_title("सकाळी दूध", "hi").lang, "hi")
        self.assertEqual(prepare_title("صبح", "ks").parts, [("ur", "صبح")])
        self.assertEqual(prepare_title("হয়েং", "mni").lang, "mni")

    def test_indigenous_scripts(self):
        self.assertEqual(_meetei("ꯍꯌꯦꯡ"), "həjeŋ")
        self.assertEqual("ᱡᱚᱦᱟᱨ".translate(_OL), "ʤɔhaːɾ")

    def test_english_words_numbers_and_addresses(self):
        self.assertEqual(prepare_title("Call me at 5 PM"), Title("en", [("hi", "कॉल me at five PM")]))
        self.assertEqual(prepare_title("Do the main task").lang, "en")
        self.assertEqual(prepare_title("Buy a banana").lang, "en")
        self.assertEqual(prepare_title("Email kal@example.com").lang, "en")
        self.assertEqual(prepare_title("kal https://example.org/karna").parts, [("hi", "कल https://example.org/karna")])
        self.assertEqual(prepare_title("kal", "en").lang, "en")
