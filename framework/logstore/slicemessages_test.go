package logstore

import (
	"encoding/json"
	"testing"

	"github.com/maximhq/bifrost/core/schemas"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestSliceLogMessages(t *testing.T) {
	chatLog := &Log{
		Object: string(schemas.ChatCompletionRequest),
		InputHistoryParsed: []schemas.ChatMessage{
			{Role: schemas.ChatMessageRoleSystem, Content: &schemas.ChatMessageContent{ContentStr: schemas.Ptr("sys")}},
			{Role: schemas.ChatMessageRole("developer"), Content: &schemas.ChatMessageContent{ContentStr: schemas.Ptr("dev")}},
			{Role: schemas.ChatMessageRoleUser, Content: &schemas.ChatMessageContent{ContentStr: schemas.Ptr("u1")}},
			{Role: schemas.ChatMessageRoleTool, Content: &schemas.ChatMessageContent{ContentStr: schemas.Ptr("t1")}},
		},
		OutputMessageParsed: &schemas.ChatMessage{
			Role:    schemas.ChatMessageRoleAssistant,
			Content: &schemas.ChatMessageContent{ContentStr: schemas.Ptr("a1")},
		},
	}

	respLog := &Log{
		Object: "response",
		ResponsesInputHistoryParsed: []schemas.ResponsesMessage{
			{Type: schemas.Ptr(schemas.ResponsesMessageTypeMessage), Role: schemas.Ptr(schemas.ResponsesInputMessageRoleUser), Content: &schemas.ResponsesMessageContent{ContentStr: schemas.Ptr("ru")}},
			{Type: schemas.Ptr(schemas.ResponsesMessageTypeReasoning)},
			{Type: schemas.Ptr(schemas.ResponsesMessageTypeFunctionCall)},
		},
		ResponsesOutputParsed: []schemas.ResponsesMessage{
			{Type: schemas.Ptr(schemas.ResponsesMessageTypeMessage), Role: schemas.Ptr(schemas.ResponsesInputMessageRoleAssistant), Content: &schemas.ResponsesMessageContent{ContentStr: schemas.Ptr("ra")}},
		},
	}

	tests := []struct {
		name      string
		log       *Log
		offset    int
		limit     int
		latest    bool
		roles     []string
		wantLen   int
		wantTotal int
		wantSub   string
		wantErr   bool
	}{
		{name: "chat asc page", log: chatLog, offset: 0, limit: 2, wantLen: 2, wantTotal: 5, wantSub: `"sys"`},
		{name: "chat desc first", log: chatLog, offset: 0, limit: 1, latest: true, wantLen: 1, wantTotal: 5, wantSub: `"a1"`},
		{name: "chat developer as system", log: chatLog, offset: 0, limit: 10, roles: []string{"system"}, wantLen: 2, wantTotal: 2, wantSub: `"dev"`},
		{name: "chat offset past end", log: chatLog, offset: 99, limit: 2, wantLen: 0, wantTotal: 5},
		{name: "chat negative offset", log: chatLog, offset: -5, limit: 1, wantLen: 1, wantTotal: 5, wantSub: `"sys"`},
		{name: "chat dotted object", log: &Log{Object: "chat.completion", InputHistoryParsed: chatLog.InputHistoryParsed[:1]}, offset: 0, limit: 5, wantLen: 1, wantTotal: 1},
		{name: "responses dotted object", log: respLog, offset: 0, limit: 10, wantLen: 4, wantTotal: 4, wantSub: `"ru"`},
		{name: "responses reasoning role", log: respLog, offset: 0, limit: 10, roles: []string{"reasoning"}, wantLen: 1, wantTotal: 1, wantSub: `"reasoning"`},
		{name: "responses tool role", log: respLog, offset: 0, limit: 10, roles: []string{"tool"}, wantLen: 1, wantTotal: 1, wantSub: `"function_call"`},
		{name: "responses desc filtered", log: respLog, offset: 0, limit: 1, latest: true, roles: []string{"user", "assistant"}, wantLen: 1, wantTotal: 2, wantSub: `"ra"`},
		{name: "non-chat modality empty", log: &Log{Object: "embedding"}, offset: 0, limit: 10, wantLen: 0, wantTotal: 0},
		{name: "invalid limit", log: chatLog, offset: 0, limit: 0, wantErr: true},
		{name: "nil log", log: nil, offset: 0, limit: 1, wantErr: true},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			var (
				got   []string
				total int
				err   error
			)
			raw, total, err := func() ([]json.RawMessage, int, error) {
				if tc.latest {
					if tc.roles != nil {
						return SliceLogMessagesLatestFirstWithRoles(tc.log, tc.offset, tc.limit, tc.roles)
					}
					return SliceLogMessagesLatestFirst(tc.log, tc.offset, tc.limit)
				}
				if tc.roles != nil {
					return SliceLogMessagesWithRoles(tc.log, tc.offset, tc.limit, tc.roles)
				}
				return SliceLogMessages(tc.log, tc.offset, tc.limit)
			}()
			if tc.wantErr {
				require.Error(t, err)
				return
			}
			require.NoError(t, err)
			assert.Equal(t, tc.wantTotal, total)
			assert.Len(t, raw, tc.wantLen)
			for _, m := range raw {
				got = append(got, string(m))
			}
			if tc.wantSub != "" {
				assert.Contains(t, got[0]+joinStrings(got), tc.wantSub)
			}
		})
	}
}

func joinStrings(ss []string) string {
	var out string
	for _, s := range ss {
		out += s
	}
	return out
}
