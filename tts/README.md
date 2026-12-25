# To-do voice clips (KittenTTS 2)

When a to-do or reminder is saved, the phone asks the backend to say its title out loud. The backend asks this
service, the phone keeps the WAV, and the notification is scheduled with that file as its sound. When the reminder
rings — app closed, phone locked — the phone only plays the saved file. No model is loaded at that moment.

```
phone (on save/sync) ──POST /api/v1/tts/clip {text, preferredLanguage}──▶ backend (keeps recent clips) ──POST /speak──▶ this service
phone keeps the clip:  Android → files/reminder-voice/*.wav + its own notification channel (modules/reminder-voice)
                       iOS     → Library/Sounds/*.wav (notification sound by name)
```

* Model: KittenTTS 2 **nano** by default (fast, ~1–2 s per title). `TTS_MODEL=mini` for the bigger model.
* The default Indian speaker is Priya (`TTS_VOICE_HI`) for every task, including English.
  A direct `/speak` request with the legacy `"lang":"en"` override still uses `TTS_VOICE_EN`.
* Start: `start-tts.bat` (it sets up `.venv` the first time). The first start downloads the model and warms up both
  languages (about 30 s), so no request pays that cost.
* Backend: `TTS_URL` (default `http://127.0.0.1:4100`, empty = off) and optional `TTS_SECRET`.
  When the service is off, phones ring with the normal notification sound.
* The Android part is native code: it needs a new APK build (`mobile\build-apk.bat`). Older builds and Expo Go keep
  ringing with the normal sound.

## Language and pronunciation

In **To-Do → Tasks**, tap the language icon or hold a task's speaker. The preference applies to
tasks and reminders on this phone. The default is **Automatic**. Both phone and API cache keys
include the preference. Saved task text stays unchanged.

The service detects scripts within a title. For scripts shared by several languages, a compatible
`preferredLanguage` takes priority over word clues. Latin text supports English number and time
expansion, common Hinglish spellings such as `doodh lana` and some Gujarati phrases such as
`kale savare dudh lavvu`. For other languages or unusual spellings, use the original script.

| Language options | Pronunciation |
| --- | --- |
| Hindi, English (India) | Indian KittenTTS speaker, with pronunciation hints for common task terms |
| Assamese, Bengali, Gujarati, Kannada, Malayalam, Marathi, Nepali, Odia, Punjabi, Sindhi, Tamil, Telugu, Urdu | Language-specific eSpeak NG phonemes rendered by the Indian speaker |
| Bodo, Dogri, Konkani, Maithili, Sanskrit | Approximate Devanagari pronunciation using Hindi rules |
| Kashmiri | Urdu rules for Perso-Arabic or Hindi rules for Devanagari |
| Manipuri, Santali | Approximate Meetei Mayek and Ol Chiki letter sounds, with shared readers for alternate scripts |

The speaker is shared. Regional sounds, tones and proper names can vary. All speech processing
runs inside this service. `GET /health` lists language codes, and `x-tts-lang` and `x-tts-voice`
identify the selected language and speaker for a clip.

Run `.venv\Scripts\python -m unittest discover` from `tts/` to test without loading the model.
Use `make_samples.py` for listening comparisons. The phoneme renderer depends on KittenML 0.9.8,
so check generated audio when upgrading. Restart both the voice service and API when deploying.
