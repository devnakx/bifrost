package datasheet

import (
	"testing"

	"github.com/maximhq/bifrost/core/schemas"
	"github.com/maximhq/bifrost/framework/configstore/tables"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func f64(v float64) *float64 { return &v }

func TestCustom_ClampNegativeCosts(t *testing.T) {
	neg, zero, pos := -0.001, 0.0, 0.005
	row := convertEntryToTablePricing("gpt-4o", Entry{
		Provider:                  "openai",
		Mode:                      "chat",
		InputCostPerToken:         &neg,
		OutputCostPerToken:        &zero,
		CacheReadInputTokenCost:   &pos,
		CacheCreationInputTokenCost: nil,
	})
	require.NotNil(t, row.InputCostPerToken)
	assert.Equal(t, 0.0, *row.InputCostPerToken)
	assert.Equal(t, -0.001, neg, "must not mutate source entry pointer")
	require.NotNil(t, row.OutputCostPerToken)
	assert.Equal(t, 0.0, *row.OutputCostPerToken)
	require.NotNil(t, row.CacheReadInputTokenCost)
	assert.Equal(t, 0.005, *row.CacheReadInputTokenCost)
	assert.Nil(t, row.CacheCreationInputTokenCost)
}

func TestCustom_CrossProviderFallback(t *testing.T) {
	s := testStoreWithPricing(t, map[string]tables.TableModelPricing{
		makeKey("gpt-4o", "azure", "chat"):              {Model: "gpt-4o", Provider: "azure", Mode: "chat", InputCostPerToken: f64(2.0), OutputCostPerToken: f64(4.0)},
		makeKey("gpt-4o", "openai", "chat"):             {Model: "gpt-4o", Provider: "openai", Mode: "chat", InputCostPerToken: f64(1.0), OutputCostPerToken: f64(2.0)},
		makeKey("mystery-model", "zeta", "chat"):        {Model: "mystery-model", Provider: "zeta", Mode: "chat", InputCostPerToken: f64(9.0)},
		makeKey("mystery-model", "alpha", "chat"):       {Model: "mystery-model", Provider: "alpha", Mode: "chat", InputCostPerToken: f64(3.0)},
		makeKey("known-only", "openai", "chat"):         {Model: "known-only", Provider: "openai", Mode: "chat", InputCostPerToken: f64(1.0)},
		makeKey("other-model", "my-known-proxy", "chat"): {Model: "other-model", Provider: "my-known-proxy", Mode: "chat", InputCostPerToken: f64(5.0)},
	})

	row, ok := s.getBasePricing("gpt-4o", "custom-proxy", schemas.ChatCompletionRequest)
	require.True(t, ok)
	assert.Equal(t, "openai", row.Provider)

	row, ok = s.getBasePricing("mystery-model", "custom-proxy", schemas.ChatCompletionRequest)
	require.True(t, ok)
	assert.Equal(t, "alpha", row.Provider)

	_, ok = s.getBasePricing("known-only", "my-known-proxy", schemas.ChatCompletionRequest)
	assert.False(t, ok)

	resp := makeChatResponse("custom-proxy", "gpt-4o", &schemas.BifrostLLMUsage{PromptTokens: 1000, CompletionTokens: 500, TotalTokens: 1500})
	assert.InDelta(t, 2000.0, s.CalculateCost(resp, &LookupScopes{Provider: "custom-proxy"}), 1e-9)
}
