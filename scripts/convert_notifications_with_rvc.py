from pathlib import Path

from tts_with_rvc import TTS_RVC


ROOT = Path(__file__).resolve().parents[1]
AUDIO_DIR = ROOT / "static" / "audio"
MODEL_PATH = ROOT / "sound" / "រតន_male.pth"

FILES = {
    "customer-delivery-arrived-km": "customer-delivery-arrived-km.wav",
    "restaurant-new-order-km": "restaurant-new-order-km.wav",
    "restaurant-no-delivery-km": "restaurant-no-delivery-km.wav",
    "delivery-order-ready-km": "delivery-order-ready-km.wav",
}


def source_for(stem: str) -> Path | None:
    for extension in (".mp3", ".ogg", ".wav"):
        candidate = AUDIO_DIR / f"{stem}{extension}"
        if candidate.exists():
            return candidate
    return None


def main() -> None:
    if not MODEL_PATH.exists():
        raise FileNotFoundError(f"Missing RVC model: {MODEL_PATH}")

    tts = TTS_RVC(
        model_path=str(MODEL_PATH),
        output_directory=str(AUDIO_DIR),
        f0_method="rmvpe",
        device="cpu",
    )

    for source_stem, output_name in FILES.items():
        source = source_for(source_stem)
        if source is None:
            print(f"skip missing source for {source_stem}")
            continue
        output = tts.voiceover_file(
            input_path=str(source),
            output_directory=str(AUDIO_DIR),
            filename=output_name,
            pitch=0,
            index_rate=0,
            is_half=False,
            f0method="rmvpe",
            protect=0.33,
            verbose=True,
        )
        print(f"created {output}")


if __name__ == "__main__":
    main()
