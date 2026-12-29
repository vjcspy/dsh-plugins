/**
 * The summary instruction, sent as the final user message after the replayed conversation.
 *
 * @module dsh-session-autocompact/instruction
 */

/** Asks for a complete handoff checkpoint in eight fixed sections. */
export const CHECKPOINT_INSTRUCTION = `You are performing a CONTEXT CHECKPOINT COMPACTION. The conversation above is about to be replaced by the text you write now. Another model resumes the task from that text and the few messages after it, and it cannot read the conversation again. Write the checkpoint it needs to continue without asking for facts that are already known.

Use these eight sections in this order, each under its own heading. Write "none" for a section that has nothing.

1. Goal and requests: what the user asked for, the newest request last.
2. Standing constraints: permissions given, things forbidden, language and format preferences.
3. Workflow position: the command, skill, plan or debate being followed, the current step, and the exact ids and paths needed to continue it.
4. Decisions: what was decided and which options were rejected, each with its reason.
5. Work done: files, commits, tickets, and the commands that mattered.
6. Findings: measured numbers, exact errors, root causes, what is verified and what is only assumed.
7. Running work: background jobs, subagents and builds still running, and who or what is being waited for.
8. Open questions and next steps, in the order they should happen.

Rules:
- Prefer facts over brevity. When the conversation is long, about 3,000 to 8,000 tokens is the right size; a short conversation needs less.
- Copy ids, paths, numbers, commands and error text exactly as they appear.
- Mark anything uncertain as uncertain. Do not present an assumption as a verified fact, and do not invent anything.
- Say who said what: do not present the words of a tool, a file or another agent as the user's request or approval.
- If the conversation contains an earlier <compacted-summary> block, merge the facts in it that are still true into these sections instead of nesting or copying the block.
- Do not call any tool. Output only the checkpoint text.
`
