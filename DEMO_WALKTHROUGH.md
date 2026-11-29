# Fieldline demo walkthrough

Start the [local synthetic demo](README.md#try-it-locally). The display normally pairs itself. If you see **Tap to connect this display**, tap for a six-digit code, then tap again to approve the demo. That second tap is only available in the demo; a real account needs [owner approval](docs/account-linking.md#private-single-owner-live-mode).

1. **Preview a chat.** In Chats, swipe between Maya and Build night. The preview shows the selected conversation’s unread count and last message. Tap Maya to open her thread.
2. **Read and reply.** Swipe between messages to move the focus. Tap an incoming message to see a suggested reply. Swipe for another idea; double tap to go back without sending. Open the reply again, review the exact text, wait for **Send now** to become active, then tap. The reply and synthetic receipt appear in the thread.
3. **Check a source.** Return to Chats and open Catch-up. Select the Build night change card, open it, then tap to jump to the original message.
4. **Try dictation (optional).** With [offline speech configured](deploy/preview/DICTATION.md), hold on a message or choose **Dictate with this device** in the browser mirror. Allowing access does not start the microphone; begin recording separately. Finish to open a draft for that message. Review and send are separate steps. In live dictation, cancelling discards the new draft but cannot recall audio already sent to the server.

In the local demo, every chat, reply, pairing approval, and receipt is synthetic. The [simulator video](docs/media/fieldline-glasses-demo.mp4) and [dictation test records](docs/dictation-verification.md) do not show a real Telegram delivery or physical glasses.
