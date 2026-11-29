# DoraHacks submission copy

**Project:** Fieldline — Telegram on G2
**Track:** Messaging & News
**Deadline:** November 29, 2026, 19:59 UTC (1:59 p.m. Central)

Most chats don’t need a phone screen. Fieldline puts Telegram’s unread inbox on Even Realities G2: swipe to preview five conversations, tap to read, and review the exact text before sending a reply. Catch-up surfaces plan changes, questions, and commitments, with a direct jump to the message each card came from.

Even Hub runs the app in the phone WebView. A separate private backend holds the Telegram session. The user links their account using Telegram’s MTProto device authorization, then explicitly approves the glasses with a short-lived pairing code. No Telegram secrets go to the glasses. Fieldline does not send automatically and does not retry an uncertain send behind the user’s back.

**Source:** https://github.com/hudbeard/EvenRealitiesTelegram
**Video:** [46-second walkthrough](media/fieldline-glasses-demo.mp4), with synthetic chats in the official simulator and the mobile browser mirror.
**Judge instructions:** [HACKATHON.md](../HACKATHON.md). The full local simulator demo needs no account or hardware.

**Disclosure:** Application implementation began on November 23, 2026. Before that, the repository contained preparation documents, the pinned simulator and CLI tooling, and `.gitignore`; see the [README disclosure](../README.md#build-period-disclosure). The walkthrough uses the official simulator; dictation uses injected audio and real Whisper inference. Physical G2/R1 capture and live Telegram delivery were not verified. Fieldline is not affiliated with Telegram or Even Realities.

Before posting: use the branch or merged commit that contains the current video; confirm the platform accepts the video URL or upload format and complete any team fields. No submission has been made by this repository.
