package handlers

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/maximhq/bifrost/framework/logstore"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/valyala/fasthttp"
)

type customLogsStub struct {
	dashboardLogManager
	searchCalls   int
	lastSkipCount bool
	totalCount    int64
}

func (s *customLogsStub) GetLog(_ context.Context, id string) (*logstore.Log, error) {
	if row, ok := s.logs[id]; ok {
		cp := *row
		return &cp, nil
	}
	return nil, logstore.ErrNotFound
}

func (s *customLogsStub) Search(_ context.Context, filters *logstore.SearchFilters, pagination *logstore.PaginationOptions) (*logstore.SearchResult, error) {
	s.searchCalls++
	s.lastSkipCount = pagination.SkipCount
	s.lastLLMFilters = *filters
	total := s.totalCount
	if pagination.SkipCount {
		total = 0
	}
	logsCopy := make([]logstore.Log, len(s.searchLogs))
	copy(logsCopy, s.searchLogs)
	return &logstore.SearchResult{
		Logs:       logsCopy,
		Pagination: logstore.PaginationOptions{TotalCount: total, Limit: pagination.Limit, Offset: pagination.Offset},
		Stats:      logstore.SearchStats{TotalRequests: total},
	}, nil
}

func newCustomRequestCtx(id, query string) *fasthttp.RequestCtx {
	ctx := &fasthttp.RequestCtx{}
	if id != "" {
		ctx.SetUserValue("id", id)
	}
	if query != "" {
		ctx.URI().SetQueryString(query)
	}
	return ctx
}

func TestLoggingCustom_CountCacheAndKeyDeterminism(t *testing.T) {
	stub := &customLogsStub{
		dashboardLogManager: dashboardLogManager{
			searchLogs: []logstore.Log{{ID: "l1", ContentSummary: "drop-me", ListPreview: "keep-me"}},
		},
		totalCount: 42,
	}
	h := newTestLoggingHandler(t, stub, noRedactedKeys{})

	// First page misses cache and populates count; list row clears ContentSummary.
	ctx1 := newCustomRequestCtx("", "period=24h&offset=0&limit=10")
	h.getLogs(ctx1)
	require.Equal(t, fasthttp.StatusOK, ctx1.Response.StatusCode())
	assert.False(t, stub.lastSkipCount)
	var listResp struct {
		Logs       []logstore.Log `json:"logs"`
		Pagination struct {
			TotalCount int64 `json:"total_count"`
		} `json:"pagination"`
	}
	require.NoError(t, json.Unmarshal(ctx1.Response.Body(), &listResp))
	assert.Equal(t, int64(42), listResp.Pagination.TotalCount)
	require.Len(t, listResp.Logs, 1)
	assert.Empty(t, listResp.Logs[0].ContentSummary)
	assert.Equal(t, "keep-me", listResp.Logs[0].ListPreview)

	// Second page hits cache: SkipCount=true, TotalCount preserved.
	ctx2 := newCustomRequestCtx("", "period=24h&offset=10&limit=10")
	h.getLogs(ctx2)
	require.Equal(t, fasthttp.StatusOK, ctx2.Response.StatusCode())
	assert.True(t, stub.lastSkipCount)
	require.NoError(t, json.Unmarshal(ctx2.Response.Body(), &listResp))
	assert.Equal(t, int64(42), listResp.Pagination.TotalCount)

	// ContentSearch bypasses count cache.
	ctx3 := newCustomRequestCtx("", "period=24h&content_search=hello")
	h.getLogs(ctx3)
	require.Equal(t, fasthttp.StatusOK, ctx3.Response.StatusCode())
	assert.False(t, stub.lastSkipCount)

	// Purge drops cached entry so next call recounts.
	h.logsCountCache.purge()
	ctx4 := newCustomRequestCtx("", "period=24h&offset=0&limit=10")
	h.getLogs(ctx4)
	assert.False(t, stub.lastSkipCount)

	// TTL expiry misses cache.
	expiredCache, err := newFilterDataCacheWithTTL(h.config.LiveStore, "logs_count_ttl_test", 15*time.Millisecond)
	require.NoError(t, err)
	h.logsCountCache = expiredCache
	h.getLogs(newCustomRequestCtx("", "period=1h"))
	assert.False(t, stub.lastSkipCount)
	time.Sleep(30 * time.Millisecond)
	h.getLogs(newCustomRequestCtx("", "period=1h"))
	assert.False(t, stub.lastSkipCount)

	// buildLogsCountCacheKey determinism & isolation.
	k1 := buildLogsCountCacheKey(&logstore.SearchFilters{
		Providers:       []string{"openai", "anthropic"},
		StatusCodes:     []int{500, 400},
		MetadataFilters: logstore.MetadataFilterMap{"env": {"prod", "dev"}},
	}, "24h", "t1", "t2", "alice")
	k2 := buildLogsCountCacheKey(&logstore.SearchFilters{
		Providers:       []string{"anthropic", "openai"},
		StatusCodes:     []int{400, 500},
		MetadataFilters: logstore.MetadataFilterMap{"env": {"dev", "prod"}},
	}, "24h", "t9", "t9", "alice")
	assert.Equal(t, k1, k2, "slice order and ignored explicit timestamps when period is set must match")

	kDiffWho := buildLogsCountCacheKey(&logstore.SearchFilters{}, "24h", "", "", "bob")
	kDiffWin := buildLogsCountCacheKey(&logstore.SearchFilters{}, "", "2026-01-01", "2026-01-02", "alice")
	kDiffFilter := buildLogsCountCacheKey(&logstore.SearchFilters{ErrorTypes: []string{"rate_limit"}}, "24h", "", "", "alice")
	assert.NotEqual(t, k1, kDiffWho)
	assert.NotEqual(t, k1, kDiffWin)
	assert.NotEqual(t, k1, kDiffFilter)
}
