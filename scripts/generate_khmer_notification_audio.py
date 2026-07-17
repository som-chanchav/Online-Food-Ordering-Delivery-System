from pathlib import Path

from gtts import gTTS


ROOT = Path(__file__).resolve().parents[1]
AUDIO_DIR = ROOT / "static" / "audio"

MESSAGES = {
    "customer-delivery-arrived-km.mp3": "អ្នកដឹកបានមកដល់ហើយ!",
    "restaurant-new-order-km.mp3": "មានការបញ្ជាទិញថ្មី!",
    "restaurant-no-delivery-km.mp3": "មិនទាន់មានអ្នកដឹកទទួលអូឌ័រទេ! សូមពិនិត្យមើល។",
    "delivery-order-ready-km.mp3": "មានអូឌ័រថ្មីសម្រាប់ដឹក! សូមចូលមើល។",
}


def main() -> None:
    AUDIO_DIR.mkdir(parents=True, exist_ok=True)
    for filename, text in MESSAGES.items():
        target = AUDIO_DIR / filename
        gTTS(text=text, lang="km", slow=True).save(str(target))
        print(f"created {target}")


if __name__ == "__main__":
    main()
