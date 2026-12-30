package logstore

import (
	"context"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/maximhq/bifrost/core/schemas"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	gormlogger "gorm.io/gorm/logger"
)

func newCustomSQLiteStore(t *testing.T) *RDBLogStore {
	t.Helper()
	store, err := newSqliteLogStore(context.Background(), &SQLiteConfig{Path: filepath.Join(t.TempDir(), "custom.db")}, hybridTestLogger{})
	require.NoError(t, err)
	return store
}

func makeCustomChatLog(id, userText, assistantText string, ts time.Time) *Log {
	return &Log{
		ID:        id,
		Timestamp: ts,
		Object:    string(schemas.ChatCompletionRequest),
		Provider:  "openai",
		Model:     "gpt-4o",
		Status:    "success",
		InputHistoryParsed: []schemas.ChatMessage{
			{Role: schemas.ChatMessageRoleUser, Content: &schemas.ChatMessageContent{ContentStr: schemas.Ptr(userText)}},
		},
		OutputMessageParsed: &schemas.ChatMessage{
			Role:    schemas.ChatMessageRoleAssistant,
			Content: &schemas.ChatMessageContent{ContentStr: schemas.Ptr(assistantText)},
		},
		RawRequest:  `{"secret":"req"}`,
		RawResponse: `{"secret":"resp"}`,
	}
}

func TestLogCustom_ListAndSessionProjections(t *testing.T) {
	sqliteStore := newCustomSQLiteStore(t)
	listCols := sqliteStore.listSelectColumns()
	sessionCols := sqliteStore.sessionSelectColumns()

	assert.Contains(t, listCols, "list_preview")
	assert.NotContains(t, listCols, "responses_input_history")
	assert.NotContains(t, listCols, "responses_output")
	assert.Contains(t, sessionCols, "responses_input_history")
	assert.Contains(t, sessionCols, "responses_output")

	pgDB, err := gorm.Open(postgres.New(postgres.Config{DSN: "host=127.0.0.1 dbname=skip", PreferSimpleProtocol: true}), &gorm.Config{
		DryRun: true, DisableAutomaticPing: true, Logger: gormlogger.Default.LogMode(gormlogger.Silent),
	})
	require.NoError(t, err)
	pgStore := &RDBLogStore{db: pgDB}
	pgListCols := pgStore.listSelectColumns()
	pgSessionCols := pgStore.sessionSelectColumns()

	assert.Contains(t, pgListCols, "bifrost_safe_jsonb_preview(input_history,")
	assert.Contains(t, pgListCols, "bifrost_safe_output_message_preview(output_message,")
	assert.NotContains(t, pgListCols, "bifrost_safe_responses_output_preview(")
	assert.Contains(t, pgSessionCols, "bifrost_safe_jsonb_preview(responses_input_history,")
	assert.Contains(t, pgSessionCols, "bifrost_safe_responses_output_preview(responses_output,")
}

func TestLogCustom_ListSlimmingPreviewCapAndContentSearch(t *testing.T) {
	store := newCustomSQLiteStore(t)
	ctx := context.Background()
	ts := time.Now().UTC().Truncate(time.Millisecond)

	needle := "unique-fulltext-needle-xyz"
	huge := strings.Repeat("x", maxListInputPreviewChars+100) + " " + needle
	entry := makeCustomChatLog("slim-1", huge, "final short answer", ts)
	require.NoError(t, entry.SerializeFields())
	require.NoError(t, store.CreateIfNotExists(ctx, entry))

	res, err := store.SearchLogs(ctx, SearchFilters{ContentSearch: needle}, PaginationOptions{Limit: 10})
	require.NoError(t, err)
	require.Len(t, res.Logs, 1)
	row := res.Logs[0]
	assert.Equal(t, "final short answer", row.ListPreview)
	assert.Contains(t, row.InputHistory, oversizedInputPreviewPlaceholder)

	detail, err := store.FindByID(ctx, "slim-1")
	require.NoError(t, err)
	assert.Contains(t, detail.InputHistory, needle)
	assert.Contains(t, detail.ContentSummary, needle)
	assert.Equal(t, "final short answer", detail.ListPreview)
}

func TestLogCustom_SkipCountAndRootsOnly(t *testing.T) {
	store := newCustomSQLiteStore(t)
	ctx := context.Background()
	base := time.Now().UTC().Truncate(time.Millisecond)

	root := makeCustomChatLog("root-1", "root msg", "ok", base)
	child := makeCustomChatLog("child-1", "child msg", "ok", base.Add(time.Second))
	child.ParentRequestID = schemas.Ptr("root-1")
	for _, e := range []*Log{root, child} {
		require.NoError(t, e.SerializeFields())
		require.NoError(t, store.CreateIfNotExists(ctx, e))
	}

	normal, err := store.SearchLogs(ctx, SearchFilters{}, PaginationOptions{Limit: 10})
	require.NoError(t, err)
	assert.Equal(t, int64(2), normal.Pagination.TotalCount)

	skipped, err := store.SearchLogs(ctx, SearchFilters{}, PaginationOptions{Limit: 10, SkipCount: true})
	require.NoError(t, err)
	assert.Equal(t, int64(0), skipped.Pagination.TotalCount)
	assert.Len(t, skipped.Logs, 2)

	roots, err := store.SearchLogs(ctx, SearchFilters{RootsOnly: true}, PaginationOptions{Limit: 10})
	require.NoError(t, err)
	require.Len(t, roots.Logs, 1)
	assert.Equal(t, "root-1", roots.Logs[0].ID)
}

func TestLogCustom_DetailAndMessagesProjections(t *testing.T) {
	hybrid, inner, _ := newTestHybrid(t)
	defer hybrid.Close(context.Background())
	ctx := context.Background()

	entry := makeCustomChatLog("proj-1", "hello", "world", time.Now().UTC().Truncate(time.Millisecond))
	require.NoError(t, entry.SerializeFields())
	require.NoError(t, hybrid.Create(ctx, entry))
	waitForUploads(t, func() bool {
		row, err := inner.FindByID(ctx, "proj-1")
		return err == nil && row.HasObject
	})

	detail, err := hybrid.FindByIDDetail(ctx, "proj-1")
	require.NoError(t, err)
	assert.Empty(t, detail.RawRequest)
	assert.Empty(t, detail.RawResponse)
	assert.Empty(t, detail.ResponsesInputHistory)
	assert.Empty(t, detail.ResponsesOutput)

	msgs, err := hybrid.FindByIDMessagesProjection(ctx, "proj-1")
	require.NoError(t, err)
	assert.Equal(t, "proj-1", msgs.ID)
	assert.Equal(t, string(schemas.ChatCompletionRequest), msgs.Object)
	assert.NotEmpty(t, msgs.InputHistoryParsed)
	require.NotNil(t, msgs.OutputMessageParsed)
	assert.Empty(t, msgs.RawRequest)
	assert.Empty(t, msgs.RawResponse)
}

func responsesMessage(role schemas.ResponsesMessageRoleType, body string) schemas.ResponsesMessage {
	msgType := schemas.ResponsesMessageTypeMessage
	return schemas.ResponsesMessage{
		Type:    &msgType,
		Role:    &role,
		Content: &schemas.ResponsesMessageContent{ContentStr: &body},
	}
}

func newContentSummarySplitFixture() *Log {
	return &Log{
		ID:        "split-1",
		Timestamp: time.Now().UTC(),
		Object:    "chat.completion",
		Provider:  "openai",
		Model:     "gpt-4o-mini",
		Status:    "success",
		InputHistoryParsed: []schemas.ChatMessage{
			{Role: schemas.ChatMessageRoleUser, Content: &schemas.ChatMessageContent{ContentStr: strPtr("split-first-alpha")}},
			{Role: schemas.ChatMessageRoleUser, Content: &schemas.ChatMessageContent{ContentStr: strPtr("split-second-beta")}},
		},
		OutputMessageParsed: &schemas.ChatMessage{
			Role:    schemas.ChatMessageRoleAssistant,
			Content: &schemas.ChatMessageContent{ContentStr: strPtr("split-answer-epsilon")},
		},
		ResponsesInputHistoryParsed: []schemas.ResponsesMessage{responsesMessage(schemas.ResponsesInputMessageRoleUser, "split-resp-gamma")},
		ResponsesOutputParsed:       []schemas.ResponsesMessage{responsesMessage(schemas.ResponsesInputMessageRoleAssistant, "split-resp-delta")},
	}
}
