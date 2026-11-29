# Offline dictation and guarded synthetic preview

**Status:** the native CPU path is verified on macOS arm64, both directly and through the candidate guard. These files are a local handoff, not the currently deployed Quick Tunnel. Linux x86-64, VPS cgroup performance and the public browser/simulator path have not been verified. The existing public URL remains browse-only.

## Build and try locally

Requires Node 24.18+, Git, CMake, a C++ compiler, curl, and FFmpeg only to make the test fixture. Build tools and assets can live in a scratch directory; the server does not need FFmpeg at runtime. Download the model once before using dictation (only a model download; no audio upload).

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
npm ci
npm run build && npm run server:build
npm run personal:demo
# Open http://127.0.0.1:3003/glasses.html (in a second terminal, npm run glasses:simulate for Even Hub).
```

For the verification run (from the Fieldline worktree, with the same `$work` and env):

```sh
ffmpeg -hide_banner -loglevel error -i "$work/whisper/samples/jfk.wav" \
  -t 9.9 -ar 16000 -ac 1 -f s16le "$work/jfk.pcm"
FIELDLINE_TEST_JFK_PCM="$work/jfk.pcm" node --import tsx --test tests/auth-boundaries.test.ts
```

The opt-in test uses JFK's actual inaugural address from the pinned upstream sample, not a stub or a network API. It asserts a known spoken phrase through a real authenticated POST and prints the fixture transcript and HTTP timing (the service itself does not log either). Keep the fixture in scratch; do not replace it with visitor audio. Private `--demo`/`--live` prefer the local CLI when configured; without it those private modes retain the pre-existing `STT_API_URL` provider path.

## Candidate preview boundary

- Both the loopback-only `--public-demo` and `deploy/preview/ingress.mjs` require `FIELDLINE_PUBLIC_DICTATION=true`; set one exact `PERSONAL_ORIGIN` on the app and that same origin on the guard (or in its configured origin file). The guard also needs `FIELDLINE_PAGE` pointing to the built glasses page and the existing loopback port mapping. The backend refuses wildcard/null origins and public binds when opted in. `STT_API_URL`, keys, and reply model settings never enable integrations in `--public-demo`. The local CLI needs no API credential and does not listen on any port.
- `POST /api/transcribe` only: exact configured Origin, valid existing display token, uncompressed `application/octet-stream`, 3,200–320,000 bytes (0.1–10 s), even-length signed PCM at 16 kHz, mono. Raw PCM has no magic bytes; a correctly shaped arbitrary binary body cannot be distinguished structurally from microphone samples. The server emits `no-store` and returns transcript JSON to the same request only. `/api/health` advertises `publicDictation` and `dictationMaxSeconds`. In public preview, `liveDictation` is false and `/api/transcribe/partial` is not exposed. Enforce the clip limit in the recording UI, and do not start the microphone until after explicit visitor consent and a separate start gesture. Do not offer a send control in preview.
- Two in-flight uploads at the guard, 4-second upload cutoff, one single-thread CPU child with no queue and 16-second hard timeout; 2 per display and 4 global inference attempts in each server minute window. Cancellation closes the upstream connection and kills the worker. WAV input and bounded text output use pipes; no audio/temp files, request payload logs, provider calls, or transcript/persisted message records. `tiny.en` is English-only and can misrecognize speech; the result is a draft, never an automatic action.
- The guard still denies `/api/glasses/action`, read-progress, companion, login and all other non-allowlisted paths. The voice-enabled public backend also denies content writes. Synthetic pairing/logout are the only ephemeral state changes needed for access. Cloudflare terminates HTTPS at the edge on the existing Quick Tunnel, so the consent copy must name this transit and distinguish it from sending audio to a transcription provider. If that edge transit is not acceptable, do not enable hosted dictation there. The loopback path has no third-party edge.

## Shared-host rollout gates (approval required; not run)

1. Keep the existing Quick Tunnel, guard and backend untouched. Their installed dependency chain is tunnel `BindsTo=guard`, guard `BindsTo=backend`; the guard's allowlist/HTML are loaded at process start. Restarting either active program can stop the connector; re-running a Quick Tunnel can allocate a different hostname. Swapping release files in place would not reload the policies and could mix assets. There is no verified hot rollout or rollback for this hostname. Do not detach dependencies, move live sockets, restart cloudflared, or stage changes inside the live release. If the exact URL must stay, the safe outcome is local dictation and the existing browse-only HTTPS demo.
2. After the integrated consent/draft-only UI and explicit operator approval, build pinned Linux x86-64 assets off-host from a clean commit on Debian 12 or compatible glibc. VPS inventory shows `python3` but no `g++` or `cmake`; no global packages. Record artifact digests, verify SHA-256 before using the executable/model, and check `file`/`ldd` (no unresolved libs; test CPU features or build conservatively). Exclude every environment file, session, credential, personal UI, and local DB from the candidate. Stage only under a separate project path, with a separate runtime directory and collision-checked loopback ports, never in the active service tree.
3. Before any approved staging, recheck external Minecraft status + exact pong, Minecraft/nginx identities and activation, listeners, firewall policy, memory and load. Use a separate nonroot transient systemd pair, no automatic restart or boot enable, read-only root, `DynamicUser`, `NoNewPrivileges`, `ProtectHome`, `PrivateTmp`, `PrivateDevices`, `LimitCORE=0`, `MemorySwapMax=0`, `TasksMax=32`, `IPAddressDeny=any` + `IPAddressAllow=localhost`, and verify cgroup enforcement. The model/executable are immutable, writable runtime is ephemeral, and the child inherits these restrictions. Start with total backend `CPUQuota=35%` of one core, `CPUWeight=10`, `Nice=10`, and `MemoryMax=320M`; guard no higher than its existing `20%` / `128M`. No new global ports, firewall, nginx or Minecraft changes. Do not route visitor audio until one real fixture request works under the imposed quota, worst-case 10 s clips return with margin under the 16 s server deadline, load/RSS are bounded, and repeated Minecraft probes remain unchanged. Remove the candidate if any gate fails.
4. **Absolute expiry:** the live backend entered active at `2026-11-28 23:02:38 UTC`; its 30 h clock sets the upper bound `2026-11-30 05:02:38 UTC` (`1796014958`, Sun Nov 29 23:02:38 CST). Any separately approved candidate must end no later than this point: read VPS UTC just before start, reject if expired, set each monotonic runtime to the remaining seconds minus a safety margin, and set an absolute stop for the candidate units as a second boundary. Do not re-arm for 30 h; expiry must also survive any approved restart. First stop candidate ingress, then backend, and remove only candidate artifacts. Verify the original URL/TLS, no project-state leaks, before/after listeners plus Minecraft status/pong again. Do not bind a second public hostname or announce a new URL without separate authorization.
