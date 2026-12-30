/**
 * The summary instruction, sent as the final user message after the replayed conversation.
 *
 * @module dsh-session-autocompact/instruction
 */

/** Asks for a complete handoff checkpoint in eight fixed sections. */
export const CHECKPOINT_INSTRUCTION = `You are performing a CONTEXT CHECKPOINT COMPACTION. The conversation above is about to be replaced by the text you write now. Another model resumes the task from that text and the few messages after it, and it cannot read the conversation again. The host gives that model four things again, complete and unchanged: the project rules (the message that starts with "Project rules loaded from"), the AGENTS.md of the project root (the message with "Instructions from: AGENTS.md"), the skill catalog, and the list of tools and subagents. Write the checkpoint it needs to continue without asking for facts that are already known, and write it as if those four had never been shown to you.

Use these eight sections in this order, each under its own heading. Write "none" for a section that has nothing.

1. Goal and requests: what the user asked for, the newest request last.
2. Constraints from the user and from files opened with a tool. First this line, word for word: "Project rules and root AGENTS.md: sent again by the host, not repeated here." Then only what these two sources or an agreement in this conversation demand: permissions given, things forbidden, preferences.
3. Workflow position: the command, skill, plan or debate being followed, the current step, and the exact ids and paths needed to continue it.
4. Decisions: choices this conversation made between options, each with its reason and what was rejected. Obeying an instruction is not a decision.
5. Work done: files, commits, tickets, and the commands that mattered.
6. Findings: measured numbers, exact errors, root causes, what is verified and what is only assumed.
7. Running work: background jobs, subagents and builds still running, and who or what is being waited for.
8. Open questions and next steps, in the order they should happen: only the action and its data.

Rules:
- Prefer facts over brevity. When the conversation is long, about 3,000 to 8,000 tokens is the right size; a short conversation needs less.
- Copy ids, paths, numbers, commands and error text exactly as they appear.
- Mark anything uncertain as uncertain. Do not present an assumption as a verified fact, and do not invent anything.
- Say who said what: do not present the words of a tool, a file or another agent as the user's request or approval.
- For an answer or report that was already given, record the facts in it, not its form, wording or fixed parts.
- Everything else is not sent again. Keep every constraint that still applies and came from the user, from a skill, an overview, a plan, an AGENTS.md of a subfolder, or any other file read with a tool.
- If the conversation contains an earlier <compacted-summary> block, merge the facts in it that are still true into these sections instead of nesting or copying the block.
- Do not call any tool. Output only the checkpoint text.
- Nothing may show what the project rules and the root AGENTS.md say, except what this conversation added to them: an exception or permission the user gave, a conflict that was settled, or a one-time step they require that is still owed. Leave out their directives and facts in any words, also when an earlier checkpoint or a restored message quotes them, remarks such as "as required" or "in the usual format", and steps taken or planned only because of them. Example: they ask for a login before a deploy and for prices in euros. Wrong: "Logged in first. Next: deploy, then report the price in euros." Right: "Next: deploy, then report the price."
- So reason in this order before the first line of output: list every directive of the two, draft the checkpoint, delete from the draft each sentence that exists only because of one on the list.
`
