import { SheetNavigationButtons } from "@/components/sheetNavigationButtons";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { useSheetNavigation } from "@/hooks/useSheetNavigation";
import { logsApi, useGetLogByIdQuery, useGetLogMessagesInfiniteQuery } from "@/lib/store/apis/logsApi";
import { useGetPromptQuery } from "@/lib/store/apis/promptsApi";
import { useAppDispatch } from "@/lib/store/hooks";
import { pollWhileVisible } from "@/lib/store/polling";
import type { LogEntry } from "@/lib/types/logs";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { LogDetailView, type MessageRole } from "./logDetailView";

interface LogDetailSheetProps {
	log: LogEntry | null;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	handleDelete?: (log: LogEntry) => void;
	onNavigate?: (direction: "prev" | "next") => void;
	hasPrev?: boolean;
	hasNext?: boolean;
	canReveal?: boolean;
	onViewSession?: (sessionId: string, logId: string) => void;
	onFilterByParentRequestId?: (parentRequestId: string) => void;
	onFilterBySessionId?: (sessionId: string) => void;
	onOpenLog?: (logId: string) => void;
}

// Stop polling after this many consecutive failed detail fetches so a deleted or
// unreachable log does not trigger indefinite 2s requests while the sheet stays open.
const MAX_ERROR_POLL_ATTEMPTS = 3;

export function LogDetailSheet({
	log,
	open,
	onOpenChange,
	handleDelete,
	onNavigate,
	hasPrev = false,
	hasNext = false,
	canReveal = false,
	onViewSession,
	onFilterByParentRequestId,
	onFilterBySessionId,
	onOpenLog,
}: LogDetailSheetProps) {
	const { t } = useTranslation("observability");
	const { t: tCommon } = useTranslation("common");
	const dispatch = useAppDispatch();
	const [pollingInterval, setPollingInterval] = useState(0);
	const [errorRetries, setErrorRetries] = useState(0);
	// Whether the last request that settled failed. RTK clears isError while a retry is pending,
	// so the outcome is kept here and only changes when a request settles.
	const [lastRequestFailed, setLastRequestFailed] = useState(false);
	const lastErrorRequestIdRef = useRef<string | undefined>(undefined);
	const {
		data: fullLog,
		isLoading,
		isFetching,
		isError,
		requestId,
		refetch,
	} = useGetLogByIdQuery(log ? { id: log.id, timestamp: log.timestamp } : "", {
		skip: !open || !log?.id,
		...pollWhileVisible(pollingInterval),
	});

	useEffect(() => {
		setErrorRetries(0);
		setLastRequestFailed(false);
		lastErrorRequestIdRef.current = undefined;
	}, [log?.id, open]);

	useEffect(() => {
		if (isFetching) return;
		if (!isError) {
			setErrorRetries(0);
			setLastRequestFailed(false);
			lastErrorRequestIdRef.current = undefined;
			return;
		}
		setLastRequestFailed(true);
		if (requestId && lastErrorRequestIdRef.current !== requestId) {
			lastErrorRequestIdRef.current = requestId;
			setErrorRetries((count) => count + 1);
		}
	}, [isError, isFetching, requestId]);

	// 角色过滤状态上提：默认仅 user/assistant；全选 5 个 = 全量（省略 roles）；切换后 queryArg 变化自动从 page 0 重取
	const [visibleRoles, setVisibleRoles] = useState<Set<MessageRole>>(new Set<MessageRole>(["user", "assistant"]));
	const messageRoles = useMemo(() => (visibleRoles.size === 5 ? undefined : [...visibleRoles]), [visibleRoles]);
	const messagesQueryArg = useMemo(() => ({ id: log?.id ?? "", roles: messageRoles }), [log?.id, messageRoles]);

	// 首屏消息分页（offset=0, limit=20）- 随 open/id/roles 变化自动请求
	const {
		data: messagesData,
		fetchNextPage,
		hasNextPage,
		isFetchingNextPage,
	} = useGetLogMessagesInfiniteQuery(messagesQueryArg, {
		skip: !open || !log?.id,
	});

	const flatMessages = useMemo(() => {
		if (!messagesData?.pages) return [];
		return messagesData.pages.flatMap((p) => p.messages);
	}, [messagesData]);

	// After a failure only the failure budget decides: RTK keeps the last good data, so a log that
	// was processing would otherwise keep polling however many requests fail.
	const shouldPoll = lastRequestFailed ? errorRetries < MAX_ERROR_POLL_ATTEMPTS : fullLog?.status === "processing";
	const refreshStopped = lastRequestFailed && errorRetries >= MAX_ERROR_POLL_ATTEMPTS;
	const retryRefresh = () => {
		// A fresh failure budget turns polling back on; refetch asks right away instead of in 2s.
		setErrorRetries(0);
		refetch();
	};

	const isFullDataReady = log != null && (isError || (fullLog?.id === log.id && !isLoading));
	// Prefer full log when loaded; otherwise list row — enables prompt fetch in parallel with getLogById
	const selectedPromptId = log ? (fullLog?.id === log.id ? fullLog : log).selected_prompt_id : undefined;
	const { data: selectedPromptData } = useGetPromptQuery(selectedPromptId ?? "", {
		skip: !open || !selectedPromptId,
	});

	useEffect(() => {
		setPollingInterval(shouldPoll ? 2000 : 0);
	}, [shouldPoll]);

	// 轮询衔接：status=processing 时每次元数据刷新后 invalidate messages 缓存，使首页随流式进度刷新
	useEffect(() => {
		if (!open || !log?.id) return;
		if (fullLog?.status === "processing") {
			dispatch(logsApi.util.invalidateTags([{ type: "LogMessages", id: log.id }]));
		}
	}, [fullLog, open, log?.id, dispatch]);

	// Keyboard navigation: arrow up/down to navigate between logs
	const { prev: prevKeys, next: nextKeys } = useSheetNavigation({
		enabled: open,
		hasPrev,
		hasNext,
		onNavigate: (direction) => onNavigate?.(direction),
	});

	if (!log) return null;

	const displayLog: LogEntry = isFullDataReady && fullLog ? fullLog : log;
	const resolvedSelectedPromptName = selectedPromptData?.prompt?.name ?? displayLog.selected_prompt_name ?? "";

	return (
		<Sheet open={open} onOpenChange={onOpenChange}>
			<SheetContent
				resizeKey="log-details"
				data-testid="log-detail-sheet"
				className="border-secondary flex w-full flex-col gap-2 overflow-x-hidden border p-0 sm:max-w-[60%] 2xl:max-w-[40%]"
			>
				<SheetTitle className="sr-only">{t("logs.detail.sheetTitle")}</SheetTitle>
				<SheetDescription className="sr-only">
					{isFullDataReady && displayLog ? t("logs.detail.sheetDescription", { id: displayLog.id }) : t("logs.detail.sheetTitle")}
				</SheetDescription>
				{refreshStopped ? (
					<div
						role="status"
						data-testid="log-detail-refresh-stopped"
						className="border-destructive/30 bg-destructive/5 text-destructive mx-4 mt-4 flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm"
					>
						<span>{t("logs.detail.refreshStopped")}</span>
						<Button variant="outline" size="sm" data-testid="log-detail-refresh-retry" onClick={retryRefresh}>
							{tCommon("retry")}
						</Button>
					</div>
				) : null}
				<LogDetailView
					log={displayLog}
					resolvedSelectedPromptName={resolvedSelectedPromptName}
					isMetaDataLoading={!isFullDataReady}
					handleDelete={handleDelete}
					canReveal={canReveal}
					onClose={() => onOpenChange(false)}
					onFilterByParentRequestId={onFilterByParentRequestId}
					paginatedMessages={flatMessages}
					hasMoreMessages={Boolean(hasNextPage)}
					isFetchingMoreMessages={isFetchingNextPage}
					onLoadMore={() => {
						if (hasNextPage && !isFetchingNextPage) fetchNextPage();
					}}
					visibleRoles={visibleRoles}
					setVisibleRoles={setVisibleRoles}
					onFilterBySessionId={onFilterBySessionId}
					onOpenLog={onOpenLog}
					headerAction={
						<>
							{displayLog.parent_request_id && onViewSession ? (
								<Button
									variant="outline"
									size="sm"
									data-testid="session-button-view"
									onClick={() => onViewSession(displayLog.parent_request_id as string, displayLog.id)}
								>
									{t("logs.detail.viewSession")}
								</Button>
							) : null}
							<SheetNavigationButtons
								hasPrev={hasPrev}
								hasNext={hasNext}
								onNavigate={(dir) => onNavigate?.(dir)}
								prevKeys={prevKeys}
								nextKeys={nextKeys}
								entityLabel={t("logs.detail.entityLog")}
							/>
						</>
					}
				/>
			</SheetContent>
		</Sheet>
	);
}