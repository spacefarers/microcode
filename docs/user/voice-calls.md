# Voice calls

Talk to Microcode about your threads instead of typing. The voice assistant talks with you while coding agents work in their threads.

## Start a call

1. Add an OpenAI API key in **Settings → Voice** on the environment that runs your agents.
2. Open a thread and press the phone button in the composer. On iPhone, tap the composer first.
3. Allow the microphone and start talking.

The call knows the thread you started it from. Ask what the agent is doing, tell it what to do next, stop it, ask about another thread by name, or start a new one with the same project and model. Threads keep running after you hang up.

When an agent in the call finishes or needs you, the voice says so. Answer approvals and an agent's questions in the app.

The bar at the top shows what was said, with mute and end buttons. The call stays open as you move between threads.

## Cost and privacy

- Audio goes from your device straight to OpenAI. The environment sends OpenAI the thread text the call needs. Your key stays on the environment.
- OpenAI charges for call time and for the model that handles requests. Agents bill as usual.
- A call ends by itself after five minutes in which nobody speaks and no agent in the call is working.
- Messages you send in a call appear in the thread as yours. An agent runs with the permissions its thread already has.
