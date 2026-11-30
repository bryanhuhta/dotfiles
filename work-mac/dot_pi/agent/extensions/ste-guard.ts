import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { uuidv7 } from "@earendil-works/pi-ai";
import type {
	AgentBeforeSettleEvent,
	AgentBeforeSettleEventResult,
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";

const STATUS_KEY = "ste-guard";
// Scores below this (0-100) count as "deviates too far" and trigger a rewrite.
const DEFAULT_THRESHOLD = Number(process.env.PI_STE_GUARD_THRESHOLD ?? "70");
// Upper bound on rewrite requests per run, so a stubborn response cannot loop forever.
const MAX_REWRITES = Number(process.env.PI_STE_GUARD_MAX_REWRITES ?? "2");
// Responses shorter than this (characters of prose) are not worth judging.
const MIN_CHARS = Number(process.env.PI_STE_GUARD_MIN_CHARS ?? "280");
// Optional dedicated judge model: PI_STE_GUARD_MODEL="provider/model-id".
const DEFAULT_JUDGE = process.env.PI_STE_GUARD_MODEL ?? "";

// Load the user's STE directives once from the Pi agent directory.
function loadDirectives(): string {
	const base = join(homedir(), ".pi", "agent");
	const parts: string[] = [];
	for (const name of ["AGENTS.md", "simplified-technical-english.md"]) {
		try {
			parts.push(readFileSync(join(base, name), "utf8"));
		} catch {
			// Missing file: fall through with whatever we could read.
		}
	}
	return parts.join("\n\n");
}

function assistantText(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.filter(
			(part): part is { type: string; text: string } =>
				!!part && typeof part === "object" && (part as any).type === "text" && typeof (part as any).text === "string",
		)
		.map((part) => part.text)
		.join("\n")
		.trim();
}

// The last assistant message in the settled context is the output we judge.
function lastAssistantText(messages: readonly any[]): string {
	for (let i = messages.length - 1; i >= 0; i--) {
		const message = messages[i];
		if (message?.role === "assistant") return assistantText(message.content);
	}
	return "";
}

// Strip fenced code so the judge scores prose, not code, and to keep short
// code-only replies below the MIN_CHARS gate.
function proseOnly(text: string): string {
	return text.replace(/```[\s\S]*?```/g, " ").replace(/`[^`]*`/g, " ");
}

type Verdict = { score: number; verdict: "ok" | "revise"; issues: string[] };

function parseVerdict(raw: string): Verdict | null {
	const match = raw.match(/\{[\s\S]*\}/);
	if (!match) return null;
	try {
		const parsed = JSON.parse(match[0]);
		const score = Number(parsed.score);
		if (!Number.isFinite(score)) return null;
		const issues = Array.isArray(parsed.issues) ? parsed.issues.map(String).slice(0, 8) : [];
		return { score, verdict: parsed.verdict === "revise" ? "revise" : "ok", issues };
	} catch {
		return null;
	}
}

export default function (pi: ExtensionAPI) {
	const directives = loadDirectives();
	let rewrites = 0;
	let warnedNoModel = false;

	let enabled = true;
	let threshold = Number.isFinite(DEFAULT_THRESHOLD) ? DEFAULT_THRESHOLD : 70;
	// undefined => use the session model; otherwise "provider/model-id".
	let judgeRef: string | undefined = DEFAULT_JUDGE || undefined;
	let lastVerdict: (Verdict & { rewritten: boolean }) | null = null;

	if (!directives.trim()) {
		// Nothing to enforce against; stay dormant.
		return;
	}

	const refreshStatus = (ctx: ExtensionContext) => {
		if (!ctx.hasUI) return;
		if (!enabled) {
			ctx.ui.setStatus(STATUS_KEY, "STE off");
			return;
		}
		if (!lastVerdict) {
			ctx.ui.setStatus(STATUS_KEY, `STE ≥${threshold}`);
			return;
		}
		const mark = lastVerdict.rewritten ? "✎" : lastVerdict.verdict === "ok" ? "✓" : "!";
		ctx.ui.setStatus(STATUS_KEY, `STE ${mark} ${lastVerdict.score}/${threshold}`);
	};

	// Resolve the judge model: a configured dedicated model if it has auth,
	// otherwise the session model.
	const resolveJudge = (ctx: ExtensionContext) => {
		if (judgeRef) {
			const slash = judgeRef.indexOf("/");
			if (slash > 0) {
				const model = ctx.modelRegistry.find(judgeRef.slice(0, slash), judgeRef.slice(slash + 1));
				if (model && ctx.modelRegistry.hasConfiguredAuth(model)) return model;
			}
		}
		return ctx.model;
	};

	pi.on("agent_start", () => {
		rewrites = 0;
	});

	const judge = async (ctx: ExtensionContext, output: string): Promise<Verdict | null> => {
		const model = resolveJudge(ctx);
		if (!model) {
			if (ctx.hasUI && !warnedNoModel) {
				ctx.ui.notify("STE guard: no active model to evaluate output", "warning");
				warnedNoModel = true;
			}
			return null;
		}

		const systemPrompt = [
			"You are a strict editor that scores an AI assistant's reply against the writing directives below.",
			"Judge only the prose. Ignore code, commands, file paths, logs, and tables.",
			"These directives are a clarity reference, not a demand to rewrite everything in controlled English.",
			"Flag only clear, meaningful deviations: passive voice where the agent is known, Latin abbreviations",
			"(e.g./i.e./etc.), semicolons, run-on or ambiguous sentences past the length limits, a dropped",
			'"that" that creates ambiguity, ambiguous pronouns, inconsistent terminology, or multi-word nouns',
			"longer than three words. Do not penalize a normal, clear, direct answer.",
			"",
			"Return ONLY a JSON object, no prose, shaped exactly like:",
			'{"score": <0-100 integer>, "verdict": "ok"|"revise", "issues": ["short issue", ...]}',
			`Use "revise" only when the reply deviates far enough to hurt clarity (score below ${threshold}).`,
			"",
			"<directives>",
			directives,
			"</directives>",
		].join("\n");

		const context = {
			messages: [
				{
					role: "user" as const,
					content: [{ type: "text" as const, text: `<reply>\n${output}\n</reply>` }],
					timestamp: Date.now(),
				},
			],
			systemPrompt,
		};

		try {
			const response = await ctx.modelRegistry.complete(model, context as any, {
				reasoningEffort: "low",
				cacheRetention: "none",
				sessionId: uuidv7(),
			} as any);
			return parseVerdict(assistantText(response.content));
		} catch (error) {
			if (ctx.hasUI) {
				ctx.ui.notify(`STE guard: evaluation failed: ${(error as Error).message}`, "warning");
			}
			return null;
		}
	};

	pi.on(
		"agent_before_settle",
		async (event: AgentBeforeSettleEvent, ctx: ExtensionContext): Promise<AgentBeforeSettleEventResult | void> => {
			if (!enabled) return;
			if (event.outcome !== "completed" || !event.context.canContinue) return;
			if (ctx.hasPendingMessages()) return;
			if (rewrites >= MAX_REWRITES) return;

			const output = lastAssistantText(event.context.contextMessages);
			if (!output) return;
			if (proseOnly(output).trim().length < MIN_CHARS) return;

			const verdict = await judge(ctx, output);
			if (!verdict) return;

			const willRewrite = verdict.verdict === "revise" && verdict.score < threshold;
			lastVerdict = { ...verdict, rewritten: willRewrite };
			refreshStatus(ctx);
			if (!willRewrite) return;

			rewrites += 1;
			if (ctx.hasUI) {
				ctx.ui.notify(`STE guard: rewriting reply (score ${verdict.score}/${threshold})`, "info");
			}

			const issues = verdict.issues.length
				? verdict.issues.map((issue) => `- ${issue}`).join("\n")
				: "- The reply drifts from the simplified-english directives.";

			const instruction = [
				`Your previous reply scored ${verdict.score}/100 against the required simplified-english`,
				"writing directives, below the acceptance bar. Rewrite that reply so it complies.",
				"Keep the same facts, intent, and any code unchanged. Fix only the writing.",
				"",
				"Problems to fix:",
				issues,
				"",
				"Apply the directives: active voice, one instruction per sentence, short sentences,",
				'consistent terminology, keep "that", no Latin abbreviations, no semicolons, and multi-word',
				"nouns of three words or fewer. Reply with only the corrected message.",
			].join("\n");

			return {
				entries: [
					{
						type: "custom_message",
						customType: "ste-guard-rewrite",
						content: instruction,
						display: true,
					},
				],
				continue: true,
			};
		},
	);

	pi.registerCommand("ste-guard", {
		description: "Control the simplified-english output guard (on|off|threshold <n>|model <provider/id|default>|status)",
		handler: async (args, ctx) => {
			const [sub, ...rest] = args.trim().split(/\s+/).filter(Boolean);
			const arg = rest.join(" ");

			switch ((sub ?? "status").toLowerCase()) {
				case "on":
					enabled = true;
					ctx.ui.notify("STE guard enabled", "info");
					break;
				case "off":
					enabled = false;
					ctx.ui.notify("STE guard disabled", "info");
					break;
				case "threshold": {
					const value = Number(arg);
					if (!Number.isFinite(value) || value < 0 || value > 100) {
						ctx.ui.notify("Usage: /ste-guard threshold <0-100>", "warning");
						break;
					}
					threshold = value;
					ctx.ui.notify(`STE guard threshold set to ${threshold}`, "info");
					break;
				}
				case "model": {
					if (!arg || arg.toLowerCase() === "default" || arg.toLowerCase() === "session") {
						judgeRef = undefined;
						ctx.ui.notify("STE guard will judge with the session model", "info");
						break;
					}
					const slash = arg.indexOf("/");
					if (slash <= 0) {
						ctx.ui.notify("Usage: /ste-guard model <provider/model-id|default>", "warning");
						break;
					}
					const model = ctx.modelRegistry.find(arg.slice(0, slash), arg.slice(slash + 1));
					if (!model) {
						ctx.ui.notify(`Model not found: ${arg}`, "warning");
						break;
					}
					if (!ctx.modelRegistry.hasConfiguredAuth(model)) {
						ctx.ui.notify(`No configured auth for ${arg}`, "warning");
						break;
					}
					judgeRef = arg;
					ctx.ui.notify(`STE guard judge model set to ${arg}`, "info");
					break;
				}
				case "status":
				default: {
					const lines = [
						`STE guard: ${enabled ? "on" : "off"}`,
						`threshold: ${threshold} (rewrite below this)`,
						`judge model: ${judgeRef ?? "session model"}`,
						`max rewrites/run: ${MAX_REWRITES}`,
					];
					if (lastVerdict) {
						lines.push(
							`last: score ${lastVerdict.score}, verdict ${lastVerdict.verdict}` +
								(lastVerdict.rewritten ? " (rewritten)" : ""),
						);
						if (lastVerdict.issues.length) lines.push(`issues: ${lastVerdict.issues.join("; ")}`);
					} else {
						lines.push("last: no reply judged yet");
					}
					ctx.ui.notify(lines.join("\n"), "info");
					break;
				}
			}
			refreshStatus(ctx);
		},
	});

	pi.on("session_start", (_event, ctx) => {
		refreshStatus(ctx);
	});
}
