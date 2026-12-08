"""Run the available local Whisper CLI for research transcripts and montage captions."""
import argparse
import os
import shutil
from pathlib import Path

MLX_MODEL = "mlx-community/whisper-large-v3-turbo"


def whisper_settings(montage=False):
    # Preserve the montage executable override used by existing installations.
    binary = os.environ.get("STUDIO_MONTAGE_WHISPER") if montage else None
    local_mlx = Path.home() / ".local" / "bin" / "mlx_whisper"
    if not binary:
        binary = shutil.which("mlx_whisper") or (str(local_mlx) if local_mlx.is_file() else None)
    use_mlx = bool(binary and Path(binary).name != "whisper")
    binary = binary or shutil.which("whisper")
    model = os.environ.get("STUDIO_WHISPER_MODEL") or (MLX_MODEL if use_mlx else "base")
    return binary, use_mlx, model


def whisper_command(media, out_dir, montage=False):
    binary, use_mlx, model = whisper_settings(montage)
    if not binary:
        raise FileNotFoundError("Install mlx-whisper on Apple Silicon or openai-whisper for CPU transcription")
    # MLX uses hyphenated flags. OpenAI Whisper uses underscores.
    def flag(name):
        return "--" + (name.replace("_", "-") if use_mlx else name)

    cmd = [binary, str(media), "--model", model, flag("output_format"), "json", flag("output_dir"), str(out_dir), "--verbose", "False"]
    if not use_mlx:
        cmd += ["--device", "cpu", "--fp16", "False", "--threads", str(min(os.cpu_count() or 1, 4))]
    if montage:
        cmd += [flag("word_timestamps"), "True", "--language", "en", flag("condition_on_previous_text"), "False"]
    return cmd


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("media")
    parser.add_argument("out_dir")
    args = parser.parse_args()
    try:
        command = whisper_command(args.media, args.out_dir)
        os.execvp(command[0], command)
    except FileNotFoundError as exc:
        parser.exit(1, f"{exc}\n")
