# Offline dictation and guarded synthetic preview

Fieldline can run whisper.cpp on the same machine as the server instead of sending audio to a speech provider. This setup was tested on macOS arm64 with synthetic chats and an injected speech fixture. See [dictation verification](../../docs/dictation-verification.md) for the browser and simulator evidence.

## Build and try locally

Requires Node.js 24.18+, Git, CMake, a C++ compiler, and curl. FFmpeg is needed only to prepare the test fixture. Download the model once; the speech decoder does not require a network service.

```sh
work=$(mktemp -d)
git clone --depth 1 --branch v1.8.3 https://github.com/ggml-org/whisper.cpp.git "$work/whisper"
test "$(git -C "$work/whisper" rev-parse HEAD)" = 2eeeba56e9edd762b4b38467bab96c2517163158 || exit 1
cmake -S "$work/whisper" -B "$work/whisper/build" -DCMAKE_BUILD_TYPE=Release \
  -DBUILD_SHARED_LIBS=OFF -DWHISPER_BUILD_TESTS=OFF -DGGML_METAL=OFF \
  -DGGML_BLAS=OFF -DGGML_ACCELERATE=OFF -DGGML_NATIVE=OFF
cmake --build "$work/whisper/build" --target whisper-cli -j 2
curl -fL https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.en.bin -o "$work/tiny.en.bin"
printf '%s  %s\n' 921e4cf8686fdd993dcd081a5da5b6c365bfde1162e72b08d75ac75289920b1f "$work/tiny.en.bin" | shasum -a 256 -c - || exit 1
export FIELDLINE_WHISPER_CLI="$work/whisper/build/bin/whisper-cli"
export FIELDLINE_WHISPER_MODEL="$work/tiny.en.bin"
```

With these variables in the server terminal, follow the [local demo quickstart](../../README.md#try-it-locally). Private `--demo` and `--live` prefer the local CLI when configured and otherwise use `STT_API_URL` if set. The interface asks for consent before recording; a separate gesture starts capture. `tiny.en` recognizes English and can make mistakes. Finishing opens an editable draft, not a send action.

For the opt-in inference test, run from the checkout with the same environment:

```sh
ffmpeg -hide_banner -loglevel error -i "$work/whisper/samples/jfk.wav" \
  -t 9.9 -ar 16000 -ac 1 -f s16le "$work/jfk.pcm"
FIELDLINE_TEST_JFK_PCM="$work/jfk.pcm" node --import tsx --test tests/auth-boundaries.test.ts
```

The test asserts a known phrase from the pinned sample through the authenticated HTTP route. It prints the fixture transcript; the service does not log audio or transcripts. Do not use visitor audio as a fixture.

## Guarded public-demo boundary

The default public demo does not use private speech or reply provider credentials. An explicitly enabled dictation preview uses local Whisper only and must be synthetic, loopback-bound behind [the preview ingress](ingress.mjs), and pinned to one exact origin on both the backend and ingress. Set `FIELDLINE_PUBLIC_DICTATION=true` on both processes, set `PERSONAL_ORIGIN` to the intended origin, and point ingress `FIELDLINE_PAGE` at the built glasses page. See [the loopback reproduction](../../docs/dictation-verification.md#repeat-locally); there is no standing public preview URL.

The guard allows only the final transcription route for audio. It requires an existing display token, the configured origin, and an uncompressed mono 16 kHz signed PCM clip of 0.1–10 seconds. No audio is uploaded until Finish. The backend uses bounded inference without a queue or temporary audio files; the response is an editable draft. The guard denies message actions, read progress, companion, and login routes. Disclose any third-party HTTPS termination before enabling hosted audio; it is distinct from where speech recognition runs.
