import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createTable, flexRender, getCoreRowModel } from "@tanstack/react-table";

import type { LogEntry } from "@/lib/types/logs";

import i18n from "@/lib/i18n";

import { createColumns, getMessage, safeguardStageLabel } from "./columns";

describe("metadata cells", () => {
	it.each([
		[[{ id: "item_audio", index: 0 }], "item_audio"],
		[{ nested: { id: "item_audio" } }, "nested"],
		[false, "false"],
		[0, "0"],
		["custom value", "custom value"],
		[null, "-"],
		[undefined, "-"],
	])("renders JSON metadata safely: %j", (value, expected) => {
		const log = { id: "log", metadata: { realtime_input_items: value } } as unknown as LogEntry;
		const table = createTable({
			data: [log],
			columns: createColumns(() => {}, false, ["realtime_input_items"]),
			getCoreRowModel: getCoreRowModel(),
			state: {},
			onStateChange: () => {},
			renderFallbackValue: null,
		});
		const cell = table
			.getRowModel()
			.rows[0].getAllCells()
			.find((cell) => cell.column.id === "metadata_realtime_input_items")!;
		expect(renderToStaticMarkup(flexRender(cell.column.columnDef.cell, cell.getContext()))).toContain(expected);
	});
});

describe("getMessage", () => {
	it("translates preview placeholders after a language change and leaves real text alone", async () => {
		const storedTool = { object: "chat.completion", list_preview: "Calling Tool..." } as unknown as LogEntry;
		const storedReasoning = { object: "chat.completion", list_preview: "Reasoning..." } as unknown as LogEntry;
		const computedTool = {
			object: "chat.completion",
			input_history: [{ role: "tool", content: "25" }],
		} as unknown as LogEntry;
		const realText = { object: "chat.completion", list_preview: "Calling Tool... is my sentence" } as unknown as LogEntry;
		try {
			await i18n.changeLanguage("zh-CN");
			expect(getMessage(storedTool)).toBe("调用工具中...");
			expect(getMessage(storedReasoning)).toBe("推理中...");
			expect(getMessage(computedTool)).toBe("调用工具中...");
			expect(getMessage(realText)).toBe("Calling Tool... is my sentence");
			await i18n.changeLanguage("en");
			expect(getMessage(storedTool)).toBe("Calling Tool...");
			expect(getMessage(storedReasoning)).toBe("Reasoning...");
		} finally {
			await i18n.changeLanguage("en");
		}
	});

	it("translates realtime labels after a language change while preserving message and tool content", async () => {
		const log = {
			object: "realtime.turn",
			input_history: [
				{ role: "tool", content: '{"result":"unchanged"}' },
				{ role: "user", content: "hello <world>" },
			],
			output_message: {
				role: "assistant",
				content: "Hello!",
				tool_calls: [{ function: { name: "get_weather", arguments: '{"city":"Paris"}' } }],
			},
		} as unknown as LogEntry;
		try {
			await i18n.changeLanguage("zh-CN");
			expect(getMessage(log)).toBe(
				'工具结果：{"result":"unchanged"}\n用户：hello <world>\n助手工具调用：get_weather({"city":"Paris"})\n助手：Hello!',
			);
			await i18n.changeLanguage("en");
			expect(getMessage(log)).toBe(
				'Tool Result: {"result":"unchanged"}\nUser: hello <world>\nAssistant Tool Call: get_weather({"city":"Paris"})\nAssistant: Hello!',
			);
		} finally {
			await i18n.changeLanguage("en");
		}
	});

	it("shows N/A for a successful model retrieve, which has no message body", () => {
		const log = { object: "model_retrieve", status: "success" } as unknown as LogEntry;

		expect(getMessage(log)).toBe("N/A");
	});

	it("keeps the error summary for a failed model retrieve", () => {
		const log = {
			object: "model_retrieve",
			status: "error",
			content_summary: "invalid model: path delimiters and percent-encoding are not allowed",
		} as unknown as LogEntry;

		expect(getMessage(log)).toBe("invalid model: path delimiters and percent-encoding are not allowed");
	});

	it("returns EI realtime text from input history", () => {
		const log = {
			object: "realtime.turn",
			input_history: [
				{
					role: "user",
					content: [{ type: "text", text: "hello from the browser" }],
				},
			],
		} as unknown as LogEntry;

		expect(getMessage(log)).toBe("User: hello from the browser");
	});

	it("returns LM realtime text from output message", () => {
		const log = {
			object: "realtime.turn",
			input_history: [],
			output_message: {
				role: "assistant",
				content: [{ type: "text", text: "hello from the model" }],
			},
		} as unknown as LogEntry;

		expect(getMessage(log)).toBe("Assistant: hello from the model");
	});
	it("returns split realtime text when both user and assistant are present", () => {
		const log = {
			object: "realtime.turn",
			input_history: [
				{
					role: "user",
					content: [{ type: "text", text: "who are you?" }],
				},
			],
			output_message: {
				role: "assistant",
				content: [{ type: "text", text: "I am the assistant." }],
			},
		} as unknown as LogEntry;

		expect(getMessage(log)).toBe("User: who are you?\nAssistant: I am the assistant.");
	});

	it("returns split realtime text including tool output", () => {
		const log = {
			object: "realtime.turn",
			input_history: [
				{
					role: "tool",
					content: [{ type: "text", text: '{"nextResponse":"tool result"}' }],
				},
				{
					role: "user",
					content: [{ type: "text", text: "who are you?" }],
				},
			],
			output_message: {
				role: "assistant",
				content: [{ type: "text", text: "I am the assistant." }],
			},
		} as unknown as LogEntry;

		expect(getMessage(log)).toBe('Tool Result: {"nextResponse":"tool result"}\nUser: who are you?\nAssistant: I am the assistant.');
	});

	it("returns realtime assistant tool calls from output message", () => {
		const log = {
			object: "realtime.turn",
			input_history: [
				{
					role: "user",
					content: [{ type: "text", text: "show me a pastel palette" }],
				},
			],
			output_message: {
				role: "assistant",
				tool_calls: [
					{
						function: {
							name: "display_color_palette",
							arguments: '{"theme":"pastel"}',
						},
					},
				],
			},
		} as unknown as LogEntry;

		expect(getMessage(log)).toBe('User: show me a pastel palette\nAssistant Tool Call: display_color_palette({"theme":"pastel"})');
	});

	it("returns list_preview over content_summary when both are present", () => {
		const log = {
			object: "response.stream",
			list_preview: "预览优先",
			content_summary: "已根据参考图生成",
			responses_input_history: [
				{ role: "user", content: "生成两张图像" },
				{ type: "custom_tool_call_output", call_id: "call_1", output: "Script completed Wall time 53.3 seconds" },
			],
			responses_output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "应被预览覆盖" }] }],
		} as unknown as LogEntry;

		expect(getMessage(log)).toBe("预览优先");
	});

	it("falls back to content_summary when agent turn has no assistant text output", () => {
		const log = {
			object: "response.stream",
			content_summary: "补全这个女角色的全身三视图",
			responses_input_history: [
				{ role: "user", content: "补全这个女角色的全身三视图" },
				{ type: "function_call_output", call_id: "call_1", output: "No content" },
			],
			responses_output: [{ type: "function_call", name: "exec", call_id: "call_2" }],
		} as unknown as LogEntry;

		expect(getMessage(log)).toBe("补全这个女角色的全身三视图");
	});

	it("prepends reasoning snippet when same last input but different reasoning", () => {
		// 推理回退统一占位：两行末条输入相同、reasoning 不同时均返回固定占位，不泄漏摘要
		const makeLog = (reasoningText: string) =>
			({
				object: "chat.completion",
				input_history: [{ role: "user", content: "我将按同一材质生成三视图" }],
				output_message: {
					role: "assistant",
					content: "",
					reasoning: reasoningText,
					tool_calls: [{ function: { name: "exec", arguments: "{}" } }],
				},
			}) as unknown as LogEntry;

		const first = getMessage(makeLog("**Processing image reference**"));
		const second = getMessage(makeLog("**Considering image generation**"));

		expect(first).toBe("Reasoning...");
		expect(second).toBe("Reasoning...");
		expect(first).toBe(second);
	});

	it("ignores empty reasoning and falls back to last input", () => {
		const log = {
			object: "chat.completion",
			input_history: [{ role: "user", content: "补全三视图" }],
			output_message: {
				role: "assistant",
				content: "",
				tool_calls: [{ function: { name: "exec", arguments: "{}" } }],
			},
		} as unknown as LogEntry;

		expect(getMessage(log)).toBe("补全三视图");
	});

	it("returns list_preview for responses requests", () => {
		const log = {
			object: "response.stream",
			list_preview: "preview",
			content_summary: "hi",
			responses_input_history: [{ role: "user", content: "hello" }],
			responses_output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "应被预览覆盖" }] }],
		} as unknown as LogEntry;

		expect(getMessage(log)).toBe("preview");
	});

	it("falls back to content_summary when list_preview is empty or absent", () => {
		const makeLog = (list_preview?: string) =>
			({
				object: "response.stream",
				list_preview,
				content_summary: "全量摘要回退",
				responses_input_history: [{ role: "user", content: "hello" }],
				responses_output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "应被摘要覆盖" }] }],
			}) as unknown as LogEntry;

		expect(getMessage(makeLog(""))).toBe("全量摘要回退");
		expect(getMessage(makeLog("   "))).toBe("全量摘要回退");
		expect(getMessage(makeLog(undefined))).toBe("全量摘要回退");
	});
	it("returns current assistant output when last chat input is a tool message", () => {
		const log = {
			object: "chat.completion",
			input_history: [
				{ role: "user", content: "what is the weather?" },
				{ role: "tool", content: "sunny", tool_call_id: "call_1" },
			],
			output_message: { role: "assistant", content: "It is sunny." },
		} as unknown as LogEntry;

		expect(getMessage(log)).toBe("It is sunny.");
	});

	it("returns final assistant output for chat requests", () => {
		const log = {
			object: "chat.completion",
			input_history: [{ role: "user", content: "what is the weather?" }],
			output_message: { role: "assistant", content: "It is sunny." },
		} as unknown as LogEntry;

		expect(getMessage(log)).toBe("It is sunny.");
	});

	it("returns prompt for image edit requests", () => {
		const log = {
			object: "image_edit",
			image_edit_input: { prompt: "把背景换成海边", images: [{ image: null }] },
		} as unknown as LogEntry;

		expect(getMessage(log)).toBe("把背景换成海边");
	});

	it("falls back to last human chat input when output has no text", () => {
		const log = {
			object: "chat.completion",
			input_history: [
				{ role: "user", content: "what is the weather?" },
				{ role: "tool", content: "sunny", tool_call_id: "call_1" },
			],
			output_message: { role: "assistant", tool_calls: [{ function: { name: "get_weather", arguments: "{}" } }] },
		} as unknown as LogEntry;

		expect(getMessage(log)).toBe("what is the weather?");
	});

	it("shows the tool placeholder when the last input is an assistant tool call", () => {
		const log = {
			object: "chat.completion",
			input_history: [
				{ role: "system", content: "You are an agent." },
				{
					role: "assistant",
					tool_calls: [{ function: { name: "AskUserQuestion", arguments: '{"q":"amend?"}' } }],
				},
			],
		} as unknown as LogEntry;

		expect(getMessage(log)).toBe("Calling Tool...");
	});

	it("falls back to the content summary when the last input has no text", () => {
		const log = {
			object: "chat.completion",
			input_history: [{ role: "assistant", content: [{ type: "image_url", image_url: { url: "x" } }] }],
			content_summary: "25\nexit=0",
		} as unknown as LogEntry;

		expect(getMessage(log)).toBe("25\nexit=0");
	});

	it("shows the tool placeholder for a responses function_call", () => {
		const log = {
			object: "response",
			responses_input_history: [{ type: "function_call", call_id: "c1", name: "Bash", arguments: '{"cmd":"ls"}' }],
		} as unknown as LogEntry;

		expect(getMessage(log)).toBe("Calling Tool...");
	});

	it("shows the tool placeholder for a responses function_call with empty string content", () => {
		const log = {
			object: "response",
			responses_input_history: [{ type: "function_call", call_id: "c1", content: "", name: "Bash", arguments: "{}" }],
		} as unknown as LogEntry;

		expect(getMessage(log)).toBe("Calling Tool...");
	});

	it("falls back to the content summary when a responses item has empty string content", () => {
		const log = {
			object: "response",
			responses_input_history: [{ type: "message", role: "user", content: "" }],
			content_summary: "latest tool result",
		} as unknown as LogEntry;

		expect(getMessage(log)).toBe("latest tool result");
	});

	it("falls back to the content summary when a function_call_output array has no text", () => {
		const log = {
			object: "response",
			responses_input_history: [
				{ type: "function_call_output", call_id: "c1", output: [{ type: "input_image", image_url: "data:image/png;base64,AA" }] },
			],
			content_summary: "screenshot taken",
		} as unknown as LogEntry;

		expect(getMessage(log)).toBe("screenshot taken");
	});

	// The cases below pin the same precedence as BuildInputContentSummary in
	// framework/logstore/payload.go: last user text, then the latest tool result
	// or tool call, so full-history rows match hybrid content_summary rows.
	it("prefers the last user text over a trailing assistant tool call", () => {
		const log = {
			object: "chat.completion",
			input_history: [
				{ role: "user", content: "what's the weather?" },
				{ role: "assistant", tool_calls: [{ function: { name: "get_weather", arguments: '{"city":"Paris"}' } }] },
			],
		} as unknown as LogEntry;

		expect(getMessage(log)).toBe("what's the weather?");
	});

	it("prefers the last user text over a trailing tool result", () => {
		const log = {
			object: "chat.completion",
			input_history: [
				{ role: "user", content: "add 12 and 13" },
				{ role: "assistant", tool_calls: [{ function: { name: "add", arguments: '{"a":12,"b":13}' } }] },
				{ role: "tool", content: "25" },
			],
		} as unknown as LogEntry;

		expect(getMessage(log)).toBe("add 12 and 13");
	});

	it("shows the latest assistant reply when it is newer than the last user text", () => {
		const log = {
			object: "chat.completion",
			input_history: [
				{ role: "user", content: "first question" },
				{ role: "assistant", content: "first answer" },
			],
		} as unknown as LogEntry;

		expect(getMessage(log)).toBe("first answer");
	});

	it("shows the tool placeholder when the chat history has no user text", () => {
		const log = {
			object: "chat.completion",
			input_history: [
				{ role: "system", content: "You are an agent." },
				{ role: "assistant", tool_calls: [{ function: { name: "add", arguments: '{"a":12,"b":13}' } }] },
				{ role: "tool", content: "25" },
				{ role: "assistant", content: [{ type: "image_url", image_url: { url: "x" } }] },
			],
		} as unknown as LogEntry;

		expect(getMessage(log)).toBe("Calling Tool...");
	});

	it("prefers the last responses user text over a trailing function_call", () => {
		const log = {
			object: "response",
			responses_input_history: [
				{ type: "message", role: "user", content: [{ type: "input_text", text: "list files" }] },
				{ type: "function_call", call_id: "c1", name: "Bash", arguments: '{"cmd":"ls"}' },
			],
		} as unknown as LogEntry;

		expect(getMessage(log)).toBe("list files");
	});

	it("prefers the last responses user text over a trailing function_call_output", () => {
		const log = {
			object: "response",
			responses_input_history: [
				{ type: "message", role: "user", content: "list files" },
				{ type: "function_call", call_id: "c1", name: "Bash", arguments: '{"cmd":"ls"}' },
				{ type: "function_call_output", call_id: "c1", output: "a.txt" },
			],
		} as unknown as LogEntry;

		expect(getMessage(log)).toBe("list files");
	});

	it("shows the latest responses assistant text when it is newer than the last user text", () => {
		const log = {
			object: "response",
			responses_input_history: [
				{ type: "message", role: "user", content: "first question" },
				{ type: "message", role: "assistant", content: "first answer" },
			],
		} as unknown as LogEntry;

		expect(getMessage(log)).toBe("first answer");
	});

	it("shows the tool placeholder for a function_call_output array that has text", () => {
		const log = {
			object: "response",
			responses_input_history: [
				{
					type: "function_call_output",
					call_id: "c1",
					output: [
						{ type: "input_text", text: "before" },
						{ type: "input_image", image_url: "data:image/png;base64,AA" },
						{ type: "input_text", text: "after" },
					],
				},
			],
		} as unknown as LogEntry;

		expect(getMessage(log)).toBe("Calling Tool...");
	});
});

describe("createColumns translations", () => {
	it("uses the current locale when no translator is supplied", async () => {
		try {
			for (const [locale, project] of [
				["en", "Project"],
				["zh-CN", "项目"],
			]) {
				await i18n.changeLanguage(locale);
				const columns = createColumns(() => {});
				expect(columns.find((column) => column.id === "project")?.header).toBe(project);
				expect(columns.some((column) => typeof column.header === "string" && /^(logs|labels)\./.test(column.header))).toBe(false);
			}
		} finally {
			await i18n.changeLanguage("en");
		}
	});
});
describe("safeguard logs", () => {
	function renderCell(id: string, log: Partial<LogEntry>, grouped = false) {
		const entry = { object: "responses_stream", cost: 1, children_cost: 2, ...log } as unknown as LogEntry;
		const table = createTable({
			data: [entry],
			columns: createColumns(() => {}, false, [], {}, grouped),
			getCoreRowModel: getCoreRowModel(),
			state: {},
			onStateChange: () => {},
			renderFallbackValue: null,
		});
		const cell = table
			.getRowModel()
			.rows[0].getAllCells()
			.find((c) => c.column.id === id)!;
		return renderToStaticMarkup(flexRender(cell.column.columnDef.cell, cell.getContext()));
	}
	it("keeps the request type on a classifier row", () => {
		expect(renderCell("request_type", { object: "decisions", safeguards: { stage: 1 } })).toContain("Decisions");
	});
	it("shows only the request type on a reviewed row", () => {
		const html = renderCell("request_type", {
			safeguards: { requested: true, outcome: "not_flagged", tool_uses: { call1: "not_flagged" } },
		});
		expect(html).toContain("Responses Stream");
		expect(html).not.toContain("Not flagged");
		expect(html).not.toContain("<summary");
	});
	it.each([
		[1, "Classification"],
		[2, "Tools Review"],
	])("names stage %s in the nested row", (stage, label) => {
		expect(safeguardStageLabel({ stage }, (key) => i18n.t(key, { ns: "observability" }))).toBe(label);
	});
	it("adds classifier costs only in the grouped view", () => {
		expect(renderCell("cost", { safeguards: { requested: true } }, true)).toContain("$3");
		expect(renderCell("cost", { safeguards: { requested: true } })).toContain("$1");
	});
});