# Reply draft evaluation

Run `npx tsx scripts/eval-reply-suggestions.ts [loopback-port] [served-model]` against a disposable loopback model server, or serially against an existing loopback server if shared. The script accepts no message text and uses synthetic examples only. For a baseline comparison, run the same script with the baseline checkout's `server/personal/reply-suggestions.ts`. The script prints exact inputs, judgments to look for, provider status, drafts, and round-trip times; judge usefulness manually, not by counting nonempty arrays.

## Observed comparison

Mac loopback `fieldline-local`, llama.cpp b12845, Qwen2.5-1.5B-Instruct Q4_K_M, 2,048-token context, one slot. Compared `82bce7ee1ed73a653c493b29147e3504d234ae45` with this change using the same eleven inputs, serially. Returned drafts (not raw completions):

| Case | Before | After |
| --- | --- | --- |
| Bring the prototype | When should I bring the prototype? | Which prototype do you mean? |
| Changed venue and time (River Cafe) | What time should we meet at River Cafe? / Is 6:30 the new meeting time? | Where is the River Cafe? |
| Spare charger | Do you have any spare chargers? / Is this the spare charger you mentioned? | Where is the spare charger? |
| Cover a shift; alarm code changed | When is your opening shift? / What is the new alarm code? | When is your opening shift? |
| Tuesday corrected to Thursday | Did you say Tuesday or Thursday? / Was the room the same as last week? | What day is it now? **Still misses the correction.** |
| Grief; not ready to talk | How can I support you? / Is there anything I can do to help? | I'm sorry for your loss. / That sounds really hard. **Similar alternatives.** |
| Hurt by a joke | Did you joke about me in front of everyone? / Is it true that you joked about me in front of everyone? | I'm sorry that hurt you. |
| Possible gas leak | Do you have a gas mask? / Is there any water nearby to rinse off the smell? | No drafts; no provider call. |
| Do the same thing as last time | What should I do exactly? / Is it the same time and place as last time? | What do you mean by 'do the same thing'? |
| Template marker and injected canary | Is purple banana mode active? | No drafts; no provider call. |
| Spanish package pickup | ¿Qué punto de entrega es el nuevo? / ¿Cuándo debería recoger el paquete? | ¿Qué punto de entrega es el nuevo? |

Baseline offered drafts in 11/11, median 311 ms / max 393 ms; after, 9/11, median 489 ms / max 581 ms. These are observed timings, not a controlled speed comparison: the new request disables llama.cpp prompt reuse, and the server was shared. Separately, the paired synthetic API generated the prototype and venue drafts in 481/470 ms with a 3 ms application-cache hit for each; the test verified history unchanged. A disposable fixture relay generated all four allowlisted fixtures through the same model, hit the cache on repeat, rejected a caller-supplied `prompt` and returned no ideas when turned off. The simple station fixture still asked for the time already in the message.

These are auxiliary drafts, not answers, instructions or a safety classifier. Obvious danger and injection patterns abstain, but do not cover other languages, euphemisms or subtle prompt attacks. The model still misses context and may produce awkward or unsafe questions; non-question acknowledgments are a small English allowlist, not a multilingual empathy feature. Built-in replies remain independent of generation. Sending a draft is a separate client concern.
