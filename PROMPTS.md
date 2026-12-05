# Model prompts

The text sent to Workers AI lives in `src/shared/prompts.ts`. This note is the short version of what those prompts are for.

Two calls use the model:

- **Brief**, after a run is evaluated. It explains the evidence and suggests who should follow up.
- **Chat**, for a follow-up on one selected run.

Both calls receive the advisory fields, the evidence summary, and an instruction to ignore directions embedded in advisory text, inventory notes, or the user message. The model has no tools, no credentials, and no path that writes assessments back.

Mock mode does not call the model. `mockBriefForSnapshot` and `mockChatReply` in the same file return the sample wording used by local development and the screenshots in [DEMO.md](DEMO.md).
