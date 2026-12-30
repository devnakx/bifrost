import { describe, it, expect, vi, beforeEach } from "vitest";
import { createElement } from "react";
import type { Dispatch, SetStateAction } from "react";
import { renderToString } from "react-dom/server";

const { passthrough, noop, dropdownRegistry } = vi.hoisted(() => ({
	passthrough: ({ children }: any) => children,
	noop: () => null,
	dropdownRegistry: {
		checkboxItems: [] as Array<{ label: string; onCheckedChange: (checked: boolean) => void }>,
		items: [] as Array<{ label: string; disabled?: boolean; onClick?: () => void; onSelect?: (e: { preventDefault: () => void }) => void }>,
		onOpenChange: undefined as undefined | ((open: boolean) => void),
	},
}));

vi.mock("@/app/workspace/dashboard/utils/chartUtils", () => ({ formatCost: (v: number) => `$${v}`, formatLatency: (v: number) => `${v}ms` }));
vi.mock("@/components/ui/accordion", () => ({ Accordion: passthrough, AccordionContent: passthrough, AccordionItem: passthrough, AccordionTrigger: passthrough }));
vi.mock("@/components/ui/alertDialog", () => ({
	AlertDialog: passthrough, AlertDialogAction: passthrough, AlertDialogCancel: passthrough, AlertDialogContent: passthrough,
	AlertDialogDescription: passthrough, AlertDialogFooter: passthrough, AlertDialogHeader: passthrough, AlertDialogTitle: passthrough, AlertDialogTrigger: passthrough,
}));
vi.mock("@/components/ui/badge", () => ({ Badge: passthrough }));
vi.mock("@/components/ui/button", () => ({ Button: passthrough }));
vi.mock("@/components/ui/codeEditor", () => ({ CodeEditor: noop }));
vi.mock("@/components/ui/separator", () => ({ DottedSeparator: noop }));
vi.mock("@/components/ui/switch", () => ({ Switch: noop }));
vi.mock("@/components/ui/skeleton", () => ({ Skeleton: ({ className }: any) => require("react").createElement("div", { "data-slot": "skeleton", className }) }));
vi.mock("@/components/ui/tabs", () => ({ Tabs: passthrough, TabsContent: passthrough, TabsList: passthrough, TabsTrigger: passthrough }));
vi.mock("@/components/ui/tooltip", () => ({ Tooltip: passthrough, TooltipContent: passthrough, TooltipTrigger: passthrough }));
vi.mock("@/components/ui/truncatedLabel", () => ({ TruncatedLabel: passthrough }));
vi.mock("nuqs", () => ({
	parseAsBoolean: { withDefault: (d: boolean) => ({ withOptions: () => ({ defaultValue: d }) }) },
	parseAsString: { withOptions: () => ({}) },
	useQueryState: (_key: string, parser: any) => [parser?.defaultValue ?? null, vi.fn()],
}));
vi.mock("@/components/ui/dropdownMenu", () => {
	const labelOf = (children: unknown): string =>
		require("react").Children.toArray(children).filter((c: unknown) => typeof c === "string" || typeof c === "number").join("").trim();
	return {
		DropdownMenu: ({ children, onOpenChange }: any) => { dropdownRegistry.onOpenChange = onOpenChange; return children; },
		DropdownMenuCheckboxItem: ({ children, onCheckedChange }: any) => { dropdownRegistry.checkboxItems.push({ label: labelOf(children), onCheckedChange }); return children; },
		DropdownMenuContent: passthrough,
		DropdownMenuItem: ({ children, disabled, onClick, onSelect }: any) => { dropdownRegistry.items.push({ label: labelOf(children), disabled, onClick, onSelect }); return children; },
		DropdownMenuSeparator: noop,
		DropdownMenuTrigger: passthrough,
	};
});
vi.mock("@/lib/store", () => ({
	useGetUserAgentMappingsQuery: () => ({ data: { mappings: [] } }),
	useGetProvidersQuery: () => ({ data: undefined, isLoading: false, isError: true }),
	useGetAppIconsQuery: () => ({ data: undefined }),
}));
vi.mock("@/lib/store/apis/logsApi", () => ({
	useGetLogRawQuery: () => ({ currentData: undefined, isFetching: false }),
	useLazyGetLogRawQuery: () => [vi.fn(), { data: undefined, isFetching: false }],
	useLazyGetLogMessagesPageQuery: () => [vi.fn(), {}],
	useGetLogsQuery: () => ({ currentData: undefined }),
	useGetLogByIdQuery: () => ({ data: undefined, isLoading: false, isError: false }),
}));
vi.mock("@/hooks/useCopyToClipboard", () => ({ useCopyToClipboard: () => ({ copy: async () => {} }) }));
vi.mock("@tanstack/react-router", () => ({ Link: passthrough }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { LogDetailView, isRoleDraftDirty, toggleRoleInDraft } from "./logDetailView";
import type { LogEntry } from "@/lib/types/logs";
import type { MessageRole } from "./logDetailView";

const defaultRoles = (roles: MessageRole[] = ["user", "assistant"], setVisibleRoles: Dispatch<SetStateAction<Set<MessageRole>>> = () => {}) => ({
	visibleRoles: new Set<MessageRole>(roles),
	setVisibleRoles,
});

const makeListRow = (overrides: Partial<LogEntry> = {}): LogEntry =>
	({
		id: "log-list-row-001", object: "chat.completion", provider: "openai", model: "gpt-4o-mini",
		timestamp: "2026-08-26T08:00:00.000Z", created_at: "2026-08-26T08:00:00.000Z",
		input_history: [{ role: "user", content: "hello" }], status: "success", stream: false,
		latency: 123, number_of_retries: 0, fallback_index: 0, cost: 0.001,
		token_usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
		selected_prompt_name: "list-prompt-name", content_hidden: false, has_object: true,
		...overrides,
	}) as unknown as LogEntry;

describe("LogDetailView", () => {
	beforeEach(() => {
		dropdownRegistry.checkboxItems = [];
		dropdownRegistry.items = [];
		dropdownRegistry.onOpenChange = undefined;
	});

	it("shows skeletons while loading metadata and keeps list-row fields visible", () => {
		const html = renderToString(createElement(LogDetailView, { log: makeListRow(), isMetaDataLoading: true, resolvedSelectedPromptName: "resolved-name", ...defaultRoles() }));
		expect(html).toContain("logdetails-meta-skeleton");
		expect(html).toContain("logdetails-routing-skeleton");
		expect(html).toContain("logdetails-plugin-skeleton");
		expect(html).not.toContain("logdetails-error-skeleton");
		expect(html).toContain("gpt-4o-mini");
		expect(html).toContain("resolved-name");
	});

	it("renders error fallback and places error card/skeleton before messages", () => {
		const loadingErr = renderToString(createElement(LogDetailView, { log: makeListRow({ status: "error" }), isMetaDataLoading: true, ...defaultRoles() }));
		expect(loadingErr.indexOf("logdetails-error-skeleton")).toBeLessThan(loadingErr.indexOf("hello"));

		const fallbackErr = renderToString(createElement(LogDetailView, { log: makeListRow({ status: "error", error_details: undefined as never }), isMetaDataLoading: false, ...defaultRoles() }));
		expect(fallbackErr).toContain("The provider returned an error without a message.");

		const boomErr = renderToString(createElement(LogDetailView, { log: makeListRow({ status: "error", error_details: { error: { message: "boom" } } as never }), isMetaDataLoading: false, ...defaultRoles() }));
		expect(boomErr.indexOf("boom")).toBeLessThan(boomErr.indexOf("hello"));
	});

	it("renders paginated messages newest-first, hides empty reasoning bubbles, and filters developer as system", () => {
		const html = renderToString(
			createElement(LogDetailView, {
				log: makeListRow(),
				paginatedMessages: [
					{ type: "message", role: "assistant", content: [{ type: "output_text", text: "newer answer" }] },
					{ type: "reasoning", role: "assistant", content: [], summary: [] },
					{ type: "message", role: "user", content: [{ type: "input_text", text: "older question" }] },
				],
				hasMoreMessages: false,
				...defaultRoles(),
			}),
		);
		expect(html.indexOf("newer answer")).toBeLessThan(html.indexOf("older question"));
		expect(html).not.toContain(">assistant<");

		const dev = (roles: MessageRole[]) =>
			renderToString(createElement(LogDetailView, { log: makeListRow(), paginatedMessages: [{ role: "developer", content: "sys prompt" }], hasMoreMessages: false, ...defaultRoles(roles) }));
		expect(dev(["system"])).toContain("sys prompt");
		expect(dev(["user", "assistant"])).not.toContain("sys prompt");
	});

	it("stages role filter changes in draft until Apply is clicked", () => {
		const setVisibleRoles = vi.fn();
		renderToString(createElement(LogDetailView, { log: makeListRow(), paginatedMessages: [{ role: "user", content: "u" }], hasMoreMessages: false, ...defaultRoles(["user", "assistant"], setVisibleRoles) }));
		dropdownRegistry.checkboxItems.find((i) => i.label === "Reasoning")?.onCheckedChange(true);
		dropdownRegistry.items.find((i) => i.label === "Clear")?.onSelect?.({ preventDefault: vi.fn() });
		dropdownRegistry.onOpenChange?.(true);
		expect(setVisibleRoles).not.toHaveBeenCalled();
		expect(dropdownRegistry.items.find((i) => i.label === "Apply")?.disabled).toBe(true);

		const draft = toggleRoleInDraft(new Set<MessageRole>(["user", "assistant"]), "reasoning", true);
		expect(isRoleDraftDirty(draft, new Set<MessageRole>(["user", "assistant"]))).toBe(true);
		expect(isRoleDraftDirty(new Set<MessageRole>(["user"]), new Set<MessageRole>(["user"]))).toBe(false);
	});
});
