# Changelog

## 0.1.0

- `/voice` turns on full-duplex voice for the open Pi or omp session; `/voice mute` and `/voice unmute` control the microphone.
- Option+S mutes and unmutes the microphone. `/voice settings` can change the key.
- Spoken requests go to the session in your own words and steer a run that is already going. What you say that isn't a request only reaches the session while it is working. If the session hasn't picked a request up, the voice says that, rather than that work has started.
- A strip above the prompt shows what the voice is doing (listening, hearing you, speaking, session working, muted) and the last thing each of you said. Requests passed to the session start with 🎤.
- The spoken conversation given to the session is one line in the session; expand tool output to read it.
- Sounds the transcript marks, like "[cry]" or "[laughs]", are left out of what is shown and of what the session gets.
- The session gets the spoken conversation, both sides, with your next request or typed message, so it can follow "yeah, do that".
- The voice knows what the session was doing when you turn it on, and what you type while it is on.
- The voice tells you what a run reported, or that it failed. Of a long report it is given the end, where the conclusion is, and it keeps to a sentence or two. It is told everything the session wrote in the run, so a late remark doesn't hide what was done.
- With [`@gotgenes/pi-permission-system`](https://www.npmjs.com/package/@gotgenes/pi-permission-system) installed (Pi only), the voice tells you when the session is waiting for your permission, and the strip shows what for.
- You can answer a permission question aloud: pick `answer` under Permission questions in `/voice settings`, which offers to add `"earpiece"` to that extension's `authorizerChain`. The change applies from the next question, without turning voice off and on. Then a plain "yes" or "no" decides, once. Anything else, silence for half a minute, or a muted microphone leaves the question on screen. Questions about paths outside the project are always answered on screen.
- If you ask to approve something when no permission question is waiting, the voice has the session try again, and the question comes back.
- When the voice answered a request itself without passing it to the session, it is now told that nothing was started, so it passes the request on and does not report a result it never got.
- If OpenAI refuses the voice session (no credit, a bad key), you see why and voice turns off.
- The first `/voice` downloads LiveKit's `lk` if it isn't installed, so there is nothing to set up by hand. A bar above the prompt shows how far the download is.
- `/voice settings` chooses the voice and the model, and saves your OpenAI API key.
- `/voice settings` also chooses the microphone and the speakers from the devices that are connected, and can turn echo cancellation off for headphones.
- Voice shuts down if Pi or omp crashes, instead of leaving the microphone on.
