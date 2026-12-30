package logstore

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"

	"github.com/bytedance/sonic"
	"github.com/maximhq/bifrost/core/schemas"
)

// SliceLogMessages slices a log's normalized message sequence (chat or responses)
// with offset/limit pagination.
func SliceLogMessages(l *Log, offset, limit int) ([]json.RawMessage, int, error) {
	return sliceLogMessages(l, offset, limit, false, nil)
}

// SliceLogMessagesLatestFirst returns the same message sequence newest-first.
func SliceLogMessagesLatestFirst(l *Log, offset, limit int) ([]json.RawMessage, int, error) {
	return sliceLogMessages(l, offset, limit, true, nil)
}

// SliceLogMessagesWithRoles filters messages by role before paginating.
func SliceLogMessagesWithRoles(l *Log, offset, limit int, roles []string) ([]json.RawMessage, int, error) {
	return sliceLogMessages(l, offset, limit, false, roles)
}

// SliceLogMessagesLatestFirstWithRoles filters by role and paginates newest-first.
func SliceLogMessagesLatestFirstWithRoles(l *Log, offset, limit int, roles []string) ([]json.RawMessage, int, error) {
	return sliceLogMessages(l, offset, limit, true, roles)
}

func sliceLogMessages(l *Log, offset, limit int, latestFirst bool, roles []string) ([]json.RawMessage, int, error) {
	if l == nil {
		return nil, 0, fmt.Errorf("logstore: log is nil")
	}
	if limit <= 0 {
		return nil, 0, fmt.Errorf("logstore: limit must be positive, got %d", limit)
	}
	if offset < 0 {
		offset = 0
	}

	var messages []any
	switch l.Object {
	case "chat_completion", "chat_completion_stream", "chat.completion", "chat.completion.chunk":
		for i := range l.InputHistoryParsed {
			messages = append(messages, &l.InputHistoryParsed[i])
		}
		if l.OutputMessageParsed != nil {
			messages = append(messages, l.OutputMessageParsed)
		}
	case "responses", "responses_stream", "response", "response.completion.chunk":
		for i := range l.ResponsesInputHistoryParsed {
			messages = append(messages, &l.ResponsesInputHistoryParsed[i])
		}
		for i := range l.ResponsesOutputParsed {
			messages = append(messages, &l.ResponsesOutputParsed[i])
		}
	default:
		return []json.RawMessage{}, 0, nil
	}

	if len(roles) > 0 {
		kept := messages[:0]
		for _, msg := range messages {
			if slices.Contains(roles, messageRole(msg)) {
				kept = append(kept, msg)
			}
		}
		messages = kept
	}

	total := len(messages)
	if latestFirst {
		slices.Reverse(messages)
	}
	if offset >= total {
		return []json.RawMessage{}, total, nil
	}
	end := min(offset+limit, total)

	result := make([]json.RawMessage, 0, end-offset)
	for _, msg := range messages[offset:end] {
		data, err := sonic.Marshal(msg)
		if err != nil {
			return nil, total, fmt.Errorf("logstore: failed to marshal message: %w", err)
		}
		result = append(result, json.RawMessage(data))
	}
	return result, total, nil
}

func messageRole(msg any) string {
	switch m := msg.(type) {
	case *schemas.ChatMessage:
		if m == nil {
			return "assistant"
		}
		return normalizeRole(string(m.Role))
	case *schemas.ResponsesMessage:
		if m == nil {
			return "assistant"
		}
		if m.Type != nil {
			t := string(*m.Type)
			if t == "reasoning" {
				return "reasoning"
			}
			if strings.HasSuffix(t, "_call") || strings.HasSuffix(t, "_call_output") ||
				t == "tool_search_output" || t == "additional_tools" ||
				t == "mcp_list_tools" || t == "mcp_approval_request" ||
				t == "mcp_approval_responses" {
				return "tool"
			}
		}
		if m.Role == nil {
			return "assistant"
		}
		return normalizeRole(string(*m.Role))
	default:
		return "assistant"
	}
}

func normalizeRole(role string) string {
	switch role {
	case "user", "assistant", "tool":
		return role
	case "system", "developer":
		return "system"
	default:
		return "assistant"
	}
}
